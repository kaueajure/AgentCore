import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { readCodexExec } from '../../src/adapters/codex.js';
import { runCli } from '../../src/cli/index.js';

const secret = 'SYNTHETIC-CODEX-PRIVATE-CONTENT';
const complete = [
  { type: 'thread.started', thread_id: 'synthetic-thread' },
  { type: 'turn.started' },
  {
    type: 'item.completed',
    item: {
      type: 'command_execution',
      id: 'item_0',
      aggregated_output: secret,
    },
  },
  {
    type: 'item.completed',
    item: { type: 'command_execution', id: 'item_0', command: secret },
  },
  {
    type: 'turn.completed',
    usage: {
      input_tokens: 123,
      cached_input_tokens: 100,
      output_tokens: 19,
      reasoning_output_tokens: 7,
    },
  },
];
const jsonl = (events: object[]) =>
  events.map((event) => JSON.stringify(event)).join('\r\n');

it('imports Codex usage once and retains no command or output content', async () => {
  const parent = realpathSync(tmpdir());
  const project = realpathSync(
    mkdtempSync(join(parent, 'agentcore codex import ')),
  );
  const data = join(project, 'data');
  async function invoke(args: string[], input = '') {
    let stdout = '';
    let stderr = '';
    const code = await runCli(
      [...args, '--project', project, '--data-dir', data],
      '0.1.0',
      {
        writeOut: (value) => {
          stdout += value;
        },
        writeErr: (value) => {
          stderr += value;
        },
      },
      () => Readable.from([Buffer.from(input)]),
    );
    expect(code).toBe(0);
    expect(stderr).toBe('');
    return JSON.parse(stdout);
  }
  try {
    expect(await invoke(['import-codex'], jsonl(complete))).toMatchObject({
      commands: 1,
      outcome: 'completed',
      result: 'stored',
      sessionId: 'codex-synthetic-thread',
    });
    expect((await invoke(['import-codex'], jsonl(complete))).result).toBe(
      'unchanged',
    );
    const result = await invoke(['report', '--json']);
    expect(result.sessions).toEqual([
      expect.objectContaining({
        platform: 'codex',
        usage: expect.arrayContaining([
          expect.objectContaining({
            kind: 'input_tokens',
            value: 123,
            source: 'codex.exec',
          }),
          expect.objectContaining({ kind: 'cache_read_tokens', value: 100 }),
          expect.objectContaining({
            kind: 'reasoning_output_tokens',
            value: 7,
          }),
          expect.objectContaining({ kind: 'cost', status: 'unavailable' }),
        ]),
      }),
    ]);
    for (const file of readdirSync(data)) {
      expect(readFileSync(join(data, file)).includes(Buffer.from(secret))).toBe(
        false,
      );
    }
  } finally {
    expect(dirname(project)).toBe(parent);
    rmSync(project, { recursive: true, force: true });
  }
});

it('keeps failed-turn usage unavailable', () => {
  expect(
    readCodexExec(
      jsonl([
        ...complete.slice(0, 2),
        { type: 'turn.failed', error: { message: secret } },
      ]),
    ),
  ).toMatchObject({
    outcome: 'failed',
    snapshot: { values: { input_tokens: null, cost: null } },
  });
});

it('rejects truncated streams and multiple turns', () => {
  expect(() => readCodexExec(jsonl(complete.slice(0, -1)))).toThrow();
  expect(() =>
    readCodexExec(jsonl([...complete, ...complete.slice(1)])),
  ).toThrow();
});
