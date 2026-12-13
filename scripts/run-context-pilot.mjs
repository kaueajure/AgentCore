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
import { basename, dirname, isAbsolute, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { isModelIdentifier } from '../dist/adapters/codex-diagnostics.js';
import { semanticFacts } from '../dist/context/semantic.js';
import { explicitProgress } from '../dist/context/strategy.js';
import {
  forensicChain,
  forensicArtifactLimit,
  forensicCoverage,
  projectionComplete,
  verifyForensicArtifact,
} from '../dist/context/forensic-chain.js';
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
import {
  sealNewPilotArtifacts,
  verifyPilotAccess,
} from '../dist/context/windows-acl.js';
import { assessAttempt } from './context-pilot-evidence.mjs';
import { tasks } from '../benchmarks/native/tasks.mjs';
import {
  launchJournal,
  launchHost,
  launchProtocol,
  launchState,
  recoveryBlockReason,
  pilotReservation,
  administrativeProof,
} from './context-pilot-launch.mjs';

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
const store = (file, value) => {
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
    flush: true,
  });
  sealNewPilotArtifacts(root, [file]);
};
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
function readLaunchJournal(vault) {
  const record = (name) => {
    const path = join(vault, name);
    if (!filePresent(path)) return undefined;
    try {
      return json(path) ?? { invalid: true };
    } catch {
      return { invalid: true };
    }
  };
  return {
    intent: record('launch.json'),
    child: record('child.json'),
    closed: record('closed.json'),
  };
}
function candidateFacts(workspace, initialDigest) {
  try {
    const candidate = readLocalFile(join(workspace, 'solution.mjs'), 65536);
    if (!candidate)
      return {
        candidateExists: false,
        candidateChanged: 'unknown',
        finalDigest: null,
      };
    const finalDigest = sha256(candidate.bytes);
    return {
      candidateExists: true,
      candidateChanged: finalDigest !== initialDigest,
      finalDigest,
    };
  } catch {
    return {
      candidateExists: 'unknown',
      candidateChanged: 'unknown',
      finalDigest: null,
    };
  }
}
function publish(vault, result) {
  const temporary = join(vault, `result-${randomUUID()}.tmp`);
  store(temporary, result);
  try {
    linkSync(temporary, join(vault, 'result.json'));
  } finally {
    unlinkSync(temporary);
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
const forensicScope = (record) => ({
  attemptId: record.id,
  planDigest: record.planDigest,
  workspaceDigest: record.workspaceDigest,
});
function validateForensics(vault, result) {
  if (!result.forensicsDigest) {
    check(
      !['complete', projectionComplete].includes(result.forensicStatus),
      'Missing forensic trace digest.',
    );
    return;
  }
  const body = read(join(vault, 'forensics.json'), forensicArtifactLimit);
  check(
    verifyForensicArtifact(
      body,
      forensicScope(result),
      result.forensicsDigest,
      sha256(JSON.stringify(result.audit)),
    ),
    'Invalid forensic trace for this attempt.',
  );
}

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
      (operation === 'recover-admin' &&
        selected &&
        authorization === '--confirm-no-active-codex') ||
      (['recover', 'show'].includes(operation) && selected && !authorization)),
  'Expected preflight, run, verify, recover, show or recover-admin. Administrative recovery requires --confirm-no-active-codex.',
);
const planFile = realpathSync.native(requested);
const root = dirname(planFile);
const launching = ['run', 'preflight'].includes(operation);
const binary = launching ? realpathSync.native(codexPath) : undefined;
const rawPlan = read(planFile);
const plan = JSON.parse(rawPlan.toString('utf8'));
const semanticV2 = plan.semanticContract === 'progress-v2';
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
    (plan.semanticContract === undefined || semanticV2) &&
    (plan.promptVariant === undefined ||
      (semanticV2 && plan.promptVariant === 'default-first-v1')) &&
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
    '--context-pilot-root',
    root,
    '--context-sha256',
    plan.captureDigest,
    '--context-mode',
    mode,
    ...(semanticV2 ? ['--context-format-v2'] : []),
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
  [
    'started.json',
    ...launchJournal,
    'result.json',
    'verification.json',
    'forensics.json',
  ]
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
  ...(binary ? { binaryDigest: sha256(read(binary, 512 * 1024 * 1024)) } : {}),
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
  launchProtocolDigest: sha256(read(repoFile('./context-pilot-launch.mjs'))),
  dependenciesDigest: sha256(read(repoFile('../package-lock.json'))),
  permissionProfileDigest: sha256(JSON.stringify(isolatedArguments())),
  platform: process.platform,
  arch: process.arch,
  nodeVersion: process.version,
};
const verdictChecks = (verdict) => {
  const checks = tasks.find(({ id }) => id === plan.task)?.checks;
  return (
    typeof verdict?.passed === 'boolean' &&
    Array.isArray(verdict.checks) &&
    checks &&
    verdict.checks.length === checks.length &&
    checks.every(
      ({ kind, id }, index) =>
        verdict.checks[index]?.kind === kind &&
        verdict.checks[index]?.id === id &&
        typeof verdict.checks[index].passed === 'boolean',
    ) &&
    verdict.passed === verdict.checks.every(({ passed }) => passed)
  );
};
const boundAttempt = (result, name) =>
  result.attempt === name &&
  result.planDigest === conditions.planDigest &&
  result.inputDigest === plan.inputDigest;
const nativeVerifierMatches = (result) =>
  [
    'verifierDigest',
    'taskSuiteDigest',
    'platform',
    'arch',
    'nodeVersion',
  ].every((field) => result[field] === conditions[field]);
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
      timeout: 20000,
      maxBuffer: 2 * 1024 * 1024,
      encoding: 'utf8',
    });
    const [, list, primary, recovery] = text
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line).result);
    const capture = captureSchema.parse(json(attempt.capture));
    const original = JSON.stringify(capture);
    const audit = primary?._meta?.['agentcore/context'];
    check(
      list?.tools.some(({ name }) => name === 'agentcore_read_progress') &&
        recovery?.content[0]?.text === original &&
        audit?.originalDigest === plan.captureDigest &&
        audit?.outputContentDigest === sha256(primary.content[0].text) &&
        (!semanticV2 ||
          (audit.strategy === 'progress-v2' &&
            (attempt.mode === 'identity' ||
              primary.content[0].text ===
                JSON.stringify({
                  ...capture,
                  stdout: explicitProgress.run(capture, true).output,
                })))) &&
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
} else if (['verify', 'recover', 'recover-admin', 'show'].includes(operation)) {
  const attempt = attested.find(({ name }) => name === selected);
  check(attempt, 'Select an attempt name from the plan.');
  const resultPath = join(attempt.vault, 'result.json');
  const verificationPath = join(attempt.vault, 'verification.json');
  if (['recover', 'recover-admin'].includes(operation)) {
    const terminal = lstatSync(resultPath, { throwIfNoEntry: false });
    const pending = json(join(attempt.vault, 'started.json'));
    check(
      pending.attempt === selected &&
        pending.planDigest === conditions.planDigest,
      'The attempt marker does not match the plan.',
    );
    const journal = readLaunchJournal(attempt.vault);
    const state = launchState(pending, journal);
    let administrativeRecovery = null;
    if (operation === 'recover-admin') {
      check(
        pilotReservation(pending.id, 'inspect'),
        'The current reservation does not belong to this attempt.',
      );
      const proof = administrativeProof(journal.intent, state);
      check(
        proof,
        'Administrative recovery could not independently establish that the abandoned process has ended.',
      );
      const path = join(attempt.vault, 'administrative-recovery.json');
      if (!filePresent(path))
        store(path, {
          id: pending.id,
          proof,
          confirmedAt: new Date().toISOString(),
        });
      administrativeRecovery = json(path);
      check(
        administrativeRecovery.id === pending.id &&
          administrativeRecovery.proof === proof,
        'The previous administrative confirmation does not match this attempt.',
      );
    } else {
      const blocked = recoveryBlockReason(state);
      check(!blocked, blocked);
    }
    if (terminal?.nlink === 1) {
      const existing = json(resultPath);
      check(
        existing.id === pending.id && boundAttempt(existing, selected),
        'The terminal record does not match the attempt.',
      );
      process.stdout.write('Kept the existing terminal record.\n');
    } else if (terminal) {
      check(
        terminal.nlink === 2,
        'The terminal record has unexpected hard links.',
      );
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
      const restored = json(resultPath);
      check(
        restored.id === pending.id && boundAttempt(restored, selected),
        'The restored terminal record does not match the attempt.',
      );
      process.stdout.write(
        'Restored the published terminal record without changing its contents.\n',
      );
    } else {
      const recovered = {
        ...pending,
        state: 'interrupted',
        recoveredAt: new Date().toISOString(),
        runnerCompleted: false,
        launchState: state.launch,
        ...(pending.semanticContract === 'progress-v2'
          ? { forensicStatus: 'unavailable' }
          : {}),
        ...(administrativeRecovery ? { administrativeRecovery } : {}),
        ...candidateFacts(attempt.workspace, plan.inputDigest),
      };
      publish(attempt.vault, { ...recovered, ...assessment(recovered) });
      process.stdout.write(
        'Recorded an interrupted attempt; the historical start marker was retained.\n',
      );
    }
    pilotReservation(pending.id, false);
  } else if (operation === 'show') {
    if (!filePresent(resultPath)) {
      const pending = json(join(attempt.vault, 'started.json'));
      process.stdout.write(
        JSON.stringify(
          {
            ...pending,
            processState: launchState(
              pending,
              readLaunchJournal(attempt.vault),
            ),
            trialEvidenceEligible: false,
          },
          null,
          2,
        ) + '\n',
      );
    } else {
      const result = json(resultPath);
      check(
        boundAttempt(result, selected),
        'The terminal record does not match this attempt.',
      );
      const verification = filePresent(verificationPath)
        ? json(verificationPath)
        : undefined;
      validateForensics(attempt.vault, result);
      check(
        !verification ||
          (verification.id === result.id &&
            verification.sourceDigest === result.finalDigest &&
            verification.forensicsDigest === result.forensicsDigest),
        'The independent verdict does not match this attempt.',
      );
      check(
        !verification ||
          (verification.performed === true &&
            verdictChecks(verification) &&
            (verification.planDigest === undefined ||
              (verification.planDigest === conditions.planDigest &&
                verification.attempt === selected))),
        'Invalid independent verdict for this attempt.',
      );
      process.stdout.write(
        JSON.stringify(
          { ...result, verification, ...assessment(result, verification) },
          null,
          2,
        ) + '\n',
      );
    }
  } else {
    check(
      !filePresent(verificationPath),
      'This attempt already has an independent verdict.',
    );
    const result = json(resultPath);
    validateForensics(attempt.vault, result);
    const candidate = join(attempt.workspace, 'solution.mjs');
    const snapshot = readLocalFile(candidate, 65536);
    check(
      ['finished', 'interrupted'].includes(result.state) &&
        snapshot &&
        boundAttempt(result, selected) &&
        nativeVerifierMatches(result) &&
        result.finalDigest === sha256(snapshot.bytes),
      'The candidate is unavailable or differs from the recorded result.',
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
    const validVerdict =
      !outcome.error &&
      !outcome.signal &&
      verified?.mode === 'candidate-verification' &&
      verified.id === plan.task &&
      verified.sourceDigest === result.finalDigest &&
      verdictChecks(verified) &&
      outcome.status === (verified.passed ? 0 : 1);
    if (semanticV2 && !validVerdict)
      store(join(attempt.vault, `verification-failure-${randomUUID()}.json`), {
        id: result.id,
        attempt: selected,
        planDigest: conditions.planDigest,
        sourceDigest: result.finalDigest,
        forensicsDigest: result.forensicsDigest,
        observedAt: new Date().toISOString(),
        status: 'invalid-verifier-result',
        exitCode: outcome.status,
        signal: outcome.signal,
      });
    check(
      validVerdict,
      'The independent verifier did not produce a valid result.',
    );
    const acceptance = verified.checks.filter(
      ({ kind }) => kind === 'acceptance',
    );
    const regressions = verified.checks.filter(
      ({ kind }) => kind === 'regression',
    );
    store(verificationPath, {
      id: result.id,
      attempt: selected,
      planDigest: conditions.planDigest,
      performed: true,
      passed: verified.passed,
      acceptancePassed: acceptance.every(({ passed }) => passed),
      regressionsPassed: regressions.every(({ passed }) => passed),
      sourceDigest: verified.sourceDigest,
      checks: verified.checks,
      verifiedAt: new Date().toISOString(),
      source: 'pinned-native-verifier',
      ...(result.forensicsDigest
        ? { forensicsDigest: result.forensicsDigest }
        : {}),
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
    [...protectedFiles, ...auditPaths(), ...journalFiles],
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
    strategy:
      attempt.mode === 'progress'
        ? semanticV2
          ? 'progress-v2'
          : 'progress-v1'
        : 'identity',
    ...(semanticV2 ? { semanticContract: 'progress-v2' } : {}),
  };
  const pending = join(attempt.vault, 'started.json');
  const previousAudits = new Set(readdirSync(attempt.vault));
  store(pending, {
    ...metadata,
    state: 'started',
    runnerPid: process.pid,
    launchProtocol,
  });
  pilotReservation(id, true);
  store(join(attempt.vault, 'launch.json'), {
    id,
    state: 'launching',
    ...launchHost(basename(binary)),
  });
  const start = performance.now();
  const { evidence, closed, stop } = launchExperiment(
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
    (pid) => store(join(attempt.vault, 'child.json'), { id, pid }),
    semanticV2,
  );
  const observed = await (async () => {
    try {
      return await evidence;
    } catch {
      stop();
      await closed;
      return null;
    }
  })();
  store(join(attempt.vault, 'closed.json'), { id, ended: true });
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
  const stdout = captureSchema.parse(json(attempt.capture)).stdout;
  for (const line of stdout.trimEnd().split(/\r?\n/))
    expected[line.slice('[progress] '.length)]++;
  const { forensics, ...observation } = observed ?? {};
  let forensicStatus = 'unavailable';
  let forensicsDigest;
  if (semanticV2) {
    try {
      const coverage = forensicCoverage({
        collected: Boolean(forensics),
        dropped: forensics?.dropped ?? 0,
        discardedInput: forensics?.coverage.discardedInput ?? 0,
        protocolFailures: forensics?.coverage.protocolFailures ?? 0,
        transportFailures: forensics?.coverage.transportFailures ?? 0,
        terminalObserved: observation.diagnostics?.modelFinished != null,
        stderrTruncated: observation.stderr?.truncated ?? false,
      });
      const incidents = [...(forensics?.incidents ?? [])];
      const failure = !observed || observed.exitCode !== 0 || observed.timedOut;
      const terminal = {
        event: 'runner.closed',
        observedAt: new Date().toISOString(),
        process: observation.process ?? null,
        exitCode: observation.exitCode ?? null,
        timedOut: observation.timedOut ?? null,
        stderr: observation.stderr ?? null,
        stderrReasons: observation.stderrReasons ?? [],
        auditDigest: sha256(JSON.stringify(audit)),
      };
      if (failure && !incidents.some(({ severity }) => severity === 'fatal'))
        incidents.push({
          id: 'runner-terminal',
          observations: [],
          kinds: ['execution'],
          severity: 'fatal',
        });
      const trace = forensicChain(forensicScope(metadata), [
        { event: 'runner.started', observedAt: started },
        ...(forensics?.rows ?? []),
        {
          event: 'incident-summary',
          incidents,
          dropped: forensics?.dropped ?? null,
          coverage: forensics?.coverage ?? null,
          status: coverage,
        },
        terminal,
      ]);
      const path = join(attempt.vault, 'forensics.json');
      store(path, trace);
      forensicsDigest = sha256(read(path, forensicArtifactLimit));
      forensicStatus = coverage;
      if (observation.tools && forensicStatus === projectionComplete)
        observation.tools.errors = incidents.length;
    } catch {
      process.stderr.write(
        'The forensic trace could not be stored. This trial is ineligible.\n',
      );
    }
    if (observation.tools && forensicStatus !== projectionComplete)
      observation.tools.errors = null;
  }
  const record = {
    ...metadata,
    state: 'finished',
    runnerCompleted: observed !== null,
    durationMs,
    ...candidateFacts(attempt.workspace, plan.inputDigest),
    observed: observed ? observation : null,
    audit,
    expected: semanticV2 ? semanticFacts(stdout) : expected,
    ...(semanticV2
      ? {
          forensicStatus,
          forensicsDigest,
          attemptedOriginal:
            forensics?.rows.some(
              ({ data }) =>
                data.tool === 'agentcore_read_progress' &&
                data.arguments?.view === 'original',
            ) ?? null,
        }
      : {}),
    launchState: 'ended',
    protocolVerified: prior.mcp === 'local-stdio' ? true : 'unknown',
    usageProvenance: {
      source: 'codex.exec JSONL terminal token counters',
      billedCost: 'unavailable',
      estimatedCost: 'unavailable',
      byteSource: 'MCP server audit',
    },
  };
  publish(attempt.vault, { ...record, ...assessment(record) });
  pilotReservation(id, false);
  process.stdout.write(
    `Recorded attempt ${selected} (${id}). Review the candidate before running the independent verifier.\n`,
  );
}
