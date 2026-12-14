import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { runCli } from '../../src/cli/index.js';
import {
  observeCodexProcess,
  requireAvailableModel,
} from '../../src/cli/experiment-runtime.js';
import { summarizeDiagnostics } from '../../src/cli/experiment.js';
import { serveMcp } from '../../src/cli/mcp.js';
import { readSmokeTrace } from '../../src/cli/mcp-smoke-trace.js';

const emptyTrace = {
  started: false,
  listed: false,
  attempted: false,
  replied: false,
};
const turnStart = [
  { type: 'thread.started', thread_id: 'fixture-thread' },
  { type: 'turn.started' },
];
async function runFixture(events: object[], stderr = '', status = 0) {
  const source = `process.stdin.resume(); process.stdout.write(${JSON.stringify(events.map((event) => JSON.stringify(event)).join('\n') + '\n')}); process.stderr.write(${JSON.stringify(stderr)}); process.exitCode = ${status};`;
  return observeCodexProcess(
    process.execPath,
    ['-e', source],
    process.cwd(),
    '',
    8000,
  ).evidence;
}

it.each(['MODEL_ID', 'YOUR_MODEL', '<MODEL_ID>', '', 'model-id', ' '])(
  'rejects the model placeholder %j before launching anything',
  async (model) => {
    let stderr = '';
    const status = await runCli(
      [
        'experiment',
        'run',
        'sqlite-rollback',
        '--model',
        model,
        '--mcp-smoke',
        '--authorize-live',
      ],
      '0.3.2',
      {
        writeOut: () => {},
        writeErr: (value) => {
          stderr += value;
        },
      },
    );
    expect(status).toBe(2);
    expect(stderr).toContain('model identifier');
  },
);

it('rejects an unavailable model against the supplied catalog without a hardcoded model list', () => {
  expect(() =>
    requireAvailableModel('missing-from-catalog', ['fixture-available']),
  ).toThrow(/Model unavailable/);
  expect(() =>
    requireAvailableModel('fixture-available', ['fixture-available']),
  ).not.toThrow();
});

it('distinguishes a missing executable from exit code 1', async () => {
  const result = await observeCodexProcess(
    join(process.cwd(), 'missing-experiment-codex-executable'),
    [],
    process.cwd(),
    '',
    1000,
  ).evidence;
  expect(result.exitCode).toBeNull();
  expect(result.process).toMatchObject({
    started: false,
    termination: 'spawn-error',
    spawnError: 'ENOENT',
  });
  const failed = await runFixture(
    [
      ...turnStart,
      {
        type: 'turn.failed',
        error: { message: 'The model does not exist. PRIVATE_PROMPT' },
      },
    ],
    '',
    1,
  );
  expect(failed.exitCode).toBe(1);
  const diagnostics = summarizeDiagnostics(failed, emptyTrace);
  expect(diagnostics).toMatchObject({
    process: { started: true, termination: 'exit' },
    modelAccepted: false,
    modelFinished: false,
    mcp: { assessment: 'not-reached' },
  });
  expect(diagnostics.reasons[0]?.code).toBe('model-unavailable');
  expect(JSON.stringify(failed)).not.toContain('PRIVATE_PROMPT');
});

it('records a timeout separately from a process that exits with an error', async () => {
  const observed = await observeCodexProcess(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000)'],
    process.cwd(),
    '',
    150,
  ).evidence;
  expect(observed.exitCode).toBeNull();
  expect(observed.process).toMatchObject({
    started: true,
    termination: 'timeout',
    signal: 'SIGKILL',
  });
});

it('classifies bounded stderr and retains no credential or path text', async () => {
  const observed = await runFixture(
    [],
    'Authentication failed: Bearer PRIVATE_TOKEN\nSandbox startup failed at PRIVATE_PATH\n' +
      'x'.repeat(18_000) +
      '\n',
    1,
  );
  expect(observed.stderr).toEqual({ present: true, truncated: true });
  expect(observed.stderrReasons).toEqual(['authentication', 'sandbox']);
  expect(JSON.stringify(observed)).not.toMatch(/PRIVATE_TOKEN|PRIVATE_PATH/);
});

it('records a CLI argument rejection before a turn without keeping the rejected argument', async () => {
  const observed = await runFixture(
    [],
    "error: unexpected argument 'PRIVATE_ARGUMENT' found\n",
    2,
  );
  expect(observed.exitCode).toBe(2);
  expect(observed.stderrReasons).toEqual(['cli-arguments']);
  expect(observed.capture).toBeNull();
  expect(JSON.stringify(observed)).not.toContain('PRIVATE_ARGUMENT');
});

it('distinguishes MCP startup failure from a discovered tool left unused', async () => {
  const failed = await runFixture(
    [
      ...turnStart,
      {
        type: 'turn.failed',
        error: { message: 'MCP server agentcore failed to initialize' },
      },
    ],
    '',
    1,
  );
  expect(summarizeDiagnostics(failed, emptyTrace).mcp).toMatchObject({
    serverStarted: false,
    toolDiscovered: false,
    assessment: 'infrastructure-failure',
  });
  const finished = await runFixture([...turnStart, { type: 'turn.completed' }]);
  expect(finished.capture?.snapshot.values.input_tokens).toBeNull();
  expect(
    summarizeDiagnostics(finished, {
      ...emptyTrace,
      started: true,
      listed: true,
    }),
  ).toMatchObject({
    modelAccepted: true,
    modelFinished: true,
    mcp: {
      toolDiscovered: true,
      callAttempted: false,
      responseReceived: null,
      assessment: 'not-used',
    },
  });
});

it('keeps reported tokens on a failed turn without synthesizing missing fields', async () => {
  const observed = await runFixture(
    [...turnStart, { type: 'turn.failed', usage: { cached_input_tokens: 19 } }],
    '',
    1,
  );
  expect(observed.capture).toMatchObject({
    outcome: 'failed',
    snapshot: {
      values: {
        input_tokens: null,
        output_tokens: null,
        cache_read_tokens: 19,
        cost: null,
      },
    },
  });
});

it('tracks lifecycle markers on the real MCP handler and confirms the returned summary in Codex JSONL', async () => {
  const dir = realpathSync.native(tmpdir());
  const root = mkdtempSync(join(dir, 'agentcore diagnostics '));
  try {
    const parent = join(root, `${'a'.repeat(64)}.experiments`);
    const workspace = join(parent, '9e44814c-ab2e-4eed-8804-ae67ff1ed695');
    mkdirSync(workspace, { recursive: true, mode: 0o700 });
    const lines = [] as string[];
    await serveMcp(
      Readable.from(
        [
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: { protocolVersion: '2025-11-25' },
          },
          { jsonrpc: '2.0', id: 2, method: 'tools/list' },
          {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: {
              name: 'agentcore_summary',
              arguments: { projectRoot: workspace },
            },
          },
        ].map((event) => JSON.stringify(event) + '\n'),
      ),
      (line) => lines.push(line),
      { project: workspace, dataDir: root, experimentSmoke: true },
      '0.3.2',
    );
    const trace = readSmokeTrace(workspace);
    expect(trace).toEqual({
      started: true,
      listed: true,
      attempted: true,
      replied: true,
    });
    const result = JSON.parse(lines[2]!).result;
    const item = {
      id: 'item_0',
      type: 'mcp_tool_call',
      server: 'agentcore',
      tool: 'agentcore_summary',
      status: 'completed',
      result,
    };
    const observed = await runFixture([
      ...turnStart,
      { type: 'item.started', item: { ...item, status: 'in_progress' } },
      { type: 'item.completed', item },
      { type: 'turn.completed', usage: { input_tokens: 7 } },
    ]);
    expect(observed.capture?.snapshot.values).toMatchObject({
      input_tokens: 7,
      output_tokens: null,
    });
    expect(summarizeDiagnostics(observed, trace)).toMatchObject({
      modelFinished: true,
      mcp: {
        serverStarted: true,
        callAttempted: true,
        callCompleted: true,
        responseReceived: true,
        assessment: 'used',
      },
    });
  } finally {
    expect(dirname(root)).toBe(dir);
    rmSync(root, { recursive: true, force: true });
  }
});
