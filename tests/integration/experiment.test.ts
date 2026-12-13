import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { observeExperiment } from '../../src/adapters/codex.js';
import { sha256 } from '../../src/context/capture.js';
import { runCli } from '../../src/cli/index.js';
import { startDashboard } from '../../src/dashboard/server.js';
import type { Experiment } from '../../src/evaluation/experiment.js';
import { writeExperiment } from '../../src/storage/experiments.js';
import { privateDataRoot, projectFor } from '../../src/storage/project.js';

it('keeps authorization and unavailable treatment arms separate, persists isolated evidence, and verifies a recovered candidate', async () => {
  const parent = realpathSync.native(tmpdir());
  const root = mkdtempSync(join(parent, 'agentcore experiment '));
  try {
    const first = join(root, 'first');
    const second = join(root, 'second');
    mkdirSync(first);
    mkdirSync(second);
    const data = join(root, 'data');
    const entry = resolve('dist/cli/bin.js');
    const cli = async (args: string[], project = first) => {
      let out = '';
      let err = '';
      const code = await runCli(
        ['experiment', ...args, '--project', project, '--data-dir', data],
        '0.3.2',
        {
          writeOut: (value) => {
            out += value;
          },
          writeErr: (value) => {
            err += value;
          },
        },
        () => Readable.from([]),
        { node: process.execPath, entry },
      );
      return { code, err, value: out ? JSON.parse(out) : null };
    };
    const options = ['run', 'sqlite-rollback', '--model', 'fixture-model'];
    expect((await cli(options)).err).toContain('Explicit live authorization');
    expect((await cli(['list'])).value).toEqual([]);
    const unavailable = await cli([
      ...options,
      '--arm',
      'agentcore',
      '--authorize-live',
    ]);
    expect(unavailable.code).toBe(1);
    expect(unavailable.value).toMatchObject({
      state: 'unavailable',
      exitCode: null,
      usage: null,
    });
    expect((await cli(['show', unavailable.value.id], second)).code).toBe(1);

    const project = projectFor(first, data);
    const interrupted = {
      ...unavailable.value,
      id: 'de59dabf-a8bb-476e-96bd-6f89f4a1e6b0',
      arm: 'baseline',
      strategy: 'identity',
      state: 'running',
      conditionsDigest: 'a'.repeat(64),
      startedAt: '2026-12-12T00:00:00Z',
      finishedAt: null,
      ownerPid: null,
    } as Experiment;
    const workspace = join(
      privateDataRoot(project, false)!,
      `${project.id}.experiments`,
      interrupted.id,
    );
    mkdirSync(workspace, { recursive: true });
    execFileSync(process.execPath, [
      'scripts/check-native-pilot.mjs',
      '--prepare',
      interrupted.task,
      workspace,
    ]);
    await writeExperiment(project, interrupted);
    expect((await cli(['recover', interrupted.id])).value.state).toBe(
      'interrupted',
    );
    expect((await cli(['recover', interrupted.id])).code).toBe(1);
    expect((await cli(['verify', interrupted.id])).code).toBe(2);
    const checked = await cli(['verify', interrupted.id, '--reviewed']);
    expect(checked.code).toBe(1);
    expect(checked.value.verification.checks).toEqual([
      { id: 'preserve-original-error', kind: 'acceptance', passed: false },
      { id: 'commit-and-revert', kind: 'regression', passed: true },
    ]);
    expect((await cli(['verify', interrupted.id, '--reviewed'])).value).toEqual(
      checked.value,
    );
    expect((await cli(['compare'])).value).toMatchObject({
      status: 'unavailable',
      comparablePairs: 0,
      baselineGroups: [{ attempts: 1, verified: 0, rejected: 1 }],
    });
    const dashboard = await startDashboard(first, data);
    try {
      const response = await fetch(dashboard.url + '/experiments');
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain('Experimentos');
      expect(html).toContain('Reprovada');
      expect(html).toContain('ainda precisa ser validada');
    } finally {
      await new Promise<void>((done, reject) =>
        dashboard.server.close((error) => (error ? reject(error) : done())),
      );
    }
  } finally {
    expect(dirname(root)).toBe(parent);
    rmSync(root, { recursive: true, force: true });
  }
});

it('extracts reported metrics and deduplicates tool events without retaining provider output', async () => {
  const fixture = [
    { type: 'thread.started', thread_id: 'fixture-thread' },
    { type: 'turn.started' },
    {
      type: 'item.completed',
      item: {
        id: 'item_1',
        type: 'command_execution',
        status: 'failed',
        aggregated_output: 'SYNTHETIC PRIVATE OUTPUT',
      },
    },
    {
      type: 'item.completed',
      item: {
        id: 'item_2',
        type: 'mcp_tool_call',
        server: 'agentcore',
        tool: 'agentcore_summary',
        status: 'completed',
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                replay: null,
                tokenSavings: null,
                billedCostSavings: null,
                recentSessions: [],
              }),
            },
          ],
        },
      },
    },
    {
      type: 'turn.completed',
      usage: { input_tokens: 17, cached_input_tokens: 10, output_tokens: 3 },
    },
  ];
  const observed = await observeExperiment(
    Readable.from(
      [...fixture.slice(0, -1), fixture[2], fixture[4]].map(
        (event) => JSON.stringify(event) + '\n',
      ),
    ),
  );
  expect(observed).toMatchObject({
    capture: {
      snapshot: {
        source: 'codex.exec',
        values: { input_tokens: 17, cache_read_tokens: 10, cost: null },
      },
    },
    tools: { commands: 1, mcp: 1, errors: 1, agentcoreSummarySucceeded: true },
  });
  expect(JSON.stringify(observed)).not.toContain('SYNTHETIC PRIVATE OUTPUT');
  expect(
    (
      await observeExperiment(
        Readable.from(
          fixture.slice(0, -1).map((event) => JSON.stringify(event) + '\n'),
        ),
      )
    ).capture,
  ).toBeNull();
});

it('records progress result digests and interpretation counters without result bodies', async () => {
  const text = 'SYNTHETIC PRIVATE TOOL OUTPUT';
  const item = {
    id: 'mcp_1',
    type: 'mcp_tool_call',
    server: 'agentcore',
    tool: 'agentcore_read_progress',
  };
  const counts = { prepare: 0, compile: 12, bundle: 0, finalize: 1 };
  const observed = await observeExperiment(
    [
      { type: 'thread.started', thread_id: 'fixture' },
      { type: 'turn.started' },
      { type: 'item.started', item },
      {
        type: 'item.completed',
        item: {
          ...item,
          status: 'completed',
          result: { content: [{ type: 'text', text }] },
        },
      },
      {
        type: 'item.completed',
        item: { ...item, id: 'mcp_2', status: 'failed' },
      },
      {
        type: 'item.completed',
        item: {
          id: 'message_1',
          type: 'agent_message',
          text: JSON.stringify(counts),
        },
      },
      { type: 'turn.completed' },
    ].map((event) => JSON.stringify(event)),
    true,
  );
  expect(observed.progress).toEqual({
    progressAttempted: 1,
    progressCalls: [{ digest: sha256(text) }, { digest: null }],
    interpretation: counts,
    interpretationObserved: true,
    interpretationFollowsResponse: true,
    turnStarted: true,
  });
  expect(observed.capture?.snapshot.values.input_tokens).toBeNull();
  expect(JSON.stringify(observed)).not.toContain(text);
});
