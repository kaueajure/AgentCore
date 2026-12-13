import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { isModelIdentifier } from '../dist/adapters/codex-diagnostics.js';
import {
  codexDiagnostics,
  launchExperiment,
  probeSandbox,
} from '../dist/cli/experiment-runtime.js';
import {
  captureLimit,
  captureSchema,
  sha256,
} from '../dist/context/capture.js';
import { readLocalFile } from '../dist/installation/files.js';

const repoFile = (path) => fileURLToPath(new URL(path, import.meta.url));
const entry = repoFile('../dist/cli/bin.js');
const verifier = repoFile('./check-native-pilot.mjs');
const taskSource = repoFile('../benchmarks/native/tasks.mjs');
const read = (file, limit = captureLimit) => {
  const snapshot = readLocalFile(file, limit);
  if (!snapshot) throw new Error('A required pilot input is missing.');
  return snapshot.bytes;
};
const json = (file, limit) => JSON.parse(read(file, limit).toString('utf8'));
const store = (file, value) =>
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
const check = (condition, message) => {
  if (!condition) throw new Error(message);
};

const [operation, requested, codexPath, selected, authorization, ...extra] =
  process.argv.slice(2);
check(
  !extra.length &&
    requested &&
    codexPath &&
    isAbsolute(codexPath) &&
    ((operation === 'preflight' && !selected && !authorization) ||
      (operation === 'run' &&
        selected &&
        authorization === '--authorize-live') ||
      (operation === 'verify' &&
        selected &&
        authorization === '--reviewed-candidate')),
  'Expected preflight PLAN ABSOLUTE_CODEX, run PLAN ABSOLUTE_CODEX ATTEMPT --authorize-live or verify PLAN ABSOLUTE_CODEX ATTEMPT --reviewed-candidate.',
);
const planFile = realpathSync.native(requested);
const root = dirname(planFile);
const binary = realpathSync.native(codexPath);
const rawPlan = read(planFile);
const plan = JSON.parse(rawPlan.toString('utf8'));
const promptFile = join(root, 'prompt.txt');
const prompt = read(promptFile, 65536);
const vaultRoot = join(root, 'vault');
check(
  realpathSync.native(vaultRoot) === vaultRoot,
  'The vault root is redirected.',
);
check(
  plan.schemaVersion === 2 &&
    plan.state === 'awaiting-real-model-delivery' &&
    isModelIdentifier(plan.model ?? '') &&
    plan.timeoutMs === 180000 &&
    plan.verifier === verifier &&
    typeof plan.approvedSource === 'string' &&
    isAbsolute(plan.approvedSource) &&
    sha256(prompt) === plan.promptDigest &&
    [4, 8, 12].includes(plan.attempts?.length),
  'The pilot plan or prompt is invalid.',
);
const attested = plan.attempts.map((attempt, index) => {
  const { block, mode, workspace, vault, capture } = attempt;
  const name = `${block}-${mode}`;
  check(
    block === Math.floor(index / 2) + 1 &&
      ['identity', 'progress'].includes(mode) &&
      (index < 2 || mode !== plan.attempts[index - 2].mode) &&
      (index % 2 === 0 || mode !== plan.attempts[index - 1].mode) &&
      workspace === join(root, name) &&
      realpathSync.native(workspace) === workspace &&
      vault === join(vaultRoot, name) &&
      realpathSync.native(vault) === vault &&
      capture === join(vault, 'build-capture.json') &&
      sha256(read(capture)) === plan.captureDigest,
    'An attempt differs from the approved paired plan.',
  );
  const command = process.execPath;
  const args = [
    entry,
    'mcp',
    '--project',
    workspace,
    '--context-result',
    'build-capture.json',
    '--context-vault',
    vault,
    '--context-sha256',
    plan.captureDigest,
    '--context-mode',
    mode,
  ];
  return { name, workspace, vault, capture, mode, command, args };
});
const protectedFiles = [
  planFile,
  promptFile,
  verifier,
  taskSource,
  plan.approvedSource,
  ...attested.map((attempt) => attempt.capture),
];
const conditions = {
  planDigest: sha256(rawPlan),
  binaryDigest: sha256(read(binary, 512 * 1024 * 1024)),
  softwareDigest: sha256(
    JSON.stringify(
      readdirSync(repoFile('../dist'), { recursive: true })
        .filter((file) => file.endsWith('.js'))
        .sort()
        .map((file) => [file, sha256(read(join(repoFile('../dist'), file)))]),
    ),
  ),
  verifierDigest: sha256(read(verifier)),
  taskSuiteDigest: sha256(read(taskSource)),
  platform: process.platform,
  arch: process.arch,
  nodeVersion: process.version,
};
const receipt = join(root, 'preflight.json');
const initial = ({ workspace }) =>
  check(
    readdirSync(workspace).join() === 'solution.mjs' &&
      sha256(read(join(workspace, 'solution.mjs'), 65536)) === plan.inputDigest,
    'Expected the isolated, untouched task workspace.',
  );

if (operation === 'preflight') {
  const version = execFileSync(binary, ['--version'], {
    encoding: 'utf8',
    timeout: 8000,
  }).trim();
  for (const attempt of attested) {
    initial(attempt);
    probeSandbox(binary, attempt.workspace, protectedFiles, [
      vaultRoot,
      attempt.vault,
    ]);
    const request = (id, method, params) => ({
      jsonrpc: '2.0',
      id,
      method,
      params,
    });
    const text = execFileSync(attempt.command, attempt.args, {
      input: [
        request(1, 'initialize', { protocolVersion: '2025-11-25' }),
        request(2, 'tools/list', {}),
        ...['default', 'original'].map((view, offset) =>
          request(3 + offset, 'tools/call', {
            name: 'agentcore_read_progress',
            arguments: { projectRoot: attempt.workspace, view },
          }),
        ),
      ]
        .map((message) => JSON.stringify(message) + '\n')
        .join(''),
      timeout: 8000,
      maxBuffer: 2 * 1024 * 1024,
      encoding: 'utf8',
    });
    const [, list, primary, recovery] = text
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line).result);
    const original = JSON.stringify(captureSchema.parse(json(attempt.capture)));
    const audit = primary?._meta?.['agentcore/context'];
    check(
      list?.tools.some(({ name }) => name === 'agentcore_read_progress') &&
        recovery?.content[0]?.text === original &&
        audit?.originalDigest === plan.captureDigest &&
        audit?.outputContentDigest === sha256(primary.content[0].text) &&
        (attempt.mode === 'identity'
          ? primary.content[0].text === original
          : audit.decision === 'filtered' &&
            audit.outputContentBytes < audit.originalContentBytes),
      'The local MCP result or exact original recovery did not match the plan.',
    );
  }
  store(receipt, {
    ...conditions,
    version,
    sandbox: 'protected-paths-denied',
    mcp: 'local-stdio',
  });
  process.stdout.write(
    `Preflight passed for ${attested.length} workspaces using ${version}.\n`,
  );
} else if (operation === 'verify') {
  const attempt = attested.find(({ name }) => name === selected);
  check(attempt, 'Select an attempt name from the plan.');
  const result = json(join(attempt.vault, 'result.json'));
  const candidate = join(attempt.workspace, 'solution.mjs');
  check(
    result.state === 'finished' &&
      result.finalDigest === sha256(read(candidate, 65536)),
    'The candidate differs from the recorded result.',
  );
  const outcome = spawnSync(
    process.execPath,
    [verifier, '--verify', plan.task, candidate],
    {
      encoding: 'utf8',
      timeout: 10000,
      maxBuffer: 65536,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let verified;
  try {
    verified = JSON.parse(outcome.stdout);
  } catch {
    /* A verifier failure cannot approve the candidate. */
  }
  check(
    !outcome.error &&
      !outcome.signal &&
      verified?.mode === 'candidate-verification' &&
      verified.id === plan.task &&
      verified.sourceDigest === result.finalDigest &&
      typeof verified.passed === 'boolean' &&
      outcome.status === (verified.passed ? 0 : 1),
    'The independent verifier did not produce a valid result.',
  );
  store(join(attempt.vault, 'verification.json'), {
    id: result.id,
    passed: verified.passed,
    sourceDigest: verified.sourceDigest,
    checks: verified.checks,
  });
  process.stdout.write(
    `Independent verification ${verified.passed ? 'passed' : 'failed'} for ${selected}.\n`,
  );
  if (!verified.passed) process.exitCode = 1;
} else {
  const prior = json(receipt);
  check(
    Object.entries(conditions).every(([key, value]) => prior[key] === value),
    'The pilot inputs changed since preflight. Prepare a fresh plan.',
  );
  const index = attested.findIndex(({ name }) => name === selected);
  check(index >= 0, 'Select an attempt name from the plan.');
  const attempt = attested[index];
  for (const earlier of attested.slice(0, index))
    check(
      json(join(earlier.vault, 'result.json')).state === 'finished',
      'Run attempts in the order recorded in the plan.',
    );
  initial(attempt);
  probeSandbox(binary, attempt.workspace, protectedFiles, [
    vaultRoot,
    attempt.vault,
  ]);
  const codex = codexDiagnostics(binary);
  check(
    codex.chatgpt && codex.version === prior.version,
    'Expected the pinned Codex version and ChatGPT login.',
  );
  const id = randomUUID();
  const started = new Date().toISOString();
  const metadata = {
    id,
    started,
    attempt: selected,
    mode: attempt.mode,
    task: plan.task,
    requestedModel: plan.model,
    reportedModel: null,
    agentVersion: codex.version,
    ...conditions,
    inputDigest: plan.inputDigest,
    timeoutMs: plan.timeoutMs,
    strategy: attempt.mode === 'progress' ? 'progress-v1' : 'identity',
  };
  const pending = join(attempt.vault, 'started.json');
  const result = join(attempt.vault, 'result.json');
  const previousAudits = new Set(readdirSync(attempt.vault));
  store(pending, { ...metadata, state: 'started' });
  const start = performance.now();
  const { evidence } = launchExperiment(
    binary,
    attempt.workspace,
    plan.model,
    prompt.toString('utf8'),
    plan.timeoutMs,
    [
      '-c',
      `mcp_servers.agentcore.command=${JSON.stringify(attempt.command)}`,
      '-c',
      `mcp_servers.agentcore.args=${JSON.stringify(attempt.args)}`,
      '-c',
      'mcp_servers.agentcore.default_tools_approval_mode="approve"',
      '-c',
      'mcp_servers.agentcore.enabled_tools=["agentcore_read_progress"]',
      '-c',
      'mcp_servers.agentcore.required=true',
    ],
    true,
  );
  const observed = await evidence;
  const durationMs = performance.now() - start;
  const audit = readdirSync(attempt.vault)
    .filter(
      (file) =>
        !previousAudits.has(file) && /^audit-[a-f0-9-]{36}\.jsonl$/.test(file),
    )
    .flatMap((file) =>
      read(join(attempt.vault, file), 65536)
        .toString('utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
    );
  const expected = { prepare: 0, compile: 0, bundle: 0, finalize: 0 };
  for (const line of captureSchema
    .parse(json(attempt.capture))
    .stdout.trimEnd()
    .split(/\r?\n/))
    expected[line.slice('[progress] '.length)]++;
  const interpretation = observed.progress?.interpretation;
  let finalDigest = null;
  try {
    finalDigest = sha256(read(join(attempt.workspace, 'solution.mjs'), 65536));
  } catch {
    /* Unavailable candidate. */
  }
  const matchingResults =
    audit.length > 0 &&
    new Set(audit.map(({ connectionId }) => connectionId)).size === 1 &&
    observed.progress?.progressCalls.length === audit.length &&
    observed.progress.progressCalls.every(
      ({ digest }, index) => digest === audit[index].outputContentDigest,
    );
  const temporary = join(attempt.vault, `result-${id}.tmp`);
  store(temporary, {
    ...metadata,
    state: 'finished',
    durationMs,
    finalDigest,
    observed,
    audit,
    matchingResults,
    originalRequests: audit.filter(({ view }) => view === 'original').length,
    interpretationPassed: interpretation
      ? Object.entries(expected).every(
          ([key, count]) => interpretation[key] === count,
        )
      : null,
    providerContextDelivery: 'unavailable',
    verification: 'pending-operator-review',
  });
  renameSync(temporary, result);
  process.stdout.write(
    `Recorded attempt ${selected} (${id}). Review the candidate before running the independent verifier.\n`,
  );
}
