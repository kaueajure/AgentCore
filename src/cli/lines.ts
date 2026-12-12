import { StringDecoder } from 'node:string_decoder';
import type { Readable } from 'node:stream';

/** Decode newline-delimited input with a separate memory budget for each message. */
export async function* boundedLines(input: Readable, limit = 1024 * 1024) {
  const decoder = new StringDecoder('utf8');
  let buffered = '';
  let oversized = false;
  for await (const chunk of input) {
    const parts = (
      typeof chunk === 'string' ? chunk : decoder.write(chunk)
    ).split('\n');
    for (const [index, part] of parts.entries()) {
      if (!oversized) {
        if (buffered.length + part.length > limit) {
          oversized = true;
          buffered = '';
        } else buffered += part;
      }
      if (index < parts.length - 1) {
        yield oversized ? null : buffered;
        buffered = '';
        oversized = false;
      }
    }
  }
  const tail = decoder.end();
  if (oversized || buffered.length + tail.length > limit) yield null;
  else if (buffered || tail) yield buffered + tail;
}
