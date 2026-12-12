import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  diagnosticText,
  isModelIdentifier,
} from '../adapters/codex-diagnostics.js';
import {
  ExperimentError,
  unavailableStrategy,
  verification,
} from '../evaluation/experiment.js';
import type { Experiment } from '../evaluation/experiment.js';
import type { ExperimentDiagnostics } from '../evaluation/experiment.js';
import { sha256 } from '../evaluation/manifest.js';
import { readLocalFile } from '../installation/files.js';
import { readExperiment, writeExperiment } from '../storage/experiments.js';
import { privateDataRoot } from '../storage/project.js';
import type { Project } from '../storage/project.js';
import {
  codexDiagnostics,
  codexModels,
  isolatedArguments,
  launchExperiment,
  probeSandbox,
  requireAvailableModel,
} from './experiment-runtime.js';
import { readSmokeTrace } from './mcp-smoke-trace.js';

const verifier = fileURLToPath(
  new URL('../../scripts/check-native-pilot.mjs', import.meta.url),
);
const lock = new URL(
  '../../benchmarks/native/pilot-lock.json',
  import.meta.url,
);
const taskSource = fileURLToPath(
  new URL('../../benchmarks/native/tasks.mjs', import.meta.url),
);
const prepareOutput = z.object({
  inputDigest: z.string().regex(/^[0-9a-f]{64}$/),
  prompt: z.string().max(8192),
});
const timeoutMs = 180_000;
const smokePrompt =
  'Before any file inspection or edits, call the available AgentCore MCP tool agentcore_summary once with the absolute current workspace root as projectRoot. Report whether the tool returned successfully. Make no changes.';

function runVerifier(args: string[]) {
  const permissions = [
    '--permission',
    ...[verifier, fileURLToPath(lock), taskSource].map(
      (file) => `--allow-fs-read=${realpathSync.native(file)}`,
    ),
  ];
  if (args[0] === '--prepare' && args[2]) {
    permissions.push(
      `--allow-fs-read=${args[2]}`,
      `--allow-fs-write=${join(args[2], 'solution.mjs')}`,
    );
  } else if (args[0] === '--verify' && args[2]) {
    permissions.push(`--allow-fs-read=${args[2]}`);
  }
  try {
    return JSON.parse(
      execFileSync(process.execPath, [...permissions, verifier, ...args], {
        cwd: process.env.SystemRoot ?? '/',
        env: {},
        timeout: 10_000,
        maxBuffer: 131072,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      }),
    ) as unknown;
  } catch (error) {
    // Exit 1 is also used for an independently verified rejection.
    if (
      error instanceof Error &&
      'status' in error &&
      error.status === 1 &&
      'stdout' in error &&
      typeof error.stdout === 'string'
    ) {
      try {
        return JSON.parse(error.stdout) as unknown;
      } catch {
        /* Use the sanitized verifier failure below. */
      }
    }
    throw new ExperimentError(
      'The independent native verifier did not return evidence.',
    );
  }
}

function workspaceFor(project: Project, id: string, create: boolean): string {
  const data = privateDataRoot(project, create);
  if (!data)
    throw new ExperimentError('Experiment storage directory is missing.');
  const parent = join(data, `${project.id}.experiments`);
  if (create && !existsSync(parent)) {
    mkdirSync(parent, { recursive: true, mode: 0o700 });
  }
  if (!lstatSync(parent).isDirectory())
    throw new ExperimentError(
      'Experiment directory must be local and non-linked.',
    );
  const workspace = join(parent, id);
  if (create) mkdirSync(workspace, { mode: 0o700 });
  if (
    !lstatSync(workspace).isDirectory() ||
    realpathSync.native(workspace) !== workspace
  )
    throw new ExperimentError('Experiment workspace is redirected.');
  return workspace;
}

export async function experimentWorkspace(project: Project, id: string) {
  const run = await readExperiment(project, id);
  if (!run || Array.isArray(run) || run.state === 'unavailable')
    throw new ExperimentError(
      'Experiment workspace not found in this project.',
    );
  return { id, workspace: workspaceFor(project, id, false) };
}

function suite() {
  return z
    .object({
      suiteSha256: z.string().regex(/^[0-9a-f]{64}$/),
      taskIds: z.array(z.string()),
    })
    .parse(JSON.parse(readFileSync(lock, 'utf8')));
}

export function checkExperiment(runtimeEntry: string) {
  const codex = codexDiagnostics();
  const parent = realpathSync.native(tmpdir());
  const root = mkdtempSync(join(parent, 'agentcore-preflight-'));
  let sandbox = false;
  let mcp: boolean;
  try {
    try {
      probeSandbox(codex.binary, root, [verifier, taskSource]);
      sandbox = true;
    } catch {
      /* Report the gate independently. */
    }
    const requests =
      [
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-11-25' },
        },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'agentcore_summary',
            arguments: { projectRoot: root },
          },
        },
      ]
        .map((request) => JSON.stringify(request))
        .join('\n') + '\n';
    const output = execFileSync(
      process.execPath,
      [runtimeEntry, 'mcp', '--project', root, '--data-dir', root],
      {
        cwd: root,
        input: requests,
        encoding: 'utf8',
        timeout: 5000,
        maxBuffer: 65536,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    const lines = output
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    mcp =
      lines[0]?.result?.serverInfo?.name === 'agentcore' &&
      lines[1]?.result?.content?.length === 1 &&
      lines[1].result.isError !== true;
  } finally {
    if (dirname(root) === parent)
      rmSync(root, { recursive: true, force: true });
  }
  return {
    agentVersion: codex.version,
    chatgptAuthenticated: codex.chatgpt,
    sandboxIsolationVerified: sandbox,
    mcpStdioVerified: mcp,
    calibration: runVerifier([]),
    suite: suite(),
    baseline: { strategy: 'identity', requiresLiveAuthorization: true },
    agentcore: { state: 'unavailable', reason: unavailableStrategy },
  };
}

function recordFor(
  task: string,
  model: string,
  arm: Experiment['arm'],
  purpose: Experiment['purpose'],
  version: string,
  suiteDigest: string,
): Experiment {
  return {
    schemaVersion: 1,
    id: randomUUID(),
    task,
    purpose,
    arm,
    strategy: arm === 'baseline' ? 'identity' : 'codex-live-filter-unavailable',
    state: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    agentcoreVersion: version,
    agentVersion: null,
    requestedModel: model,
    reportedModel: null,
    platform: `${process.platform}-${process.arch}`,
    nodeVersion: process.versions.node,
    suiteDigest,
    promptDigest: null,
    initialDigest: null,
    conditionsDigest: null,
    finalDigest: null,
    timeoutMs,
    ownerPid: process.pid,
    childPid: null,
    exitCode: null,
    elapsedMs: null,
    outcome: null,
    tools: null,
    errors: [],
    usage: null,
    billedCost: null,
    verification: null,
  };
}

export async function runExperiment(
  project: Project,
  spec: {
    task: string;
    model: string;
    arm: Experiment['arm'];
    purpose: Experiment['purpose'];
    authorized: boolean;
  },
  version: string,
  runtimeEntry: string,
) {
  if (!isModelIdentifier(spec.model))
    throw new ExperimentError(
      'Use a real model identifier from agentcore experiment models.',
    );
  const locked = suite();
  if (!locked.taskIds.includes(spec.task))
    throw new ExperimentError('Select a task from the pinned native suite.');
  let record = recordFor(
    spec.task,
    spec.model,
    spec.arm,
    spec.purpose,
    version,
    locked.suiteSha256,
  );
  if (spec.arm === 'agentcore') {
    record = {
      ...record,
      state: 'unavailable',
      finishedAt: new Date().toISOString(),
      ownerPid: null,
      errors: [unavailableStrategy],
    };
    await writeExperiment(project, record);
    return record;
  }
  if (!spec.authorized)
    throw new ExperimentError(
      'Explicit live authorization is required. Use --authorize-live only after approving this run and its account usage.',
    );
  const codex = codexDiagnostics();
  if (!codex.chatgpt)
    throw new ExperimentError(
      'The Codex CLI must already be signed in with ChatGPT.',
    );
  requireAvailableModel(spec.model, codexModels(codex.binary));
  const workspace = workspaceFor(project, record.id, true);
  const prepared = prepareOutput.parse(
    runVerifier(['--prepare', spec.task, workspace]),
  );
  const prompt =
    spec.purpose === 'mcp-smoke'
      ? smokePrompt
      : prepared.prompt +
        '\nUse the provided workspace. Make the requested code change directly.';
  const promptDigest = sha256(Buffer.from(prompt));
  const conditionsDigest = sha256(
    Buffer.from(
      JSON.stringify({
        task: spec.task,
        purpose: spec.purpose,
        initial: prepared.inputDigest,
        prompt: promptDigest,
        suite: record.suiteDigest,
        model: spec.model,
        agent: codex.version,
        agentcore: version,
        platform: record.platform,
        node: record.nodeVersion,
        timeoutMs,
        sandbox: isolatedArguments(),
      }),
    ),
  );
  record = {
    ...record,
    agentVersion: codex.version,
    initialDigest: prepared.inputDigest,
    promptDigest,
    conditionsDigest,
  };
  await writeExperiment(project, record);

  let failure = 'sandbox-preflight-failed';
  let stop: (() => void) | undefined;
  let settled: Promise<unknown> | undefined;
  let started = performance.now();
  let next: Experiment;
  try {
    probeSandbox(codex.binary, workspace, [verifier, taskSource]);
    const mcpConfig =
      spec.purpose === 'mcp-smoke'
        ? [
            '-c',
            `mcp_servers.agentcore.command=${JSON.stringify(process.execPath)}`,
            '-c',
            `mcp_servers.agentcore.args=${JSON.stringify([runtimeEntry, 'mcp', '--project', workspace, '--data-dir', project.dataRoot, '--experiment-smoke'])}`,
            '-c',
            'mcp_servers.agentcore.default_tools_approval_mode="approve"',
          ]
        : [];
    failure = 'execution-interrupted';
    started = performance.now();
    const launch = launchExperiment(
      codex.binary,
      workspace,
      spec.model,
      prompt,
      timeoutMs,
      mcpConfig,
    );
    stop = launch.stop;
    const running = { ...record, childPid: launch.pid ?? null };
    // Attach a handler before persisting the process ID so a broken stream cannot go unhandled.
    const evidence = launch.evidence.catch(() => null);
    settled = evidence;
    await writeExperiment(project, running, record);
    record = running;
    const observed = await evidence;
    if (!observed) throw new ExperimentError('Output stream failed.');
    const diagnostics = summarizeDiagnostics(
      observed,
      spec.purpose === 'mcp-smoke' ? readSmokeTrace(workspace) : undefined,
    );
    const errors = [];
    let finalDigest = null;
    try {
      const candidate = readLocalFile(
        join(workspaceFor(project, record.id, false), 'solution.mjs'),
        65535,
      );
      if (candidate) finalDigest = sha256(candidate.bytes);
      else errors.push('candidate-missing');
    } catch {
      errors.push('candidate-invalid');
    }
    if (observed.timedOut) errors.push('timeout');
    const usage = observed.capture?.snapshot;
    const reportedUsage =
      usage &&
      Object.entries(usage.values).some(
        ([kind, value]) => kind.endsWith('_tokens') && value != null,
      )
        ? usage
        : null;
    if (!reportedUsage) errors.push('usage-unavailable');
    if (observed.process.termination === 'spawn-error')
      errors.push('codex-spawn-failed');
    else if (observed.exitCode !== 0) errors.push('codex-exit');
    if (observed.diagnostics.outputInvalid) errors.push('codex-output-invalid');
    if (observed.capture?.outcome === 'failed') errors.push('turn-failed');
    if (spec.purpose === 'mcp-smoke' && diagnostics.mcp?.assessment !== 'used')
      errors.push(`mcp-${diagnostics.mcp?.assessment ?? 'unknown'}`);
    if (spec.purpose === 'mcp-smoke' && finalDigest !== record.initialDigest)
      errors.push('smoke-modified-candidate');
    next = {
      ...record,
      state:
        observed.timedOut || observed.exitCode === null
          ? 'interrupted'
          : 'finished',
      exitCode: observed.exitCode,
      outcome:
        observed.capture?.outcome ??
        (diagnostics.modelFinished === false ? 'failed' : null),
      elapsedMs: Math.round(performance.now() - started),
      finalDigest,
      usage: reportedUsage,
      tools: observed.tools,
      errors,
      diagnostics,
    };
  } catch {
    stop?.();
    await settled;
    next = {
      ...record,
      state: 'interrupted',
      elapsedMs: Math.round(performance.now() - started),
      errors: [failure],
      diagnostics: {
        process: {
          started: failure === 'sandbox-preflight-failed' ? false : null,
          termination:
            failure === 'sandbox-preflight-failed'
              ? 'preflight'
              : 'interrupted',
          signal: null,
          spawnError: null,
        },
        reasons:
          failure === 'sandbox-preflight-failed'
            ? [diagnosticText('sandbox')]
            : [],
        stderr: { present: false, truncated: false },
        modelAccepted: null,
        modelFinished: null,
        mcp: null,
      },
    };
  }
  next = {
    ...next,
    finishedAt: new Date().toISOString(),
    ownerPid: null,
    childPid: null,
  };
  await writeExperiment(project, next, record);
  return next;
}

function alive(pid: number | null): boolean {
  if (pid === null) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(
      error instanceof Error &&
      'code' in error &&
      error.code === 'ESRCH'
    );
  }
}

export async function recoverExperiment(project: Project, id: string) {
  const run = await readExperiment(project, id);
  if (!run || Array.isArray(run) || run.state !== 'running')
    throw new ExperimentError(
      'No interrupted experiment is awaiting recovery.',
    );
  if (alive(run.ownerPid) || alive(run.childPid))
    throw new ExperimentError('Experiment processes are still active.');
  const next: Experiment = {
    ...run,
    state: 'interrupted',
    ownerPid: null,
    childPid: null,
    finishedAt: new Date().toISOString(),
    errors: ['process-ended-before-evidence'],
  };
  await writeExperiment(project, next, run);
  return next;
}

export function summarizeDiagnostics(
  observed: Awaited<ReturnType<typeof launchExperiment>['evidence']>,
  trace?: ReturnType<typeof readSmokeTrace>,
): ExperimentDiagnostics {
  const { diagnostics, process, stderr } = observed;
  const reasons = [
    ...new Set([...diagnostics.reasons, ...observed.stderrReasons]),
  ];
  const modelAccepted =
    diagnostics.modelFinished === true || diagnostics.modelOutputObserved
      ? true
      : reasons.includes('model-unavailable')
        ? false
        : null;
  let mcp: ExperimentDiagnostics['mcp'] = null;
  if (trace) {
    const attempted = trace.attempted || diagnostics.callAttempted;
    const completed = diagnostics.callCompleted;
    const received = diagnostics.responseReceived;
    const startupFailed = reasons.includes('mcp-startup');
    const toolFailed = reasons.includes('mcp-tool');
    const discovered = trace.listed;
    const assessment = received
      ? 'used'
      : startupFailed
        ? 'infrastructure-failure'
        : completed || toolFailed
          ? 'tool-failure'
          : diagnostics.modelFinished === true &&
              discovered &&
              !attempted &&
              !diagnostics.outputInvalid
            ? 'not-used'
            : modelAccepted !== true && !discovered
              ? 'not-reached'
              : 'unknown';
    mcp = {
      serverStarted:
        trace.started || discovered || trace.attempted || received
          ? true
          : startupFailed
            ? false
            : null,
      toolDiscovered: discovered ? true : startupFailed ? false : null,
      callAttempted: attempted
        ? true
        : assessment === 'not-used'
          ? false
          : null,
      callCompleted: completed
        ? true
        : attempted && !diagnostics.outputInvalid
          ? false
          : null,
      serverReplied: trace.replied || received ? true : null,
      responseReceived: received ? true : completed ? false : null,
      assessment,
    };
  }
  return {
    process,
    stderr,
    reasons: reasons.map(diagnosticText),
    modelAccepted,
    modelFinished: diagnostics.modelFinished,
    mcp,
  };
}

export async function verifyExperiment(project: Project, id: string) {
  const run = await readExperiment(project, id);
  if (
    !run ||
    Array.isArray(run) ||
    run.purpose !== 'task' ||
    !['finished', 'interrupted'].includes(run.state)
  )
    throw new ExperimentError('No completed task attempt to verify.');
  if (run.verification) return run;
  if (run.childPid !== null && alive(run.childPid))
    throw new ExperimentError('Experiment process is still active.');
  if (suite().suiteSha256 !== run.suiteDigest)
    throw new ExperimentError(
      'The pinned verifier suite does not match this attempt.',
    );
  const workspace = workspaceFor(project, id, false);
  const file = join(workspace, 'solution.mjs');
  const candidate = readLocalFile(file, 65535);
  if (!candidate) throw new ExperimentError('Candidate is missing.');
  const digest = sha256(candidate.bytes);
  if (run.finalDigest && run.finalDigest !== digest)
    throw new ExperimentError('Candidate changed after the run.');
  const checked = verification.parse(runVerifier(['--verify', run.task, file]));
  if (
    checked.id !== run.task ||
    checked.sourceDigest !== digest ||
    checked.passed !== checked.checks.every((check) => check.passed)
  )
    throw new ExperimentError('Verifier evidence did not match the candidate.');
  const next = { ...run, finalDigest: digest, verification: checked };
  await writeExperiment(project, next, run);
  return next;
}
