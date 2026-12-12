import {
  cpSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/index.js';
import { manifestSchema, sha256 } from '../../src/evaluation/manifest.js';
import type { Manifest } from '../../src/evaluation/manifest.js';
import type { benchmarkReport } from '../../src/evaluation/report.js';

const parent = realpathSync(tmpdir());
const sample = fileURLToPath(
  new URL('../../benchmarks/sample/', import.meta.url),
);
const progress = fileURLToPath(
  new URL('../../benchmarks/progress/', import.meta.url),
);
let root: string;
let fixture: string;
let data: string;
let path: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(parent, 'AgentCore replay ü ')));
  fixture = join(root, 'fixture');
  data = join(root, 'local data');
  cpSync(sample, fixture, { recursive: true });
  path = join(fixture, 'manifest.json');
});

afterEach(() => {
  expect(dirname(root)).toBe(parent);
  rmSync(root, { recursive: true, force: true });
});

async function invoke(command: string[], input = '', project = root) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(
    [...command, '--project', project, '--data-dir', data],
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

function editManifest(update: (manifest: Manifest) => void) {
  const manifest = manifestSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  update(manifest);
  writeFileSync(path, JSON.stringify(manifest));
}

async function run(...options: string[]) {
  const result = await invoke(['benchmark', 'run', path, '--json', ...options]);
  return {
    ...result,
    report: JSON.parse(result.stdout) as ReturnType<typeof benchmarkReport>,
  };
}

function databasePath() {
  const files = readdirSync(data).filter((file) => file.endsWith('.sqlite'));
  expect(files).toHaveLength(1);
  return join(data, files[0]!);
}

describe('benchmark replay', () => {
  it('verifies the sample, compares paired traces, and reloads exactly the stored result', async () => {
    const first = await run();
    expect(first.code).toBe(0);
    expect(first.report).toMatchObject({
      mode: 'offline-replay',
      summaries: [
        {
          strategy: 'identity',
          completed: 1,
          successRate: 1,
          cost: { status: 'unavailable', reason: 'missing-costs' },
        },
        { strategy: 'recorded-reference', completed: 1, successRate: 1 },
        { strategy: 'agentcore', unavailable: 1, successRate: null },
        { strategy: 'rtk', unavailable: 1 },
        { strategy: 'context-mode', unavailable: 1 },
      ],
      trials: [
        {
          verdict: 'passed',
          replay: { integrity: 'preserved', toolCalls: 4 },
          attempts: [
            {
              checks: [
                { id: 'summary', passed: true },
                { id: 'settings', passed: true },
              ],
            },
          ],
        },
        { verdict: 'passed', replay: { integrity: 'preserved' } },
        { verdict: 'unavailable' },
        { verdict: 'unavailable' },
        { verdict: 'unavailable' },
      ],
    });
    const pair = first.report.comparisons[0]!;
    expect(pair).toMatchObject({ pairedRepetitions: 1, successRateDelta: 0 });
    expect(pair.outputByteDelta).toBeLessThan(0);
    const saved = await invoke([
      'benchmark',
      'show',
      first.report.runId,
      '--json',
    ]);
    expect(saved).toEqual({ code: 0, stdout: first.stdout, stderr: '' });

    const again = await run();
    const deterministic = (result: typeof first) =>
      result.report.trials.map(({ replay, ...trial }) => {
        if (!replay) return trial;
        const { overheadMs, ...measurements } = replay;
        expect(overheadMs).toBeGreaterThanOrEqual(0);
        return { ...trial, measurements };
      });
    expect(again.report.manifestDigest).toBe(first.report.manifestDigest);
    expect(again.report.runId).not.toBe(first.report.runId);
    expect(deterministic(again)).toEqual(deterministic(first));
  });

  it('charges failed attempts and retries while counting verified repetitions at most once', async () => {
    editManifest((manifest) => {
      const trial = manifest.trials[0]!;
      const identity = trial.arms[0]!;
      const good = identity.attempts[0]!;
      const priced = (usdMicros: number) => ({
        basis: 'provider-estimated' as const,
        source: 'synthetic',
        usdMicros,
      });
      good.cost = priced(20);
      good.executionMs = 6;
      identity.attempts.unshift({
        artifacts: {},
        failure: 'tool',
        cost: priced(10),
        executionMs: 4,
      });
      manifest.trials.push({
        ...trial,
        repetition: 2,
        arms: [
          {
            strategy: 'identity',
            attempts: [
              {
                artifacts: { summary: good.artifacts.summary! },
                cost: priced(30),
                executionMs: 40,
              },
            ],
          },
        ],
      });
    });
    const result = await run();
    expect(result.code).toBe(1);
    expect(result.report.summaries[0]).toMatchObject({
      completed: 1,
      failed: 1,
      attempts: 3,
      successRate: 0.5,
      regressions: 1,
      cost: {
        status: 'available',
        totalUsdMicros: 60,
        usdMicrosPerVerifiedCompletion: 60,
        origin: 'fixture',
      },
      fixtureExecutionMs: { samples: 2, median: 25, p95: 40 },
    });
    expect(
      result.report.trials.find((trial) => trial.repetition === 2)?.attempts[0],
    ).toMatchObject({
      verdict: 'failed',
      failure: 'task',
      checks: [
        { id: 'summary', passed: true },
        { id: 'settings', passed: false },
      ],
    });
  });

  it('keeps incompatible billing and estimates separate', async () => {
    editManifest((manifest) => {
      const attempt = manifest.trials[0]!.arms[0]!.attempts[0]!;
      attempt.cost = {
        basis: 'provider-estimated',
        source: 'sample',
        usdMicros: 40,
      };
      manifest.trials[0]!.arms[0]!.attempts.unshift({
        artifacts: {},
        failure: 'infrastructure',
        cost: { basis: 'billing-reported', source: 'sample', usdMicros: 10 },
      });
    });
    const result = await run();
    expect(result.report.summaries[0]?.cost).toEqual({
      status: 'unavailable',
      reason: 'incompatible-cost-sources',
      coverage: { available: 2, attempts: 2 },
    });
  });

  it('keeps the cost unavailable when a verified repetition has partially priced attempts', async () => {
    editManifest((manifest) => {
      manifest.trials[0]!.arms[0]!.attempts.unshift({
        artifacts: {},
        failure: 'model',
        cost: { basis: 'provider-estimated', source: 'sample', usdMicros: 0 },
      });
    });
    const result = await run();
    expect(result.report.summaries[0]).toMatchObject({
      completed: 1,
      cost: {
        status: 'unavailable',
        reason: 'missing-costs',
        coverage: { available: 1, attempts: 2 },
      },
    });
  });

  it('pins a local session snapshot to an attempt and preserves version 1 observations during migration', async () => {
    expect(
      (
        await invoke(
          ['import-usage'],
          JSON.stringify({
            type: 'result',
            session_id: 'bench-session',
            usage: { input_tokens: 5 },
            total_cost_usd: 0.002,
          }),
        )
      ).code,
    ).toBe(0);
    const db = new DatabaseSync(databasePath());
    try {
      db.exec(
        'DROP TABLE experiments; DROP TABLE artifacts; DROP TABLE transformations; DROP TABLE eval_results; DROP TABLE tasks; DROP TABLE eval_runs; PRAGMA user_version = 1;',
      );
    } finally {
      db.close();
    }
    const old = await invoke(['report', '--json']);
    expect(JSON.parse(old.stdout).sessions[0].sessionId).toBe('bench-session');
    expect((await invoke(['benchmark', 'show', 'missing'])).code).toBe(1);
    editManifest((manifest) => {
      manifest.trials[0]!.arms[0]!.attempts[0]!.sessionId = 'bench-session';
    });
    const result = await run();
    expect(result.code).toBe(0);
    expect(result.report.trials[0]?.attempts[0]).toMatchObject({
      sessionId: 'bench-session',
      usage: [
        { kind: 'input_tokens', value: 5 },
        {},
        {},
        {},
        { kind: 'cost', value: 2000 },
      ],
      cost: { origin: 'local-session', usdMicros: 2000 },
    });
    expect((await invoke(['report', '--json'])).stdout).toBe(old.stdout);
  });

  it('reports replay metadata alterations separately and persists no raw outputs', async () => {
    const secret = 'SYNTHETIC-REPLAY-PAYLOAD';
    const file = join(fixture, 'reference-output.json');
    const trace = JSON.parse(readFileSync(file, 'utf8'));
    trace.events[3].exitCode = 0;
    trace.events[4].output = secret;
    const bytes = Buffer.from(JSON.stringify(trace));
    writeFileSync(file, bytes);
    editManifest((manifest) => {
      manifest.trials[0]!.arms[1]!.output!.sha256 = sha256(bytes);
    });
    const result = await run();
    expect(result.code).toBe(1);
    expect(result.report.trials[1]).toMatchObject({
      verdict: 'failed',
      replay: { integrity: 'event-mismatch' },
      attempts: [{ verdict: 'passed' }],
    });
    expect(result.report.summaries[1]?.cost).toMatchObject({
      status: 'unavailable',
      reason: 'no-verified-completions',
    });
    expect(result.stdout).not.toContain(secret);
    expect(readFileSync(databasePath()).includes(Buffer.from(secret))).toBe(
      false,
    );
  });

  it('rejects tampered fixtures and path traversal without creating benchmark data', async () => {
    writeFileSync(join(fixture, 'trace.json'), '{}');
    const corrupt = await invoke(['benchmark', 'run', path, '--json']);
    expect(corrupt).toMatchObject({ code: 1, stdout: '' });
    editManifest((manifest) => {
      manifest.trials[0]!.input.path = '../trace.json';
    });
    expect((await invoke(['benchmark', 'run', path, '--json'])).code).toBe(1);
    expect(readdirSync(root)).toEqual(['fixture']);
  });

  it('rejects a fixture symlink pointing outside the manifest directory', async () => {
    const outside = join(root, 'outside');
    cpSync(fixture, outside, { recursive: true });
    symlinkSync(outside, join(fixture, 'jump'), 'junction');
    editManifest((manifest) => {
      manifest.trials[0]!.input.path = 'jump/trace.json';
    });
    expect(await invoke(['benchmark', 'run', path, '--json'])).toMatchObject({
      code: 1,
      stdout: '',
    });
    expect(readdirSync(root)).toEqual(['fixture', 'outside']);
  });
});

describe('offline progress filtering', () => {
  it('keeps replay identical by default and preserves stored version 2 reports through migration', async () => {
    const previous = await run();
    const db = new DatabaseSync(databasePath());
    try {
      db.exec(
        'DROP TABLE experiments; DROP TABLE artifacts; DROP TABLE transformations; PRAGMA user_version = 2;',
      );
    } finally {
      db.close();
    }
    expect(
      (await invoke(['benchmark', 'show', previous.report.runId, '--json']))
        .stdout,
    ).toBe(previous.stdout);

    cpSync(progress, fixture, { recursive: true });
    const disabled = await run();
    expect(disabled.code).toBe(0);
    expect(disabled.report.comparisons[0]).toMatchObject({
      outputByteDelta: 0,
      successRateDelta: 0,
    });
    expect(disabled.report.context).toEqual({
      enabled: false,
      recovery: 'off',
    });
    expect(disabled.report.transformations).toHaveLength(6);
    expect(
      disabled.report.transformations.every(
        (record) => record.reason === 'disabled',
      ),
    ).toBe(true);
    expect(
      (await invoke(['benchmark', 'run', path, '--retain-originals'])).code,
    ).toBe(2);
    expect(
      (await invoke(['benchmark', 'show', previous.report.runId, '--json']))
        .stdout,
    ).toBe(previous.stdout);
  });

  it('reduces only the approved successful progress result and excludes raw content by default', async () => {
    cpSync(progress, fixture, { recursive: true });
    const result = await run('--filter-progress');
    expect(result.code).toBe(0);
    expect(result.report.comparisons[0]).toMatchObject({
      outputByteDelta: -119,
      successRateDelta: 0,
    });
    expect(result.report.transformations).toMatchObject([
      {
        toolUseId: 'tool-progress',
        decision: 'filtered',
        reason: 'adjacent-duplicates',
        loss: 'lossy',
        version: 'progress-v1',
        reductionBytes: 119,
        artifactId: null,
      },
      {
        toolUseId: 'tool-warnings',
        reason: 'unsupported-format',
        reductionBytes: 0,
      },
      {
        toolUseId: 'tool-failure',
        reason: 'unverified-success',
        reductionBytes: 0,
      },
      {
        toolUseId: 'tool-json',
        reason: 'unsupported-format',
        reductionBytes: 0,
      },
      {
        toolUseId: 'tool-ansi',
        reason: 'unsupported-format',
        reductionBytes: 0,
      },
      {
        toolUseId: 'tool-short',
        reason: 'insufficient-reduction',
        reductionBytes: 0,
      },
    ]);
    expect(result.report.transformations[0]!.elapsedMs).toBeGreaterThanOrEqual(
      0,
    );
    expect(
      (await invoke(['benchmark', 'show', result.report.runId, '--json']))
        .stdout,
    ).toBe(result.stdout);
    expect(result.stdout).not.toContain('Warning src/report.ts:17');
    expect(
      readFileSync(databasePath()).includes(Buffer.from('[progress] compile')),
    ).toBe(false);
  });

  it('recovers exact retained bytes only in the owning project and honors expiration', async () => {
    cpSync(progress, fixture, { recursive: true });
    const result = await run('--filter-progress', '--retain-originals');
    expect(result.code).toBe(0);
    const id = result.report.transformations[0]?.artifactId;
    expect(id).toEqual(expect.any(String));
    const original = JSON.parse(
      readFileSync(join(fixture, 'trace.json'), 'utf8'),
    ).events[1].output;
    expect(await invoke(['artifact', 'recover', id!])).toEqual({
      code: 0,
      stdout: original,
      stderr: '',
    });
    expect(
      await invoke(['artifact', 'recover', id!], '', fixture),
    ).toMatchObject({ code: 1, stdout: '' });
    expect((await invoke(['artifact', 'recover', '../invalid'])).code).toBe(2);
    expect(result.stdout).not.toContain('[progress] compile');

    const db = new DatabaseSync(databasePath());
    try {
      expect(
        db.prepare('SELECT COUNT(*) AS count FROM artifacts').get()?.count,
      ).toBe(1);
      db.prepare('UPDATE artifacts SET expires_at = ? WHERE id = ?').run(
        '2000-01-01T00:00:00.000Z',
        id!,
      );
      expect(await invoke(['artifact', 'recover', id!])).toMatchObject({
        code: 1,
        stdout: '',
      });
      await run();
      expect(
        db.prepare('SELECT COUNT(*) AS count FROM artifacts').get()?.count,
      ).toBe(0);
      expect(
        (await invoke(['benchmark', 'show', result.report.runId, '--json']))
          .stdout,
      ).toBe(result.stdout);
    } finally {
      db.close();
    }
  });

  it('rolls back a failed retention write and saves a pass-through run', async () => {
    cpSync(progress, fixture, { recursive: true });
    await run();
    const db = new DatabaseSync(databasePath());
    try {
      db.exec(`CREATE TRIGGER deny_recovery BEFORE INSERT ON artifacts
        BEGIN SELECT RAISE(ROLLBACK, 'synthetic write failure'); END`);
      const result = await run('--filter-progress', '--retain-originals');
      expect(result.code).toBe(0);
      expect(result.report.context).toEqual({
        enabled: true,
        recovery: 'unavailable',
      });
      expect(result.report.comparisons[0]).toMatchObject({
        outputByteDelta: 0,
      });
      expect(result.report.transformations[0]).toMatchObject({
        decision: 'pass-through',
        reason: 'recovery-unavailable',
        artifactId: null,
      });
      expect(
        db.prepare('SELECT COUNT(*) AS count FROM artifacts').get()?.count,
      ).toBe(0);
      expect(
        db.prepare('SELECT COUNT(*) AS count FROM eval_runs').get()?.count,
      ).toBe(2);
    } finally {
      db.close();
    }
  });
});
