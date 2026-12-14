import type { Readable } from 'node:stream';

/** Decode JSONL with a per-line byte limit. Null marks a discarded line. */
export async function* boundedLines(input: Readable, limit = 1024 * 1024) {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const buffer = Buffer.allocUnsafe(limit + 1);
  let length = 0;
  let oversized = false;

  function decode(terminated: boolean): string | null {
    const payloadLength =
      terminated && buffer[length - 1] === 13 ? length - 1 : length;
    if (oversized || payloadLength > limit) return null;
    try {
      return decoder.decode(buffer.subarray(0, payloadLength));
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
        if (end - start > buffer.length - length) oversized = true;
        else length += bytes.copy(buffer, length, start, end);
      }
      if (newline === -1) break;
      yield decode(true);
      length = 0;
      oversized = false;
      start = end + 1;
    }
  }
  if (length || oversized) yield decode(false);
}
