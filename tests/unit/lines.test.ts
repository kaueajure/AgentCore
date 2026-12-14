import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { boundedLines } from '../../src/cli/lines.js';
import { readCodexOutput } from '../../src/cli/codex-run.js';

async function collect(lines: AsyncIterable<string | null>) {
  const values = [];
  for await (const line of lines) values.push(line);
  return values;
}

it('applies the byte limit to the payload rather than the CRLF delimiter', async () => {
  expect(
    await collect(boundedLines(Readable.from(['abc\r', '\nlong\r\nok\r']), 3)),
  ).toEqual(['abc', null, 'ok\r']);
});

it('preserves empty and fragmentary lines and rejects oversized or malformed UTF-8 by byte length', async () => {
  const unicode = Buffer.from('A🌱\n');
  const input = Readable.from([
    Buffer.from('one\n\n'),
    unicode.subarray(0, 2),
    unicode.subarray(2),
    Buffer.from('abcdef'),
    Buffer.from('gh\nok\n'),
    Buffer.from([0xff, 10]),
    Buffer.from('🌱🌱\nlast'),
  ]);
  expect(await collect(boundedLines(input, 5))).toEqual([
    'one',
    '',
    'A🌱',
    null,
    'ok',
    null,
    null,
    'last',
  ]);
  expect(await collect(boundedLines(Readable.from(['big tail']), 3))).toEqual([
    null,
  ]);
  expect(await collect(boundedLines(Readable.from([]), 3))).toEqual([]);
});

const thread = '{"type":"thread.started","thread_id":"test-thread"}';
const turn = '{"type":"turn.started"}';
const done =
  '{"type":"turn.completed","usage":{"input_tokens":5,"output_tokens":2}}';
const answer = (text: string) =>
  JSON.stringify({
    type: 'item.completed',
    item: { type: 'agent_message', text },
  });

it('rejects an oversized final message instead of silently reporting success', async () => {
  const printed: string[] = [];
  const lines = [
    thread,
    turn,
    '',
    answer('x'.repeat(1024)),
    answer('still drains stdout'),
    done,
  ];
  const result = await readCodexOutput(
    Readable.from(lines.map((line) => line + '\n')),
    (text) => printed.push(text),
    128,
  );
  expect(result).toBeUndefined();
  expect(printed).toEqual(['still drains stdout\n']);
});

it('continues to read fragmented replies and keeps valid output with blank lines', async () => {
  const printed: string[] = [];
  const stream = Buffer.from(
    [thread, '\r', turn, answer('🌱'), done].join('\n'),
  );
  const pieces = Array.from(stream, (byte) => Buffer.from([byte]));
  await expect(
    readCodexOutput(Readable.from(pieces), (text) => printed.push(text), 128),
  ).resolves.toMatchObject({
    outcome: 'completed',
    snapshot: { values: { input_tokens: 5 } },
  });
  expect(printed).toEqual(['🌱\n']);
  await expect(
    readCodexOutput(
      Readable.from([`${thread}\n${turn}\n{malformed}\n${done}`]),
      () => {},
    ),
  ).resolves.toBeUndefined();
  const invalidReply =
    '{"type":"item.completed","item":{"type":"agent_message","text":null}}';
  await expect(
    readCodexOutput(
      Readable.from([[thread, turn, invalidReply, done].join('\n')]),
      () => {},
    ),
  ).resolves.toBeUndefined();
});
