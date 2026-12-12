import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  renameSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/index.js';
import { maxInputBytes } from '../../src/cli/input.js';

const parent = realpathSync(tmpdir());
let root: string;
let project: string;
let dataDir: string;
const session = 'session-phase2';
const secret = 'SYNTHETIC-SECRET-DO-NOT-PERSIST';

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(parent, 'agentcore observação ')));
  project = join(root, 'project ü');
  dataDir = join(root, 'data');
  mkdirSync(project);
});

afterEach(() => {
  expect(dirname(root)).toBe(parent);
  rmSync(root, { recursive: true, force: true });
});

async function cli(command: string[], input = '', selectedProject = project) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(
    [...command, '--project', selectedProject, '--data-dir', dataDir],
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
  return { code, stdout, stderr };
}

async function event(hookEvent: string, extra: Record<string, unknown> = {}) {
  const result = await cli(
    ['hook', 'claude-code'],
    JSON.stringify({
      hook_event_name: hookEvent,
      session_id: session,
      cwd: secret,
      transcript_path: secret,
      ...extra,
    }),
  );
  expect(result).toEqual({ code: 0, stdout: '', stderr: '' });
}

function onlyDatabase(): string {
  const files = readdirSync(dataDir).filter((file) => file.endsWith('.sqlite'));
  expect(files).toHaveLength(1);
  return join(dataDir, files[0]!);
}

describe('passive observation', () => {
  it('pairs out-of-order tools, deduplicates deliveries and reports partial coverage', async () => {
    await event('SessionEnd', { reason: 'other' });
    await event('SessionStart', { source: 'startup' });
    const bash = {
      tool_use_id: 'tool-a',
      tool_name: 'Bash',
      tool_input: { command: secret },
    };
    await event('PostToolUse', { ...bash, duration_ms: 4, tool_response: 'á' });
    await event('PostToolUse', { ...bash, duration_ms: 4, tool_response: 'á' });
    await event('PreToolUse', bash);
    await event('PreToolUse', { ...bash, tool_use_id: 'tool-pending' });
    const failed = { ...bash, tool_use_id: 'tool-failed' };
    await event('PostToolUseFailure', {
      ...failed,
      duration_ms: 5,
      is_interrupt: true,
      error: secret,
    });
    const conflict = { ...bash, tool_use_id: 'tool-conflict' };
    await event('PostToolUse', {
      ...conflict,
      duration_ms: 100,
      tool_response: secret,
    });
    await event('PostToolUseFailure', { ...conflict, duration_ms: 200 });
    await event('PreCompact', {
      trigger: 'manual',
      custom_instructions: secret,
    });
    await event('PostCompact', { trigger: 'manual', compact_summary: secret });
    await event('PostCompact', { trigger: 'manual', compact_summary: secret });

    const output = await cli(['report', '--json', '--session', session]);
    expect(output.code).toBe(0);
    expect(output.stdout).not.toContain(secret);
    expect(JSON.parse(output.stdout)).toMatchObject({
      schemaVersion: 1,
      sessions: [
        {
          sessionId: session,
          status: 'end-observed',
          hooks: {
            total: 11,
            starts: 1,
            ends: 1,
            compactStarts: 1,
            compactEnds: 2,
          },
          tools: {
            observed: 4,
            succeeded: 1,
            failed: 1,
            interrupted: 1,
            incomplete: 1,
            conflicts: 1,
            terminalsWithoutStart: 2,
            duration: {
              status: 'available',
              value: 9,
              coverage: 'partial',
              basis: 'provider-reported',
            },
            textOutputSize: {
              status: 'available',
              value: 2,
              coverage: 'partial',
              basis: 'measured-locally',
            },
          },
          billedCost: { status: 'unavailable' },
        },
      ],
    });
    expect(JSON.parse(output.stdout).sessions[0].usage).toHaveLength(5);
    expect(
      JSON.parse(output.stdout).sessions[0].usage.every(
        (reading: { status: string }) => reading.status === 'unavailable',
      ),
    ).toBe(true);
    for (const file of readdirSync(dataDir)) {
      expect(
        readFileSync(join(dataDir, file)).includes(Buffer.from(secret)),
      ).toBe(false);
    }
  });

  it('stays silent on stdout for malformed and oversized hook inputs without creating data', async () => {
    const malformed = await cli(['hook', 'claude-code'], '{' + secret);
    const oversized = await cli(
      ['hook', 'claude-code'],
      'x'.repeat(maxInputBytes + 1),
    );
    for (const result of [malformed, oversized]) {
      expect(result).toMatchObject({ code: 0, stdout: '' });
      expect(result.stderr).toContain('skipped a hook observation');
      expect(result.stderr).not.toContain(secret);
    }
    const report = await cli(['report', '--json']);
    expect(JSON.parse(report.stdout).sessions).toEqual([]);
    expect(readdirSync(root)).toEqual(['project ü']);
  });

  it('does not mix data from different projects and preserves unended sessions', async () => {
    await event('SessionStart');
    const second = join(root, 'second');
    mkdirSync(second);
    expect(
      JSON.parse((await cli(['report', '--json'], '', second)).stdout).sessions,
    ).toEqual([]);
    const first = await cli(['report']);
    expect(first.stdout).toContain('end-unobserved');
    expect(first.stdout).toContain('Billed cost: unavailable');
  });

  it('fails open during lock contention and recovers after the writer releases its lock', async () => {
    await event('SessionStart');
    const db = new DatabaseSync(onlyDatabase());
    try {
      db.exec('BEGIN IMMEDIATE');
      const skipped = await cli(
        ['hook', 'claude-code'],
        JSON.stringify({
          session_id: session,
          hook_event_name: 'SessionEnd',
        }),
      );
      expect(skipped).toMatchObject({ code: 0, stdout: '' });
      expect(skipped.stderr).toContain('skipped a hook observation');
      db.exec('ROLLBACK');
    } finally {
      db.close();
    }
    await event('SessionEnd');
    expect(
      JSON.parse((await cli(['report', '--json'])).stdout).sessions[0].hooks
        .ends,
    ).toBe(1);
  });

  it('rejects a database copied across project scopes and unsupported schema versions', async () => {
    await event('SessionStart');
    const dbPath = onlyDatabase();
    const second = join(root, 'second');
    mkdirSync(second);
    const emptyReport = await cli(['report', '--json'], '', second);
    const otherId = JSON.parse(emptyReport.stdout).projectId;
    const moved = join(dataDir, otherId + '.sqlite');
    renameSync(dbPath, moved);
    expect((await cli(['report'], '', second)).code).toBe(1);
    renameSync(moved, dbPath);

    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA user_version = 5');
    db.close();
    expect((await cli(['report'])).code).toBe(1);
  });
});

describe('headless usage import', () => {
  it('imports a session snapshot and replaces only with explicit permission', async () => {
    const input = {
      type: 'result',
      subtype: 'success',
      session_id: session,
      total_cost_usd: 0.0123456,
      usage: {
        input_tokens: 0,
        output_tokens: 5,
        cache_read_input_tokens: null,
      },
      result: secret,
      modelUsage: { [secret]: { costUSD: 1 } },
    };
    const command = ['import-usage'];
    expect((await cli(command, JSON.stringify(input))).stdout).toContain(
      'stored',
    );
    expect(
      (
        await cli(
          command,
          JSON.stringify({ ...input, result: 'different ignored content' }),
        )
      ).stdout,
    ).toContain('unchanged');
    const changes = JSON.stringify({ ...input, total_cost_usd: 0.25 });
    expect((await cli(command, changes)).code).toBe(1);

    const before = JSON.parse((await cli(['report', '--json'])).stdout)
      .sessions[0];
    expect(before).toMatchObject({
      status: 'usage-only',
      firstObservedAt: null,
      usage: [
        { value: 0, basis: 'provider-reported' },
        { value: 5, basis: 'provider-reported' },
        { status: 'unavailable' },
        { status: 'unavailable' },
        { value: 12346, basis: 'provider-estimated' },
      ],
    });
    expect((await cli([...command, '--replace'], changes)).stdout).toContain(
      'replaced',
    );
    await event('SessionStart');
    const after = await cli(['report']);
    expect(after.stdout).toContain('0.250000 USD (provider-estimated)');
    expect(after.stdout).toContain('end-unobserved');
    expect(readFileSync(onlyDatabase()).includes(Buffer.from(secret))).toBe(
      false,
    );
  });

  it('rejects non-result and negative token values without exposing the input', async () => {
    for (const input of [
      { type: 'system', session_id: session, result: secret },
      {
        type: 'result',
        session_id: session,
        usage: { input_tokens: -1 },
        result: secret,
      },
    ]) {
      const result = await cli(['import-usage'], JSON.stringify(input));
      expect(result).toMatchObject({ code: 1, stdout: '' });
      expect(result.stderr).not.toContain(secret);
    }
  });
});
