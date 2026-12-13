import { createHash, randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { readLocalFile } from '../installation/files.js';
import { filterProgress, progressStrategy } from './progress.js';

const captureLimit = 256 * 1024;
const requestLimit = 32;
const source = 'build-progress-v1';
const toolName = 'agentcore_read_progress';
const capture = z.strictObject({
  schemaVersion: z.literal(1),
  source: z.string().regex(/^[a-z0-9-]{1,64}$/),
  complete: z.boolean(),
  exitCode: z.int().nullable(),
  stdout: z.string(),
  stderr: z.string(),
});
const request = z.strictObject({
  projectRoot: z.string().max(32767).refine(isAbsolute),
  view: z.enum(['default', 'original']).optional(),
});

export type ContextMode = 'identity' | 'progress';

export const progressTool = {
  name: toolName,
  description:
    'Read the approved build result for this workspace. Use the default view first. Request the original view if exact output is needed.',
  inputSchema: {
    type: 'object',
    properties: {
      projectRoot: {
        type: 'string',
        description: 'Absolute root of the current workspace',
      },
      view: { type: 'string', enum: ['default', 'original'] },
    },
    required: ['projectRoot'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
};

export function contextError(message: string) {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

/** Pin one operator-selected artifact per stdio connection. Never read a caller-supplied filename. */
export function createProgressReader(
  root: string,
  file: string,
  mode: ContextMode,
  expectedDigest?: string,
) {
  const connectionId = randomUUID();
  let count = 0;
  let original: z.infer<typeof capture> | undefined;
  let originalDigest: string | undefined;
  try {
    const requested = resolve(root, file);
    const path = realpathSync.native(requested);
    const location = relative(root, path);
    if (
      path !== requested ||
      !location ||
      isAbsolute(location) ||
      location === '..' ||
      location.startsWith(`..${sep}`)
    )
      throw new Error('Invalid capture location');
    const snapshot = readLocalFile(path, captureLimit);
    if (!snapshot) throw new Error('Capture missing');
    originalDigest = createHash('sha256').update(snapshot.bytes).digest('hex');
    if (expectedDigest && originalDigest !== expectedDigest)
      throw new Error('Capture changed after approval');
    original = capture.parse(
      JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(snapshot.bytes),
      ),
    );
  } catch {
    // An unreadable, redirected, oversized or malformed artifact cannot be delivered safely.
  }

  return (input: unknown) => {
    if (++count > requestLimit)
      return contextError('This connection reached the progress-read limit.');
    const args = request.safeParse(input);
    if (!args.success)
      return contextError(
        'Expected the absolute workspace root and an optional progress view.',
      );
    try {
      if (realpathSync.native(args.data.projectRoot) !== root)
        return contextError(
          'The workspace does not match the approved progress capture.',
        );
    } catch {
      return contextError(
        'The workspace does not match the approved progress capture.',
      );
    }
    if (!original)
      return contextError(
        'The approved progress capture is unavailable or invalid. Read the reviewed original locally.',
      );
    const view = args.data.view ?? 'default';
    const enabled = mode === 'progress' && view === 'default';
    const result = filterProgress(
      original.stdout,
      original.complete && original.stderr === '' ? original.exitCode : null,
      enabled && original.source === source,
      'required',
    );
    const reason =
      enabled && original.source !== source
        ? 'unsupported-source'
        : result.reason;
    // The formatter keeps the surrounding result shape identical across modes.
    const baseline = JSON.stringify(original);
    const text =
      result.decision === 'filtered'
        ? JSON.stringify({ ...original, stdout: result.output })
        : baseline;
    return {
      content: [{ type: 'text', text }],
      _meta: {
        'agentcore/context': {
          schemaVersion: 1,
          strategy: progressStrategy,
          connectionId,
          sequence: count,
          mode,
          view,
          originalDigest,
          outputContentDigest: createHash('sha256').update(text).digest('hex'),
          decision: result.decision,
          reason,
          originalBytes: result.originalBytes,
          outputBytes: result.outputBytes,
          originalContentBytes: Buffer.byteLength(baseline),
          outputContentBytes: Buffer.byteLength(text),
          filterElapsedMs: result.elapsedMs,
        },
      },
    };
  };
}
