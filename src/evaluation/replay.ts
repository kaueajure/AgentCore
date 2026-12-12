import { Buffer } from 'node:buffer';
import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { evaluationId, sha256 } from './manifest.js';

const traceSchema = z.strictObject({
  schemaVersion: z.literal(1),
  events: z
    .array(
      z.discriminatedUnion('type', [
        z.strictObject({
          id: evaluationId,
          type: z.enum(['session.start', 'session.end']),
        }),
        z.strictObject({
          id: evaluationId,
          type: z.literal('tool.result'),
          toolUseId: evaluationId,
          exitCode: z.int().min(0).max(4_294_967_295).nullable(),
          output: z.string(),
        }),
      ]),
    )
    .min(1)
    .max(4096),
});

export type ReplayTrace = z.infer<typeof traceSchema>;

export function readTrace(input: unknown): ReplayTrace {
  const trace = traceSchema.parse(input);
  const events = new Set<string>();
  const tools = new Set<string>();
  for (const event of trace.events) {
    if (events.has(event.id)) throw new Error('Duplicate replay event ID');
    events.add(event.id);
    if (event.type === 'tool.result') {
      if (tools.has(event.toolUseId))
        throw new Error('Duplicate replay tool ID');
      tools.add(event.toolUseId);
    }
  }
  return trace;
}

export interface ReplayMeasurement {
  inputBytes: number;
  outputBytes: number;
  outputDigest: string;
  toolCalls: number;
  overheadMs: number;
  integrity: 'preserved' | 'event-mismatch' | 'required-output-missing';
}

/** Compare an identity or recorded trace against its pinned input and declared invariants. */
export function measureReplay(
  input: ReplayTrace,
  output: ReplayTrace,
  required: string[],
): ReplayMeasurement {
  const started = performance.now();
  const before = input.events.filter((event) => event.type === 'tool.result');
  const after = output.events.filter((event) => event.type === 'tool.result');
  const metadata = (trace: ReplayTrace) =>
    trace.events.map((event) =>
      event.type === 'tool.result'
        ? [event.type, event.id, event.toolUseId, event.exitCode]
        : [event.type, event.id],
    );
  if (
    required.some(
      (fragment) => !before.some((event) => event.output.includes(fragment)),
    )
  ) {
    throw new Error('Required output missing from baseline fixture');
  }
  let integrity: ReplayMeasurement['integrity'] = 'preserved';
  if (!isDeepStrictEqual(metadata(input), metadata(output))) {
    integrity = 'event-mismatch';
  } else if (
    before.some((event, index) =>
      required.some(
        (fragment) =>
          event.output.includes(fragment) &&
          !after[index]?.output.includes(fragment),
      ),
    )
  ) {
    integrity = 'required-output-missing';
  }
  return {
    inputBytes: before.reduce(
      (sum, event) => sum + Buffer.byteLength(event.output, 'utf8'),
      0,
    ),
    outputBytes: after.reduce(
      (sum, event) => sum + Buffer.byteLength(event.output, 'utf8'),
      0,
    ),
    outputDigest: sha256(Buffer.from(JSON.stringify(output), 'utf8')),
    toolCalls: before.length,
    overheadMs: performance.now() - started,
    integrity,
  };
}
