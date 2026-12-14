import { expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { observeExperiment } from '../../src/adapters/codex.js';
import { sha256 } from '../../src/context/capture.js';
import {
  forensicChain,
  forensicArtifactLimit,
  forensicCoverage,
  verifyForensicArtifact,
  verifyForensicChain,
} from '../../src/context/forensic-chain.js';
import { filterProgress } from '../../src/context/progress.js';
import { semanticFacts } from '../../src/context/semantic.js';
import { createProgressReader } from '../../src/context/mcp-progress.js';

const original =
  '[progress] compile\n'.repeat(5) +
  '[progress] prepare\n'.repeat(2) +
  '[progress] compile\n'.repeat(3) +
  '[progress] finalize\n';
const compact = filterProgress(
  original,
  0,
  true,
  'required',
  'progress-v2',
).output;
const workspace = 'workspace-private';
const tool = {
  id: 'item_2',
  type: 'mcp_tool_call',
  server: 'agentcore',
  tool: 'agentcore_read_progress',
};
const response = JSON.stringify({
  schemaVersion: 1,
  source: 'build-progress-v1',
  complete: true,
  exitCode: 0,
  stdout: compact,
  stderr: '',
});
const start = [
  { type: 'thread.started', thread_id: 'fixture' },
  { type: 'turn.started' },
];
const finish = { type: 'turn.completed' };
const events = (...raw: unknown[]) => raw.map((v) => JSON.stringify(v));

it('keeps the explicit default and restores the exact approved original via MCP', () => {
  const directory = realpathSync.native(
    mkdtempSync(join(tmpdir(), 'agentcore-format-test-')),
  );
  try {
    const raw = JSON.stringify({ ...JSON.parse(response), stdout: original });
    writeFileSync(join(directory, 'capture.json'), raw);
    const tool = createProgressReader(
      directory,
      'capture.json',
      'progress',
      sha256(raw),
      undefined,
      undefined,
      'progress-v2',
    );
    expect(tool({ projectRoot: directory }).content[0]?.text).toBe(response);
    expect(
      tool({ projectRoot: directory, view: 'original' }).content[0]?.text,
    ).toBe(raw);
    const mismatch = createProgressReader(
      directory,
      'capture.json',
      'progress',
      sha256('other'),
      undefined,
      undefined,
      'progress-v2',
    );
    expect(mismatch({ projectRoot: directory })).toMatchObject({
      isError: true,
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('uses unambiguous totals, preserving recurring runs, ties and absent stages', () => {
  expect(compact).toBe(
    '[progress] compile | total=5\n[progress] prepare | total=2\n[progress] compile | total=3\n[progress] finalize\n',
  );
  const facts = semanticFacts(original);
  expect(semanticFacts(compact)).toEqual(facts);
  expect(facts).toEqual({
    prepare: 2,
    compile: 8,
    bundle: 0,
    finalize: 1,
    order: ['compile', 'prepare', 'compile', 'finalize'],
    mostFrequent: 'compile',
    total: 11,
  });
  expect(
    semanticFacts('[progress] bundle\n[progress] finalize')?.mostFrequent,
  ).toBe('bundle');
  expect(semanticFacts('[progress] compile | total=0')).toBeUndefined();
  const legacy = filterProgress(original, 0, true, 'required');
  expect(legacy.output).toContain('(repeated 5 times)');
  expect(Buffer.byteLength(compact)).toBeLessThan(legacy.outputBytes);
  expect(
    filterProgress(original, 0, true, 'unavailable', 'progress-v2').output,
  ).toBe(original);
});

it('retains the observed view with each digest without retaining arguments', async () => {
  const completed = (id: string, args: unknown) => ({
    type: 'item.completed',
    item: {
      ...tool,
      id,
      arguments: args,
      status: 'completed',
      result: { content: [{ type: 'text', text: response }] },
    },
  });
  const result = await observeExperiment(
    events(
      ...start,
      completed('item_1', { projectRoot: workspace }),
      completed('item_2', { projectRoot: workspace, view: 'original' }),
      completed('item_3', undefined),
      finish,
    ),
    true,
    workspace,
  );
  const digest = sha256(response);
  expect(result.progress?.progressCalls).toEqual([
    { digest, view: 'default' },
    { digest, view: 'original' },
    { digest, view: null },
  ]);
});

it('attributes managed results and diagnoses failed commands without retaining their output', async () => {
  const result = await observeExperiment(
    events(
      ...start,
      {
        type: 'item.completed',
        item: {
          ...tool,
          tool: 'agentcore_workflow',
          status: 'completed',
          arguments: { operation: 'test', private: 'private-argument' },
          result: { content: [{ type: 'text', text: 'private-result' }] },
        },
      },
      {
        type: 'item.completed',
        item: {
          type: 'command_execution',
          id: 'item_9',
          status: 'failed',
          exit_code: 1,
          command: 'node --test private-argument',
          aggregated_output: 'not ok 1 case\nprivate-output',
        },
      },
      finish,
    ),
    true,
    workspace,
  );
  expect(result.forensics?.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        event: 'item.completed',
        data: expect.objectContaining({
          tool: 'agentcore_workflow',
          arguments: { operation: 'test' },
          response: { digest: sha256('private-result'), toolError: false },
        }),
      }),
      expect.objectContaining({
        event: 'tool.error',
        data: expect.objectContaining({
          callId: 'item_9',
          exitCode: 1,
          toolType: 'command_execution',
          commandDiagnostic: 'test-failure',
        }),
      }),
    ]),
  );
  expect(JSON.stringify(result.forensics)).not.toMatch(
    /private-(argument|result|output)/,
  );
  expect(result.forensics?.incidents).toHaveLength(1);
  expect(result.forensics?.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        data: expect.objectContaining({
          callId: 'item_9',
          commandScope: { mentionsBoundVault: false, mentionsTestRunner: true },
        }),
      }),
    ]),
  );
});

it('keeps scoped public chronology and excludes private messages, paths and outputs', async () => {
  const privateText = 'secret@example.test sk-synthetic-credential';
  const result = await observeExperiment(
    events(
      ...start,
      {
        type: 'item.started',
        item: {
          ...tool,
          arguments: {
            projectRoot: workspace,
            view: 'default',
            ignored: privateText,
          },
        },
      },
      {
        type: 'item.completed',
        item: {
          ...tool,
          status: 'completed',
          result: { content: [{ type: 'text', text: response }] },
        },
      },
      {
        type: 'item.completed',
        item: { id: 'item_3', type: 'reasoning', text: privateText },
      },
      {
        type: 'item.completed',
        item: {
          id: 'item_4',
          type: 'agent_message',
          text: 'I will check the original ' + privateText,
        },
      },
      {
        type: 'item.started',
        item: {
          ...tool,
          id: 'item_5',
          arguments: { projectRoot: workspace, view: 'original' },
        },
      },
      {
        type: 'item.completed',
        item: {
          id: 'item_6',
          type: 'agent_message',
          text: JSON.stringify(semanticFacts(compact)),
        },
      },
      finish,
    ),
    true,
    workspace,
  );
  expect(result.forensics?.rows[2]?.data).toMatchObject({
    callId: 'item_2',
    arguments: { projectRoot: 'workspace', view: 'default' },
  });
  expect(result.forensics?.rows[3]?.data).toMatchObject({
    response: { digest: sha256(response), body: { stdout: compact } },
  });
  expect(result.forensics?.rows[4]?.data).toMatchObject({
    excerpt: 'i will check the original … …',
  });
  expect(result.forensics?.rows[5]?.data).toMatchObject({
    arguments: { view: 'original' },
  });
  expect(result.progress?.interpretation).toEqual(semanticFacts(compact));
  expect(result.progress?.interpretationFollowsResponse).toBe(false);
  expect(JSON.stringify(result.forensics)).not.toMatch(
    /secret@example|sk-synthetic|workspace-private|reasoning/,
  );
  const scope = {
    attemptId: 'plan-trial',
    planDigest: 'plan',
    workspaceDigest: 'work',
  };
  const chain = forensicChain(scope, result.forensics!.rows);
  expect(verifyForensicChain(chain, scope)).toBe(true);
  expect(verifyForensicChain(chain, { ...scope, attemptId: 'other' })).toBe(
    false,
  );
  chain.entries.reverse();
  expect(verifyForensicChain(chain, scope)).toBe(false);
});

it('merges only explicitly linked errors and keeps unlinked retries distinct', async () => {
  const failure = {
    type: 'item.completed',
    item: {
      id: 'item_3',
      type: 'command_execution',
      status: 'failed',
      exit_code: 1,
    },
  };
  const retry = {
    type: 'error',
    error: { code: 'ECONNRESET', message: 'connection reset' },
  };
  const observed = await observeExperiment(
    events(
      ...start,
      failure,
      failure,
      { type: 'error', error: { item_id: 'item_3', incident_id: 'example' } },
      { type: 'error', error: { incident_id: 'example' } },
      retry,
      retry,
      finish,
    ),
    true,
    workspace,
  );
  expect(observed.tools?.errors).toBe(3);
  expect(observed.forensics?.incidents).toMatchObject([
    {
      observations: [4, 6, 7, 8],
      kinds: ['tool', 'execution'],
      severity: 'recoverable',
    },
    { observations: [9], kinds: ['transport'] },
    { observations: [10], kinds: ['transport'] },
  ]);
});

it('retains evidence before transport failure and distinguishes invalid events and fatal turns', async () => {
  async function* broken() {
    yield* events(...start);
    yield '{"type":';
    throw new Error('private output');
  }
  const transport = await observeExperiment(broken(), true, workspace);
  expect(transport.tools).toBeNull();
  expect(transport.forensics?.incidents).toMatchObject([
    { kinds: ['protocol'] },
    { kinds: ['transport'], severity: 'fatal' },
  ]);
  const fatal = await observeExperiment(
    events(...start, { type: 'turn.failed' }),
    true,
    workspace,
  );
  expect(fatal.forensics?.incidents).toMatchObject([
    { kinds: ['execution'], severity: 'fatal' },
  ]);
});

it('keeps the base observation when forensic projection rejects a field', async () => {
  const observed = await observeExperiment(
    events(...start, { type: 'error', incident_id: 99 }, finish),
    true,
    workspace,
  );
  expect(observed.capture?.outcome).toBe('completed');
  expect(observed.diagnostics.outputInvalid).toBe(false);
  expect(observed.forensics?.dropped).toBe(1);
  expect(observed.forensics?.rows[2]?.event).toBe('protocol.unprojected-event');
});

it('redacts a response outside the approved grammar and bounds oversized journals', async () => {
  const rawBody = 'PRIVATE BODY';
  const observed = await observeExperiment(
    events(
      ...start,
      {
        type: 'item.completed',
        item: {
          ...tool,
          status: 'completed',
          result: { content: [{ type: 'text', text: rawBody }] },
        },
      },
      ...Array.from({ length: 550 }, () => ({
        type: 'item.started',
        item: tool,
      })),
      finish,
    ),
    true,
    workspace,
  );
  expect(observed.forensics?.rows[2]?.data).toMatchObject({
    response: { digest: sha256(rawBody), body: null },
  });
  expect(observed.forensics?.dropped).toBeGreaterThan(0);
  expect(observed.forensics?.rows.length).toBeLessThanOrEqual(512);
  expect(JSON.stringify(observed.forensics)).not.toContain(rawBody);
});

it('captures public item updates without using them as completed answers or storing raw output', async () => {
  const observed = await observeExperiment(
    events(
      ...start,
      {
        type: 'item.updated',
        item: {
          id: 'item_5',
          type: 'agent_message',
          text: 'I will check the original /Users/PRIVATE_NAME',
        },
      },
      {
        type: 'item.updated',
        item: {
          id: 'item_6',
          type: 'command_execution',
          aggregated_output: 'PRIVATE SHELL PAYLOAD',
        },
      },
      {
        type: 'item.updated',
        item: { id: 'item_7', type: 'reasoning', text: 'PRIVATE REASONING' },
      },
      {
        type: 'item.updated',
        item: {
          id: 'item_8',
          type: 'todo_list',
          items: [{ completed: false, text: 'check original PRIVATE_ITEM' }],
        },
      },
      { type: 'item.updated', item: { type: 'plan', text: 'PRIVATE PLAN' } },
      {
        type: 'item.completed',
        item: {
          type: 'agent_message',
          phase: 'commentary',
          text: 'verify counts',
        },
      },
      { type: 'item.updated', item: { type: 'private-unrecognized-item' } },
      { type: 'private-unrecognized-event' },
      finish,
    ),
    true,
    workspace,
  );
  expect(observed.progress?.interpretationObserved).toBe(false);
  expect(observed.tools?.commands).toBe(0);
  expect(observed.forensics?.dropped).toBe(0);
  expect(observed.forensics?.rows[2]).toMatchObject({
    event: 'agent.public-message-update',
    data: { excerpt: 'i will check the original …' },
  });
  expect(observed.forensics?.rows[3]).toMatchObject({
    event: 'item.updated',
    data: { kind: 'command_execution' },
  });
  expect(observed.forensics?.rows[4]).toMatchObject({
    event: 'item.updated',
    data: {
      kind: 'todo_list',
      items: [{ completed: false, excerpt: 'check original …' }],
    },
  });
  expect(observed.forensics?.coverage).toMatchObject({
    excludedReasoningItems: 1,
    excludedKnownItems: 1,
    unsupportedEventTypes: 1,
    unsupportedItemTypes: 1,
    protocolFailures: 0,
    transportFailures: 0,
  });
  expect(JSON.stringify(observed.forensics)).not.toMatch(
    /PRIVATE|private-unrecognized/,
  );
});

it('distinguishes incomplete, unavailable and complete projections', () => {
  const complete = {
    collected: true,
    dropped: 0,
    discardedInput: 0,
    protocolFailures: 0,
    transportFailures: 0,
    terminalObserved: true,
    stderrTruncated: false,
  };
  expect(forensicCoverage(complete)).toBe('projection-complete');
  expect(forensicCoverage({ ...complete, collected: false })).toBe(
    'unavailable',
  );
  for (const fault of [
    { dropped: 1 },
    { discardedInput: 1 },
    { protocolFailures: 1 },
    { transportFailures: 1 },
    { terminalObserved: false },
    { stderrTruncated: true },
  ]) {
    expect(forensicCoverage({ ...complete, ...fault })).toBe('incomplete');
  }
});

it('counts discarded lines separately from malformed JSON and stream failures', async () => {
  const result = await observeExperiment(
    [...events(...start), null, null, '{"item":', ...events(finish)],
    true,
    workspace,
  );
  expect(result.forensics?.coverage).toMatchObject({
    discardedInput: 2,
    protocolFailures: 2,
    transportFailures: 0,
  });
  expect(result.diagnostics.outputInvalid).toBe(true);
});

it('rejects a truncated, modified, oversized or misbound forensic artifact', () => {
  const scope = {
    attemptId: 'attempt',
    planDigest: 'plan',
    workspaceDigest: 'workspace',
  };
  const audit = sha256('audit');
  const trace = forensicChain(scope, [
    { event: 'runner.started' },
    { event: 'runner.closed', auditDigest: audit },
  ]);
  const body = Buffer.from(JSON.stringify(trace));
  const valid = (candidate: Buffer) =>
    verifyForensicArtifact(candidate, scope, sha256(body), audit);
  expect(valid(body)).toBe(true);
  expect(valid(body.subarray(0, -1))).toBe(false);
  expect(valid(Buffer.alloc(forensicArtifactLimit + 1))).toBe(false);
  expect(
    verifyForensicArtifact(
      body,
      { ...scope, workspaceDigest: 'foreign' },
      sha256(body),
      audit,
    ),
  ).toBe(false);
  expect(
    verifyForensicArtifact(
      body,
      { ...scope, planDigest: 'foreign' },
      sha256(body),
      audit,
    ),
  ).toBe(false);
  expect(
    verifyForensicArtifact(body, scope, sha256(body), sha256('other audit')),
  ).toBe(false);
  trace.entries.shift();
  const tampered = Buffer.from(JSON.stringify(trace));
  expect(verifyForensicArtifact(tampered, scope, sha256(tampered), audit)).toBe(
    false,
  );
});

it('rejects progress payloads exceeding byte, row or occurrence limits', () => {
  expect(semanticFacts('[progress] compile\n'.repeat(4097))).toBeUndefined();
  expect(semanticFacts('[progress] compile | total=65537')).toBeUndefined();
  expect(
    semanticFacts('[progress] compile | total=65536\n[progress] finalize'),
  ).toBeUndefined();
  expect(semanticFacts('[progress] compile | total=65536')?.total).toBe(65536);
  expect(semanticFacts(' '.repeat(65537))).toBeUndefined();
});

it('reconciles the managed Vitest payload and final counts with independent receipts', async () => {
  const { reconcileBenchmark } =
    await import('../../src/context/benchmark-delivery.js');
  const common = {
    connectionId: 'cbd1ab22-09a4-4c2f-a364-005db0b19b94',
    projectDigest: sha256(workspace),
    source: 'vitest-dot-v5',
    mode: 'compact',
  };
  const scope = {
    workspaceDigest: common.projectDigest,
    mode: 'compact' as const,
    initialDigest: sha256('broken'),
    finalDigest: sha256('fixed'),
  };
  const test = (id: number) => ({
    ...common,
    sequence: id,
    operation: 'test',
    runId: `cbd1ab22-09a4-4c2f-a364-005db0b19b9${id}`,
    candidateDigest: id === 1 ? scope.initialDigest : scope.finalDigest,
    exitCode: id === 1 ? 1 : 0,
    strategy: id === 1 ? 'identity' : 'vitest-dot-v5',
    outputContentDigest: sha256(`response-${id}`),
    originalContentBytes: 100,
    outputContentBytes: id === 1 ? 100 : 50,
    durationMs: id,
  });
  const audit = [{ ...common, event: 'catalog-served' }, test(1), test(2)];
  const call = (id: number) => ({
    id: `item_${id}`,
    type: 'mcp_tool_call',
    server: 'agentcore',
    tool: 'agentcore_benchmark',
    arguments: { operation: 'test' },
  });
  const complete = (id: number) => ({
    type: 'item.completed',
    item: {
      ...call(id),
      status: 'completed',
      result: {
        content: [{ type: 'text', text: `response-${id}` }],
      },
    },
  });
  const projected = await observeExperiment(
    events(
      ...start,
      { type: 'item.started', item: call(1) },
      complete(1),
      { type: 'item.started', item: call(2) },
      complete(2),
      {
        type: 'item.completed',
        item: {
          id: 'item_3',
          type: 'agent_message',
          text: '{"baselineFailed":1,"finalPassed":17}',
        },
      },
      finish,
    ),
    true,
    workspace,
  );
  const trace = projected.forensics?.rows ?? [];
  const facts = { baselineFailed: 1, finalPassed: 17 };
  expect(reconcileBenchmark(audit, trace, scope, facts)).toMatchObject({
    delivered: true,
    discovered: true,
    compactDelivered: true,
    taskSequence: true,
    interpretation: true,
    deliveredBytes: 150,
    originalBytes: 200,
    recoveryCalls: 0,
  });
  expect(
    reconcileBenchmark(
      [
        audit[0],
        audit[1],
        { ...audit[2], outputContentDigest: sha256('tampered') },
      ],
      trace,
      scope,
      facts,
    ),
  ).toMatchObject({ delivered: false, compactDelivered: false });
  expect(
    reconcileBenchmark(
      audit,
      trace,
      { ...scope, finalDigest: sha256('other') },
      facts,
    ).taskSequence,
  ).toBe(false);
  expect(
    reconcileBenchmark(audit, trace, scope, { ...facts, finalPassed: 18 })
      .interpretation,
  ).toBe(false);
  expect(JSON.stringify(trace)).not.toContain('response-2');
});
