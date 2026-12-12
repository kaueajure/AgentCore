import { Buffer } from 'node:buffer';
import { addAbortSignal } from 'node:stream';
import type { Readable } from 'node:stream';

export const maxInputBytes = 1024 * 1024;

/** Read a bounded UTF-8 input without persisting external content. */
export async function readUtf8(
  input: Readable,
  timeoutMs: number,
): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of addAbortSignal(
    AbortSignal.timeout(timeoutMs),
    input,
  )) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > maxInputBytes) throw new Error('Input exceeds byte limit');
    chunks.push(bytes);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(
    Buffer.concat(chunks, size),
  );
}

export async function readJson(
  input: Readable,
  timeoutMs: number,
): Promise<unknown> {
  return JSON.parse(await readUtf8(input, timeoutMs)) as unknown;
}
