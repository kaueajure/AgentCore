import type { Readable } from 'node:stream';

/** Decode JSONL with a per-line byte limit. Null marks a discarded line. */
export async function* boundedLines(input: Readable, limit = 1024 * 1024) {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const buffer = Buffer.allocUnsafe(limit);
  let length = 0;
  let oversized = false;

  function decode(): string | null {
    if (oversized) return null;
    try {
      return decoder.decode(buffer.subarray(0, length));
    } catch {
      return null;
    }
  }

  for await (const chunk of input) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    let start = 0;
    while (start < bytes.length) {
      const newline = bytes.indexOf(10, start);
      const end = newline === -1 ? bytes.length : newline;
      if (!oversized) {
        if (end - start > limit - length) oversized = true;
        else length += bytes.copy(buffer, length, start, end);
      }
      if (newline === -1) break;
      yield decode();
      length = 0;
      oversized = false;
      start = end + 1;
    }
  }
  if (length || oversized) yield decode();
}
