import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
  chmodSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { expect, it, vi } from 'vitest';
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
    let hookError = '';
    const conflictingHook = await runCli(
      ['hook', 'claude-code', '--project', project, '--data-dir', data],
      '0.1.0',
      {
        writeOut: () => {},
        writeErr: (text) => {
          hookError += text;
        },
      },
      () =>
        Readable.from([
          JSON.stringify({
            hook_event_name: 'SessionStart',
            session_id: 'codex-synthetic-thread',
            cwd: project,
            source: 'startup',
          }),
        ]),
    );
    expect(conflictingHook).toBe(0);
    expect(hookError).toContain('skipped a hook observation');
    const db = new DatabaseSync(
      join(
        data,
        readdirSync(data).find((name) => name.endsWith('.sqlite'))!,
      ),
      { readOnly: true },
    );
    try {
      expect(
        db.prepare('SELECT count(*) AS count FROM events').get()?.count,
      ).toBe(0);
    } finally {
      db.close();
    }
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

it('returns failure from the launcher when a reply is discarded and records complete runs', async () => {
  const parent = realpathSync(tmpdir());
  const project = realpathSync(
    mkdtempSync(join(parent, 'agentcore codex launcher ')),
  );
  const data = join(project, 'data');
  const argv = ['codex', '--project', project, '--data-dir', data];
  const command = join(
    project,
    process.platform === 'win32' ? 'codex.cmd' : 'codex',
  );
  try {
    const source = `const fs = require('node:fs');
      const prompt = fs.readFileSync(0, 'utf8');
      const events = ${JSON.stringify(complete)};
      events.splice(-1, 0, {type:'item.completed', item:{type:'agent_message', text: prompt === 'large' ? 'x'.repeat(1100000) : 'reply'}});
      for (const event of events) console.log(JSON.stringify(event));`;
    writeFileSync(join(project, 'launcher.cjs'), source);
    const shim =
      process.platform === 'win32'
        ? '@echo off\r\n"%AGENTCORE_TEST_NODE%" "%~dp0launcher.cjs" %*\r\n'
        : '#!/bin/sh\nexec "$AGENTCORE_TEST_NODE" "$PWD/launcher.cjs" "$@"\n';
    writeFileSync(command, shim);
    if (process.platform !== 'win32') chmodSync(command, 0o700);
    vi.stubEnv('AGENTCORE_TEST_NODE', process.execPath);
    vi.stubEnv('PATH', [project, process.env.PATH].join(delimiter));
    let stdout = '';
    let stderr = '';
    const output = {
      writeOut: (text: string) => {
        stdout += text;
      },
      writeErr: (text: string) => {
        stderr += text;
      },
    };
    expect(await runCli([...argv, 'large'], '0.3.1', output)).toBe(1);
    expect(stderr).toContain('oversized JSONL');
    expect(stdout).not.toContain('metrics saved');
    expect(stdout.length).toBe(0);
    stderr = '';
    expect(await runCli([...argv, 'normal'], '0.3.1', output)).toBe(0);
    expect(stderr).toBe('');
    expect(stdout).toContain('reply\nCodex session metrics saved locally.');
  } finally {
    vi.unstubAllEnvs();
    expect(dirname(project)).toBe(parent);
    rmSync(project, { recursive: true, force: true });
  }
});
