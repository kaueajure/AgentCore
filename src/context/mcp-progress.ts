import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import { readLocalFile } from '../installation/files.js';
import {
  captureLimit,
  captureSchema,
  containsPath,
  sha256,
} from './capture.js';
import type { ContextCapture } from './capture.js';
import { approvedProgress, explicitProgress } from './strategy.js';
import type { ProgressFormat } from './progress.js';
import { openContextVault } from './vault.js';

const requestLimit = 32;
const toolName = 'agentcore_read_progress';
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
  vaultDirectory?: string,
  pilotRoot?: string,
  format?: ProgressFormat,
) {
  const strategy =
    format === 'progress-v2' ? explicitProgress : approvedProgress;
  const connectionId = randomUUID();
  let count = 0;
  let catalogAudited = false;
  let original: ContextCapture | undefined;
  let originalDigest: string | undefined;
  let vault: ReturnType<typeof openContextVault> | undefined;
  try {
    if (pilotRoot && !vaultDirectory)
      throw new Error('Protected pilot storage requires a vault.');
    if (vaultDirectory !== undefined)
      vault = openContextVault(
        root,
        vaultDirectory,
        file,
        expectedDigest,
        connectionId,
        pilotRoot,
      );
    const requested = vault?.file ?? resolve(root, file);
    const path = realpathSync.native(requested);
    if (
      path !== requested ||
      (!vault && (path === root || !containsPath(root, path)))
    )
      throw new Error('Invalid capture location');
    const snapshot = readLocalFile(path, captureLimit);
    if (!snapshot) throw new Error('Capture missing');
    originalDigest = sha256(snapshot.bytes);
    if (expectedDigest && originalDigest !== expectedDigest)
      throw new Error('Capture changed after approval');
    original = captureSchema.parse(
      JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(snapshot.bytes),
      ),
    );
  } catch {
    // An unreadable, redirected, oversized or malformed artifact cannot be delivered safely.
  }

  const read = (input: unknown) => {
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
        'The approved progress capture is unavailable or invalid. Ask the operator to review it.',
      );
    const view = args.data.view ?? 'default';
    const enabled = mode === 'progress' && view === 'default';
    const result = strategy.run(original, enabled);
    const reason =
      enabled && original.source !== 'build-progress-v1'
        ? 'unsupported-source'
        : result.reason;
    // The formatter keeps the surrounding result shape identical across modes.
    const baseline = JSON.stringify(original);
    const text =
      result.decision === 'filtered'
        ? JSON.stringify({ ...original, stdout: result.output })
        : baseline;
    const metadata = {
      schemaVersion: 1,
      strategy: strategy.id,
      tool: toolName,
      connectionId,
      sequence: count,
      mode,
      view,
      originalDigest,
      originalContentDigest: sha256(baseline),
      outputContentDigest: sha256(text),
      decision: result.decision,
      classification: result.classification,
      reason,
      originalBytes: result.originalBytes,
      outputBytes: result.outputBytes,
      originalContentBytes: Buffer.byteLength(baseline),
      outputContentBytes: Buffer.byteLength(text),
      bytesSaved: result.originalBytes - result.outputBytes,
      filterElapsedMs: result.elapsedMs,
    };
    try {
      vault?.audit(
        format === 'progress-v2'
          ? {
              ...metadata,
              timestamp: new Date().toISOString(),
              arguments: {
                projectRoot: 'matched-workspace',
                view: args.data.view ?? null,
              },
            }
          : metadata,
      );
    } catch {
      return contextError(
        'The progress audit is unavailable. Ask the operator to review the capture.',
      );
    }
    return {
      content: [{ type: 'text', text }],
      _meta: { 'agentcore/context': metadata },
    };
  };
  return Object.assign(read, {
    catalogServed() {
      if (!original || !vault || catalogAudited) return;
      vault.audit({
        schemaVersion: 1,
        event: 'catalog-served',
        connectionId,
        originalDigest,
        mode,
        tool: toolName,
        ...(format === 'progress-v2'
          ? { timestamp: new Date().toISOString(), strategy: strategy.id }
          : {}),
      });
      catalogAudited = true;
    },
  });
}
