import { Buffer } from 'node:buffer';
import { performance } from 'node:perf_hooks';

export const progressStrategy = 'progress-v1';
export const explicitProgressStrategy = 'progress-v2';
export type ProgressFormat =
  typeof progressStrategy | typeof explicitProgressStrategy;
export const maxOriginalBytes = 64 * 1024;

export type RecoveryPolicy = 'off' | 'required' | 'unavailable';

export type TransformationReason =
  | 'disabled'
  | 'unverified-success'
  | 'size-limit'
  | 'unsupported-format'
  | 'insufficient-reduction'
  | 'recovery-unavailable'
  | 'transform-error'
  | 'adjacent-duplicates';

export interface FilterResult {
  output: string;
  decision: 'pass-through' | 'filtered';
  reason: TransformationReason;
  classification: ProgressFormat | 'unclassified';
  originalBytes: number;
  outputBytes: number;
  elapsedMs: number;
}

const progressLines = new Set([
  '[progress] prepare',
  '[progress] compile',
  '[progress] bundle',
  '[progress] finalize',
]);

/** Accept only whole results made of the fixed progress alphabet and a uniform line ending. */
function parseProgress(
  output: string,
): { lines: string[]; separator: string; tail: string } | undefined {
  const separator = output.includes('\r\n') ? '\r\n' : '\n';
  const lines = output.split(separator);
  const tail = lines.at(-1) === '' ? separator : '';
  if (tail) lines.pop();
  if (lines.length === 0 || lines.some((line) => !progressLines.has(line)))
    return undefined;
  return { lines, separator, tail };
}

export function isApprovedOriginal(input: string): boolean {
  return (
    Buffer.byteLength(input, 'utf8') <= maxOriginalBytes &&
    parseProgress(input) !== undefined
  );
}

function collapse(lines: string[], format: ProgressFormat): string[] {
  const result: string[] = [];
  let from = 0;
  while (from < lines.length) {
    const line = lines[from]!;
    let end = from + 1;
    while (lines[end] === line) end++;
    const count = end - from;
    result.push(
      count <= 1
        ? line
        : format === explicitProgressStrategy
          ? `${line} | total=${count}`
          : `${line} (repeated ${count} times)`,
    );
    from = end;
  }
  return result;
}

/** Deterministically summarize adjacent duplicates in an explicitly approved offline result. */
export function filterProgress(
  input: string,
  exitCode: number | null,
  enabled: boolean,
  recovery: RecoveryPolicy,
  strategy: ProgressFormat = progressStrategy,
): FilterResult {
  const started = performance.now();
  const originalBytes = Buffer.byteLength(input, 'utf8');
  const unchanged = (
    reason: TransformationReason,
    classification: FilterResult['classification'] = 'unclassified',
  ): FilterResult => ({
    output: input,
    decision: 'pass-through',
    reason,
    classification,
    originalBytes,
    outputBytes: originalBytes,
    elapsedMs: performance.now() - started,
  });
  if (!enabled) return unchanged('disabled');
  if (exitCode !== 0) return unchanged('unverified-success');
  if (originalBytes > maxOriginalBytes) return unchanged('size-limit');

  try {
    const format = parseProgress(input);
    if (!format) return unchanged('unsupported-format');
    const output =
      collapse(format.lines, strategy).join(format.separator) + format.tail;
    const outputBytes = Buffer.byteLength(output, 'utf8');
    const reduction = originalBytes - outputBytes;
    if (reduction < 24 || reduction < originalBytes / 10) {
      return unchanged('insufficient-reduction', strategy);
    }
    if (recovery === 'unavailable')
      return unchanged('recovery-unavailable', strategy);
    return {
      output,
      decision: 'filtered',
      reason: 'adjacent-duplicates',
      classification: strategy,
      originalBytes,
      outputBytes,
      elapsedMs: performance.now() - started,
    };
  } catch {
    return unchanged('transform-error');
  }
}
