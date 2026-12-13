import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  linkSync,
  lstatSync,
  readdirSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { isModelIdentifier } from '../dist/adapters/codex-diagnostics.js';
import {
  codexDiagnostics,
  isolatedArguments,
  launchExperiment,
  probeSandbox,
} from '../dist/cli/experiment-runtime.js';
import {
  captureLimit,
  captureSchema,
  sha256,
} from '../dist/context/capture.js';
import { readLocalFile } from '../dist/installation/files.js';
import { verifyPilotAccess } from '../dist/context/windows-acl.js';
import { assessAttempt } from './context-pilot-evidence.mjs';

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
const assessment = (result, verification) =>
  assessAttempt({
    ...result,
    verification,
    projectDigest: result.workspaceDigest,
  });
const filePresent = (path) =>
  Boolean(lstatSync(path, { throwIfNoEntry: false }));
function publish(vault, result) {
  const temporary = join(vault, `result-${randomUUID()}.tmp`);
  store(temporary, result);
  try {
    linkSync(temporary, join(vault, 'result.json'));
  } finally {
    unlinkSync(temporary);
  }
}
function processPresent(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1)
    throw new Error('Invalid runner identity.');
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}
const auditName = (file) => /^audit-[a-f0-9-]{36}\.jsonl$/.test(file);
const auditFilesIn = (vault) =>
  readdirSync(vault)
    .filter(auditName)
    .map((file) => join(vault, file));
const readAudit = (file) =>
  read(file, 65536)
    .toString('utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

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
        authorization === '--reviewed-candidate') ||
      (['recover', 'show'].includes(operation) && selected && !authorization)),
  'Expected preflight PLAN ABSOLUTE_CODEX, run PLAN ABSOLUTE_CODEX ATTEMPT --authorize-live, verify PLAN ABSOLUTE_CODEX ATTEMPT --reviewed-candidate, or recover|show PLAN ABSOLUTE_CODEX ATTEMPT.',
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
  plan.schemaVersion === 3 &&
    plan.modality === 'mcp-semantic' &&
    plan.captureProvenance === 'operator-approved-semantic-fixture' &&
    plan.efficiencyScope === 'unavailable' &&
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
const auditPaths = () => attested.flatMap(({ vault }) => auditFilesIn(vault));
const receipt = join(root, 'preflight.json');
const journalFiles = attested.flatMap(({ vault }) =>
  ['started.json', 'child.json', 'result.json', 'verification.json']
    .map((file) => join(vault, file))
    .filter(filePresent),
);
verifyPilotAccess(
  [
    root,
    planFile,
    promptFile,
    vaultRoot,
    ...attested.flatMap(({ vault, capture }) => [
      vault,
      capture,
      join(vault, 'project.sha256'),
    ]),
    ...auditPaths(),
    ...journalFiles,
    ...(filePresent(receipt) ? [receipt] : []),
  ],
  true,
);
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
  runnerDigest: sha256(read(repoFile('./run-context-pilot.mjs'))),
  assessmentDigest: sha256(read(repoFile('./context-pilot-evidence.mjs'))),
  dependenciesDigest: sha256(read(repoFile('../package-lock.json'))),
  permissionProfileDigest: sha256(JSON.stringify(isolatedArguments())),
  platform: process.platform,
  arch: process.arch,
  nodeVersion: process.version,
};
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
    const previousAudits = new Set(auditFilesIn(attempt.vault));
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
    const auditFiles = auditPaths();
    verifyPilotAccess(auditFiles);
    const trace = auditFilesIn(attempt.vault)
      .filter((file) => !previousAudits.has(file))
      .flatMap(readAudit);
    check(
      trace.length === 3 &&
        trace[0].event === 'catalog-served' &&
        trace[1].outputContentDigest === audit.outputContentDigest &&
        trace[2].outputContentDigest === sha256(original) &&
        trace.every(
          (row) =>
            row.connectionId === audit.connectionId &&
            row.projectDigest === sha256(attempt.workspace) &&
            row.originalDigest === plan.captureDigest,
        ),
      'The MCP catalog and result audit did not match the protocol preflight.',
    );
    probeSandbox(
      binary,
      attempt.workspace,
      [...protectedFiles, ...auditFiles],
      [vaultRoot, ...attested.map(({ vault }) => vault)],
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
} else if (['verify', 'recover', 'show'].includes(operation)) {
  const attempt = attested.find(({ name }) => name === selected);
  check(attempt, 'Select an attempt name from the plan.');
  const resultPath = join(attempt.vault, 'result.json');
  const verificationPath = join(attempt.vault, 'verification.json');
  if (operation === 'recover') {
    const terminal = lstatSync(resultPath, { throwIfNoEntry: false });
    check(
      !terminal || terminal.nlink === 2,
      'This attempt already has a terminal record.',
    );
    const pending = json(join(attempt.vault, 'started.json'));
    check(
      pending.attempt === selected &&
        pending.planDigest === conditions.planDigest &&
        !processPresent(pending.runnerPid),
      'The runner is still active or the marker does not match.',
    );
    const childPath = join(attempt.vault, 'child.json');
    if (filePresent(childPath)) {
      const child = json(childPath);
      check(
        child.id === pending.id && !processPresent(child.pid),
        'The recorded Codex child is still active.',
      );
    }
    if (terminal) {
      const staged = readdirSync(attempt.vault)
        .filter((file) => /^result-[a-f0-9-]{36}\.tmp$/.test(file))
        .map((file) => join(attempt.vault, file))
        .find((file) => {
          const info = lstatSync(file);
          return (
            info.isFile() &&
            info.ino === terminal.ino &&
            info.dev === terminal.dev
          );
        });
      check(
        staged && terminal.isFile(),
        'The terminal record has an unexpected hard link.',
      );
      unlinkSync(staged);
      process.stdout.write(
        'Restored the published terminal record without changing its contents.\n',
      );
    } else {
      const recovered = {
        ...pending,
        state: 'interrupted',
        recoveredAt: new Date().toISOString(),
        runnerCompleted: false,
      };
      publish(attempt.vault, { ...recovered, ...assessment(recovered) });
      process.stdout.write(
        'Recorded an interrupted attempt; the historical start marker was retained.\n',
      );
    }
  } else if (operation === 'show') {
    const result = json(resultPath);
    const verification = filePresent(verificationPath)
      ? json(verificationPath)
      : undefined;
    check(
      !verification ||
        (verification.id === result.id &&
          verification.sourceDigest === result.finalDigest),
      'The independent verdict does not match this attempt.',
    );
    process.stdout.write(
      JSON.stringify(
        { ...result, verification, ...assessment(result, verification) },
        null,
        2,
      ) + '\n',
    );
  } else {
    const result = json(resultPath);
    const candidate = join(attempt.workspace, 'solution.mjs');
    check(
      result.runnerCompleted === true &&
        result.candidateProduced === true &&
        Object.entries(conditions).every(
          ([key, value]) => result[key] === value,
        ) &&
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
    store(verificationPath, {
      id: result.id,
      passed: verified.passed,
      sourceDigest: verified.sourceDigest,
      checks: verified.checks,
      verifiedAt: new Date().toISOString(),
      source: 'pinned-native-verifier',
    });
    process.stdout.write(
      `Independent verification ${verified.passed ? 'passed' : 'failed'} for ${selected}.\n`,
    );
    if (!verified.passed) process.exitCode = 1;
  }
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
      ['finished', 'interrupted'].includes(
        json(join(earlier.vault, 'result.json')).state,
      ),
      'Run attempts in the order recorded in the plan.',
    );
  initial(attempt);
  probeSandbox(
    binary,
    attempt.workspace,
    [...protectedFiles, ...auditPaths()],
    [vaultRoot, ...attested.map(({ vault }) => vault)],
  );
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
    modality: plan.modality,
    captureProvenance: plan.captureProvenance,
    captureDigest: plan.captureDigest,
    workspaceDigest: sha256(attempt.workspace),
    reportedModel: null,
    agentVersion: codex.version,
    ...conditions,
    inputDigest: plan.inputDigest,
    timeoutMs: plan.timeoutMs,
    strategy: attempt.mode === 'progress' ? 'progress-v1' : 'identity',
  };
  const pending = join(attempt.vault, 'started.json');
  const previousAudits = new Set(readdirSync(attempt.vault));
  store(pending, { ...metadata, state: 'started', runnerPid: process.pid });
  const start = performance.now();
  const { evidence, pid, stop } = launchExperiment(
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
  const observed = await (async () => {
    try {
      if (pid) store(join(attempt.vault, 'child.json'), { id, pid });
      return await evidence;
    } catch {
      stop();
      await evidence.catch(() => null);
      return null;
    }
  })();
  const durationMs = performance.now() - start;
  let audit = null;
  try {
    const currentAudits = readdirSync(attempt.vault)
      .filter((file) => !previousAudits.has(file) && auditName(file))
      .map((file) => join(attempt.vault, file));
    if (currentAudits.length) verifyPilotAccess(currentAudits);
    audit = currentAudits.flatMap(readAudit);
  } catch {
    /* Unreadable audit evidence stays unknown. */
  }
  const expected = { prepare: 0, compile: 0, bundle: 0, finalize: 0 };
  for (const line of captureSchema
    .parse(json(attempt.capture))
    .stdout.trimEnd()
    .split(/\r?\n/))
    expected[line.slice('[progress] '.length)]++;
  let finalDigest = null;
  let candidateProduced = 'unknown';
  try {
    const candidate = readLocalFile(
      join(attempt.workspace, 'solution.mjs'),
      65536,
    );
    finalDigest = candidate ? sha256(candidate.bytes) : null;
    candidateProduced = Boolean(
      finalDigest && finalDigest !== plan.inputDigest,
    );
  } catch {
    /* Unavailable candidate. */
  }
  const record = {
    ...metadata,
    state: 'finished',
    runnerCompleted: observed !== null,
    durationMs,
    finalDigest,
    observed,
    audit,
    expected,
    candidateProduced,
    protocolVerified: prior.mcp === 'local-stdio' ? true : 'unknown',
    usageProvenance: {
      source: 'codex.exec JSONL terminal token counters',
      billedCost: 'unavailable',
      estimatedCost: 'unavailable',
      byteSource: 'MCP server audit',
    },
  };
  publish(attempt.vault, { ...record, ...assessment(record) });
  process.stdout.write(
    `Recorded attempt ${selected} (${id}). Review the candidate before running the independent verifier.\n`,
  );
}
