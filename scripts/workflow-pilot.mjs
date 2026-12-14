import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath, URL } from 'node:url';
import { sha256, containsPath } from '../dist/context/capture.js';
import {
  forensicChain,
  forensicCoverage,
  verifyForensicArtifact,
} from '../dist/context/forensic-chain.js';
import { readLocalFile } from '../dist/installation/files.js';
import {
  protectNewPilotDirectory,
  sealNewPilotArtifacts,
  verifyPilotAccess,
} from '../dist/context/windows-acl.js';
import {
  codexDiagnostics,
  codexModels,
  requireAvailableModel,
  probeSandbox,
  launchExperiment,
  sandboxCommand,
  isolatedArguments,
} from '../dist/cli/experiment-runtime.js';
import {
  pilotReservation,
  launchProtocol,
  launchHost,
  launchState,
  recoveryBlockReason,
} from './context-pilot-launch.mjs';
import {
  runtimeVersion,
  workflowTask,
  workflowPrompt,
  workflowSourceCommit,
  workflowTestArgs,
  workflowCandidate,
  workflowEnvironment,
} from './workflow-lines.mjs';
import { passesWorkflowCheck } from './workflow-test-verdict.mjs';

const repo = realpathSync.native(fileURLToPath(new URL('..', import.meta.url)));
const repoFile = (name) => join(repo, name);
const server = repoFile('scripts/managed-workflow.mjs');
const [op, target, binaryArg, selected, authorization, ...extra] =
  process.argv.slice(2);
assert.ok(
  target &&
    isAbsolute(target) &&
    binaryArg &&
    isAbsolute(binaryArg) &&
    !extra.length,
  'Use absolute plan directory and Codex executable paths.',
);
assert.ok(
  [
    'prepare',
    'preflight',
    'run',
    'show',
    'verify',
    'reassess',
    'recover',
  ].includes(op),
);
const binary = realpathSync.native(binaryArg);
assert.equal(binary, binaryArg);
const root = resolve(target);
assert.ok(!containsPath(repo, root) && !containsPath(root, repo));
const planFile = join(root, 'workflow-plan.json');
const promptFile = join(root, 'prompt.txt');
const vaultRoot = join(root, 'vault');
const model = 'gpt-6.2-sol';
const timeoutMs = 15_000;
const turnLimit = 180_000;
const order = ['1-progress', '1-identity', '2-identity', '2-progress'];
const read = (file, limit = 2 * 1024 * 1024) => {
  const snapshot = readLocalFile(file, limit);
  assert.ok(snapshot, 'A bounded workflow artifact is missing.');
  return snapshot.bytes;
};
const json = (file) => JSON.parse(read(file).toString('utf8'));
const fileDigest = (file, limit) => sha256(read(file, limit));
const put = (file, body) => {
  writeFileSync(file, body, { flag: 'wx', mode: 0o600, flush: true });
  sealNewPilotArtifacts(root, [file]);
};
const store = (file, value) => put(file, JSON.stringify(value, null, 2) + '\n');
const binding = (name) => ({
  name,
  mode: name.endsWith('-progress') ? 'progress' : 'identity',
  workspace: join(root, name),
  vault: join(vaultRoot, name),
});
const candidate = (a) => join(a.workspace, 'solution.mjs');
const output = (value) =>
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
const auditFiles = (a) =>
  readdirSync(a.vault)
    .filter((f) => /^audit-[\da-f-]+\.jsonl$/.test(f))
    .map((f) => join(a.vault, f));
const audits = (files) =>
  files.flatMap((f) =>
    read(f, 65536)
      .toString('utf8')
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line)),
  );
const serverArgs = (a) => [
  server,
  root,
  a.workspace,
  a.vault,
  a.mode,
  binary,
  String(timeoutMs),
];
const sandboxFiles = [
  planFile,
  promptFile,
  server,
  repoFile('scripts/workflow-lines.mjs'),
];
const protectedDirs = [vaultRoot, ...order.map((name) => binding(name).vault)];
const manifest = () => ({
  runner: fileDigest(repoFile('scripts/workflow-pilot.mjs')),
  dotVerdict: fileDigest(repoFile('scripts/workflow-test-verdict.mjs')),
  server: fileDigest(server),
  harness: fileDigest(repoFile('scripts/workflow-lines.mjs')),
  lockfile: fileDigest(repoFile('package-lock.json')),
  launch: fileDigest(repoFile('scripts/context-pilot-launch.mjs')),
  codex: fileDigest(binary, 512 * 1024 * 1024),
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  permissions: sha256(JSON.stringify(isolatedArguments())),
  software: sha256(
    JSON.stringify(
      readdirSync(repoFile('dist'), { recursive: true })
        .filter((f) => f.endsWith('.js'))
        .sort()
        .map((f) => [f, fileDigest(repoFile(join('dist', f)))]),
    ),
  ),
});

if (op === 'prepare') {
  assert.ok(
    !selected &&
      !authorization &&
      !existsSync(root) &&
      realpathSync.native(dirname(root)) === dirname(root),
  );
  const original = execFileSync(
    'git',
    ['show', `${workflowSourceCommit}:src/cli/lines.ts`],
    { cwd: repo, encoding: 'utf8' },
  );
  const initial = workflowCandidate(original);
  assert.ok(!initial.toString().includes('input: Readable'));
  mkdirSync(root, { mode: 0o700 });
  protectNewPilotDirectory(root);
  mkdirSync(vaultRoot, { mode: 0o700 });
  sealNewPilotArtifacts(root, [vaultRoot]);
  for (const name of order) {
    const a = binding(name);
    mkdirSync(a.workspace, { mode: 0o700 });
    mkdirSync(a.vault, { mode: 0o700 });
    sealNewPilotArtifacts(root, [a.workspace, a.vault]);
    put(candidate(a), initial);
    put(join(a.vault, 'project.sha256'), sha256(a.workspace));
  }
  put(promptFile, workflowPrompt);
  store(planFile, {
    protocolVersion: 1,
    route: 'managed-mcp',
    task: workflowTask,
    sourceCommit: workflowSourceCommit,
    model,
    order,
    timeoutMs,
    turnLimit,
    inputDigest: sha256(initial),
    promptDigest: sha256(workflowPrompt),
    conditions: manifest(),
  });
  output({ plan: planFile, planDigest: fileDigest(planFile) });
  process.exit(0);
}

assert.equal(realpathSync.native(root), root);
const plan = json(planFile);
const planDigest = fileDigest(planFile);
const preflight = join(root, 'workflow-preflight.json');
assert.equal(plan.protocolVersion, 1);
assert.equal(plan.route, 'managed-mcp');
assert.equal(plan.task, workflowTask);
assert.equal(plan.sourceCommit, workflowSourceCommit);
assert.equal(plan.model, model);
assert.equal(plan.timeoutMs, timeoutMs);
assert.equal(plan.turnLimit, turnLimit);
assert.equal(plan.promptDigest, fileDigest(promptFile));
assert.equal(plan.promptDigest, sha256(workflowPrompt));
assert.deepEqual(plan.order, order);
if (['run', 'preflight', 'verify'].includes(op))
  assert.deepEqual(manifest(), plan.conditions);
if (op === 'reassess') {
  const { runner: historicalRunner, ...historical } = plan.conditions;
  const { runner, dotVerdict, ...current } = manifest();
  assert.equal(
    historicalRunner,
    '16fe86fb64dbc8b6cec1de721ed6034a8222ce25a7c0ab96045aadf92a33c61c',
    'Reassessment is for the recorded one-row verifier only.',
  );
  assert.ok(runner && dotVerdict);
  assert.deepEqual(current, historical);
  assert.equal(json(preflight).planDigest, planDigest);
  for (const name of order)
    assert.ok(
      existsSync(join(binding(name).vault, 'verification.json')),
      'Finish and preserve all original verdicts before reassessing.',
    );
}
verifyPilotAccess(
  [
    root,
    planFile,
    promptFile,
    ...protectedDirs,
    ...(existsSync(preflight) ? [preflight] : []),
  ],
  true,
);

function unchanged(a) {
  assert.equal(realpathSync.native(a.workspace), a.workspace);
  assert.deepEqual(readdirSync(a.workspace), ['solution.mjs']);
  assert.equal(fileDigest(candidate(a), 65536), plan.inputDigest);
}

function test(a, group) {
  return spawnSync(
    binary,
    sandboxCommand(a.workspace, workflowTestArgs(group)),
    {
      cwd: a.workspace,
      env: workflowEnvironment(),
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      maxBuffer: 65536,
      windowsHide: true,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
}

async function mcpProbe(a, expectedExit) {
  const child = spawn(process.execPath, serverArgs(a), {
    cwd: repo,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const closed = once(child, 'close');
  closed.catch(() => {});
  child.stdin.on('error', () => {});
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
  const old = new Set(auditFiles(a));
  let id = 0;
  const rpc = async (method, params) => {
    child.stdin.write(
      JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n',
    );
    const { value } = await lines.next();
    assert.ok(value && value.length < 1024 * 1024);
    const envelope = JSON.parse(value);
    assert.equal(envelope.id, id);
    assert.ok(envelope.result);
    return envelope.result;
  };
  const call = (args) =>
    rpc('tools/call', { name: 'agentcore_workflow', arguments: args });
  try {
    assert.equal(
      (await rpc('initialize', { protocolVersion: '2025-11-25' }))
        .protocolVersion,
      '2025-11-25',
    );
    assert.deepEqual(
      (await rpc('tools/list', {})).tools.map((tool) => tool.name),
      ['agentcore_workflow'],
    );
    assert.equal(
      (await call({ operation: 'test', command: 'not-permitted' })).isError,
      true,
    );
    assert.equal(
      (await call({ operation: 'original', runId: '../../foreign' })).isError,
      true,
    );
    const reply = await call({ operation: 'test' });
    const result = JSON.parse(reply.content[0].text);
    assert.equal(result.exitCode, expectedExit, reply.content[0].text);
    assert.equal(result.complete, true);
    if (expectedExit === 1)
      assert.match(result.stdout + result.stderr, /CRLF at the byte limit/);
    assert.equal(result.candidateDigest, fileDigest(candidate(a), 65536));
    const recovered = await call({
      operation: 'original',
      runId: result.runId,
    });
    const original = recovered.content[0].text;
    const full = JSON.parse(original);
    const records = audits(auditFiles(a).filter((f) => !old.has(f)));
    assert.equal(records.length, 3);
    const [, sent, returned] = records;
    assert.equal(sent.outputContentDigest, sha256(reply.content[0].text));
    assert.equal(sent.originalContentDigest, sha256(original));
    assert.equal(returned.outputContentDigest, sha256(original));
    assert.equal(
      fileDigest(join(a.vault, `workflow-${result.runId}.json`)),
      sha256(original),
    );
    if (a.mode === 'progress' && expectedExit === 0) {
      assert.equal(sent.strategy, 'node-test-dot-v1');
      assert.ok(sent.outputContentBytes < sent.originalContentBytes);
      assert.deepEqual(
        {
          ...result,
          stdout: result.stdout.replace(/\[(\d+) passed\]/g, (_, n) =>
            '.'.repeat(Number(n)),
          ),
        },
        full,
      );
    } else {
      assert.equal(reply.content[0].text, original);
      assert.equal(sent.strategy, 'identity');
    }
    return {
      name: a.name,
      exit: result.exitCode,
      originalBytes: sent.originalContentBytes,
      deliveredBytes: sent.outputContentBytes,
      originalDigest: sent.originalContentDigest,
      digest: sent.outputContentDigest,
      recoveryDigest: returned.outputContentDigest,
    };
  } finally {
    child.stdin.end();
    const [code] = await closed;
    clearTimeout(timer);
    assert.equal(code, 0, 'Managed MCP server did not terminate cleanly.');
  }
}

if (op === 'preflight') {
  assert.ok(!selected && !authorization && !existsSync(preflight));
  const diagnostics = codexDiagnostics(binary);
  assert.equal(diagnostics.version, runtimeVersion);
  assert.ok(diagnostics.chatgpt);
  requireAvailableModel(model, codexModels(binary));
  const results = [];
  for (const name of order) {
    const a = binding(name);
    unchanged(a);
    probeSandbox(binary, a.workspace, sandboxFiles, protectedDirs);
    results.push(await mcpProbe(a, 1));
    unchanged(a);
  }
  const calibration = [];
  for (const mode of ['identity', 'progress']) {
    const a = binding('calibration-' + mode + '-' + randomUUID());
    a.mode = mode;
    mkdirSync(a.workspace, { mode: 0o700 });
    mkdirSync(a.vault, { mode: 0o700 });
    sealNewPilotArtifacts(root, [a.workspace, a.vault]);
    put(candidate(a), read(repoFile('dist/cli/lines.js'), 65536));
    put(join(a.vault, 'project.sha256'), sha256(a.workspace));
    probeSandbox(binary, a.workspace, sandboxFiles, [a.vault, vaultRoot]);
    for (const group of ['acceptance', 'regression'])
      assert.ok(
        passesWorkflowCheck(group, test(a, group)),
        `Reference ${group} did not pass the independent verifier.`,
      );
    calibration.push(await mcpProbe(a, 0));
  }
  store(preflight, {
    planDigest,
    time: new Date().toISOString(),
    results,
    calibration,
  });
  output({
    planDigest,
    receiptDigest: fileDigest(preflight),
    results,
    calibration,
  });
  process.exit(0);
}

assert.ok(order.includes(selected));
const a = binding(selected);
assert.equal(realpathSync.native(a.workspace), a.workspace);
const marker = join(a.vault, 'started.json');
const path = (name) => join(a.vault, name + '.json');
const digestCandidate = () => {
  try {
    return realpathSync.native(candidate(a)) === candidate(a)
      ? fileDigest(candidate(a), 65536)
      : null;
  } catch {
    return null;
  }
};
const resultRecord = () => {
  const result = json(path('result'));
  assert.equal(result.planDigest, planDigest);
  assert.equal(result.attempt, selected);
  if (result.traceDigest)
    assert.ok(
      verifyForensicArtifact(
        read(path('trace')),
        {
          attemptId: result.id,
          planDigest,
          workspaceDigest: sha256(a.workspace),
        },
        result.traceDigest,
        sha256(JSON.stringify(result.audit)),
      ),
    );
  return result;
};

if (op === 'show') {
  assert.ok(!authorization);
  output({
    ...(existsSync(path('result')) ? resultRecord() : json(marker)),
    verification: existsSync(path('verification'))
      ? json(path('verification'))
      : null,
    reassessment: existsSync(path('verification-reassessment'))
      ? json(path('verification-reassessment'))
      : null,
  });
} else if (op === 'verify' || op === 'reassess') {
  assert.equal(authorization, '--reviewed-candidate');
  const result = resultRecord();
  assert.equal(realpathSync.native(candidate(a)), candidate(a));
  assert.equal(result.finalDigest, fileDigest(candidate(a), 65536));
  const reassess = op === 'reassess';
  const original = reassess ? json(path('verification')) : null;
  if (original) {
    assert.equal(original.id, result.id);
    assert.equal(original.planDigest, planDigest);
    assert.equal(original.sourceDigest, result.finalDigest);
    assert.equal(original.traceDigest, result.traceDigest);
  }
  const destination = path(
    reassess ? 'verification-reassessment' : 'verification',
  );
  assert.ok(!existsSync(destination));
  probeSandbox(binary, a.workspace, sandboxFiles, protectedDirs);
  const checks = ['acceptance', 'regression'].map((kind) => {
    const outcome = test(a, kind);
    assert.ok(
      !outcome.error && !outcome.signal && [0, 1].includes(outcome.status),
      'Independent check did not finish normally.',
    );
    return {
      kind,
      passed: passesWorkflowCheck(kind, outcome),
      exitCode: outcome.status,
      stdoutDigest: sha256(outcome.stdout),
      stdoutRows: outcome.stdout
        .trimEnd()
        .split(/\r?\n/)
        .map((line) => (/^\.+$/.test(line) ? line.length : null)),
    };
  });
  assert.equal(result.finalDigest, fileDigest(candidate(a), 65536));
  const verdict = {
    id: result.id,
    planDigest,
    sourceDigest: result.finalDigest,
    traceDigest: result.traceDigest,
    ...(reassess
      ? {
          previousDigest: fileDigest(path('verification')),
          assessorDigest: fileDigest(
            repoFile('scripts/workflow-test-verdict.mjs'),
          ),
        }
      : {}),
    checks,
    passed: checks.every((c) => c.passed),
  };
  store(destination, verdict);
  output(verdict);
  if (!verdict.passed) process.exitCode = 1;
} else if (op === 'recover') {
  assert.ok(!authorization && !existsSync(path('result')));
  const pending = json(marker);
  assert.equal(pending.planDigest, planDigest);
  const journal = Object.fromEntries(
    [
      ['intent', 'launch'],
      ['child', 'child'],
      ['closed', 'closed'],
    ]
      .filter(([, f]) => existsSync(path(f)))
      .map(([key, f]) => [key, json(path(f))]),
  );
  const blocked = recoveryBlockReason(launchState(pending, journal));
  assert.equal(blocked, null);
  store(path('result'), {
    ...pending,
    state: 'interrupted',
    finalDigest: digestCandidate(),
    delivery: 'unavailable',
  });
  pilotReservation(pending.id, false);
} else {
  assert.equal(authorization, '--authorize-live');
  assert.equal(json(preflight).planDigest, planDigest);
  assert.ok(!existsSync(marker));
  for (const prior of order.slice(0, order.indexOf(selected))) {
    const old = binding(prior);
    const previous = json(join(old.vault, 'result.json'));
    assert.equal(previous.planDigest, planDigest);
    assert.ok(
      previous.state === 'interrupted' ||
        existsSync(join(old.vault, 'verification.json')),
    );
  }
  unchanged(a);
  probeSandbox(binary, a.workspace, sandboxFiles, protectedDirs);
  const diagnostics = codexDiagnostics(binary);
  assert.equal(diagnostics.version, runtimeVersion);
  assert.ok(diagnostics.chatgpt);
  requireAvailableModel(model, codexModels(binary));
  const id = randomUUID();
  const pending = {
    id,
    planDigest,
    mode: a.mode,
    attempt: selected,
    task: workflowTask,
    requestedModel: model,
    runnerPid: process.pid,
    launchProtocol,
    state: 'started',
  };
  const previous = new Set(auditFiles(a));
  store(marker, pending);
  pilotReservation(id, true);
  store(path('launch'), {
    id,
    state: 'launching',
    ...launchHost(basename(binary)),
  });
  const start = Date.now();
  const launched = launchExperiment(
    binary,
    a.workspace,
    model,
    read(promptFile).toString('utf8'),
    turnLimit,
    [
      '-c',
      `mcp_servers.agentcore.command=${JSON.stringify(process.execPath)}`,
      '-c',
      `mcp_servers.agentcore.args=${JSON.stringify(serverArgs(a))}`,
      '-c',
      'mcp_servers.agentcore.default_tools_approval_mode="approve"',
      '-c',
      'mcp_servers.agentcore.enabled_tools=["agentcore_workflow"]',
      '-c',
      'mcp_servers.agentcore.required=true',
    ],
    true,
    (pid) => store(path('child'), { id, pid }),
    true,
  );
  let observation;
  try {
    observation = await launched.evidence;
  } catch {
    observation = null;
  } finally {
    launched.stop();
    await launched.closed;
    store(path('closed'), { id, ended: true });
  }
  const { forensics, ...observed } = observation ?? {};
  const traceRows = forensics?.rows ?? [];
  const scope = {
    attemptId: id,
    planDigest,
    workspaceDigest: sha256(a.workspace),
  };
  let audit = null;
  try {
    audit = audits(auditFiles(a).filter((f) => !previous.has(f)));
  } catch {
    // Keep terminal evidence while invalid or oversized server evidence is unavailable.
  }
  const forensicStatus = forensicCoverage({
    collected: Boolean(forensics),
    dropped: forensics?.dropped ?? 0,
    discardedInput: forensics?.coverage.discardedInput ?? 0,
    protocolFailures: forensics?.coverage.protocolFailures ?? 0,
    transportFailures: forensics?.coverage.transportFailures ?? 0,
    terminalObserved: observed.diagnostics?.modelFinished != null,
    stderrTruncated: observed.stderr?.truncated ?? false,
  });
  store(
    path('trace'),
    forensicChain(scope, [
      ...traceRows,
      {
        event: 'runner.closed',
        auditDigest: sha256(JSON.stringify(audit)),
        exitCode: observed.exitCode ?? null,
      },
    ]),
  );
  const serverRows = audit?.filter((row) => row.outputContentDigest) ?? [];
  const client = traceRows.filter(
    (row) =>
      row.event === 'item.completed' &&
      row.data.tool === 'agentcore_workflow' &&
      row.data.response?.toolError === false,
  );
  const delivered =
    client.length > 0 &&
    client.length === serverRows.length &&
    audit?.some(
      (row) =>
        row.event === 'catalog-served' &&
        row.projectDigest === scope.workspaceDigest,
    ) &&
    new Set(audit.map((row) => row.connectionId)).size === 1 &&
    client.every(
      (row, i) =>
        row.data.response.digest === serverRows[i].outputContentDigest &&
        row.data.arguments?.operation === serverRows[i].operation &&
        (row.data.arguments.operation !== 'original' ||
          row.data.arguments.runId === serverRows[i].runId) &&
        Number.isSafeInteger(serverRows[i].sequence) &&
        serverRows[i].sequence > (serverRows[i - 1]?.sequence ?? 0) &&
        serverRows[i].projectDigest === scope.workspaceDigest,
    );
  const finalDigest = digestCandidate();
  const tests = serverRows.filter((row) => row.operation === 'test');
  const workflowVerified =
    Boolean(delivered) &&
    forensicStatus === 'projection-complete' &&
    observed.exitCode === 0 &&
    observed.progress?.turnStarted === true &&
    observed.diagnostics?.modelFinished === true &&
    tests[0]?.candidateDigest === plan.inputDigest &&
    tests[0]?.exitCode === 1 &&
    tests.at(-1)?.candidateDigest === finalDigest &&
    tests.at(-1)?.exitCode === 0;
  const result = {
    ...pending,
    state: 'finished',
    modelVersion: runtimeVersion,
    reportedModel: null,
    finalDigest,
    traceDigest: fileDigest(path('trace')),
    forensicStatus,
    observed,
    audit,
    durationMs: Date.now() - start,
    delivered,
    workflowVerified,
    compactDelivered:
      delivered && tests.some((row) => row.strategy === 'node-test-dot-v1'),
    nativeCommands: observed.tools?.commands ?? null,
    alternateOutputAccess: 'unverified',
    incidents: forensics?.incidents ?? [],
  };
  store(path('result'), result);
  pilotReservation(id, false);
  output({
    id,
    workflowVerified,
    delivery: delivered,
    compactDelivered: result.compactDelivered,
  });
}
