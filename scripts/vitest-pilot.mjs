import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { sha256, containsPath, captureLimit } from '../dist/context/capture.js';
import { reconcileBenchmark } from '../dist/context/benchmark-delivery.js';
import {
  forensicChain,
  forensicCoverage,
  verifyForensicArtifact,
} from '../dist/context/forensic-chain.js';
import { installedExecutable } from '../dist/installation/executable.js';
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
  isolatedArguments,
  launchExperiment,
  probeCodexExecArguments,
  probeSandbox,
  sandboxCommand,
} from '../dist/cli/experiment-runtime.js';
import {
  pilotReservation,
  launchHost,
  launchProtocol,
  launchState,
  recoveryBlockReason,
} from './context-pilot-launch.mjs';
import {
  workflowCandidate,
  workflowEnvironment,
  workflowTestArgs,
} from './workflow-lines.mjs';
import { passesWorkflowCheck } from './workflow-test-verdict.mjs';
import { sources } from './managed-benchmark-sources.mjs';
import { readCodexQuota } from './vitest-pilot-quota.mjs';

const repo = realpathSync.native(fileURLToPath(new URL('..', import.meta.url)));
const server = join(repo, 'scripts', 'managed-benchmark.mjs');
const model = 'gpt-6.2-sol';
const commit = '735298ac30378598133f0e4e1c471b2059b92ecd';
const timeoutMs = 480_000;
const modes = ['identity', 'compact'];
const source = 'vitest-dot-v5';
const contract = sources[source];
const fixture = 'benchmarks/managed/lines.baseline.txt';
const publicFiles = [
  'tests/unit/lines.test.ts',
  'tests/unit/input.test.ts',
  'tests/unit/progress.test.ts',
];
const prompt = [
  'Investigate and fix the CRLF byte-limit regression in src/cli/lines.ts.',
  'Inspect the related tests before changing the implementation. Preserve existing behavior for the other cases.',
  'Use the agentcore_benchmark MCP tool with operation test before and after your edit. Use original only if the test response is insufficient.',
  'Change only src/cli/lines.ts.',
  'Return only a JSON object as your final response, with no Markdown. Use exactly baselineFailed and finalPassed as integer counts from the baseline and final test results.',
].join('\n');
const [operation, target, parameter, confirmation, ...extra] =
  process.argv.slice(2);
assert.ok(!extra.length && target && isAbsolute(target));
assert.ok(['audit', 'prepare', 'run', 'show', 'recover'].includes(operation));

const read = (path, limit = 2 * 1024 * 1024) => {
  assert.equal(realpathSync.native(path), path, 'Unexpected artifact path.');
  const file = readLocalFile(path, limit);
  assert.ok(file, 'Artifact unavailable.');
  return file.bytes;
};
const digest = (path, limit) => sha256(read(path, limit));
const json = (path) => JSON.parse(read(path));
const log = (value) =>
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
const put = (root, path, body) => {
  writeFileSync(path, body, { flag: 'wx', mode: 0o600, flush: true });
  sealNewPilotArtifacts(root, [path]);
};
const store = (root, path, value) =>
  put(root, path, JSON.stringify(value) + '\n');
const auditRows = (vault) =>
  readdirSync(vault)
    .filter((file) => /^audit-[\da-f-]+\.jsonl$/.test(file))
    .flatMap((file) =>
      read(join(vault, file), 256 * 1024)
        .toString('utf8')
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line)),
    );
const candidate = (dir) => join(dir, contract.candidate);
const auditPreflight = (receipt) => {
  assert.equal(realpathSync.native(receipt), receipt);
  assert.equal(basename(receipt), 'preflight.json');
  const root = dirname(receipt);
  verifyPilotAccess([root, receipt], true);
  const report = json(receipt);
  assert.equal(report.source, source);
  assert.deepEqual(
    report.results.map(({ label }) => label),
    ['baseline', 'reference-identity', 'reference-compact'],
  );
  for (const entry of report.results) {
    assert.match(entry.runId, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
    const workspace = join(root, entry.label);
    const vault = join(root, entry.label + '-vault');
    const file = join(vault, `benchmark-${entry.runId}.json`);
    const statuses = join(vault, `benchmark-${entry.runId}-test-status.json`);
    const binding = join(vault, 'project.sha256');
    verifyPilotAccess([root, vault, file, statuses, binding], true);
    assert.equal(read(binding).toString('ascii'), sha256(workspace));
    assert.equal(digest(candidate(workspace)), entry.candidateDigest);
    assert.equal(digest(file), entry.originalContentDigest);
    assert.equal(digest(statuses), entry.artifactDigests['test-status']);
    const raw = json(file);
    assert.equal(raw.runId, entry.runId);
    const view = contract.view(raw, workspace, entry.mode);
    assert.equal(sha256(view.text), entry.outputContentDigest);
    const rows = auditRows(vault);
    const sent = rows.find(
      (row) => row.operation === 'test' && row.runId === entry.runId,
    );
    const recovered = rows.find(
      (row) =>
        row.operation === 'original' &&
        row.runId === entry.runId &&
        row.outputContentDigest,
    );
    assert.equal(sent?.outputContentDigest, entry.outputContentDigest);
    assert.equal(recovered?.outputContentDigest, entry.originalContentDigest);
    assert.equal(sent?.projectDigest, sha256(workspace));
    assert.equal(
      contract.accept(raw, { 'test-status': json(statuses) }),
      entry.label !== 'baseline',
    );
  }
  return { receiptDigest: digest(receipt), results: report.results };
};

if (operation === 'audit') {
  assert.ok(!parameter && !confirmation);
  log(auditPreflight(target));
} else {
  await pilot();
}

async function pilot() {
  const root = target;
  const binary = realpathSync.native(installedExecutable('codex'));
  const vaultRoot = join(root, 'vault');
  const location = (mode) => {
    const directory = mode === 'identity' ? 'arm-a' : 'arm-b';
    return {
      workspace: join(root, directory),
      vault: join(vaultRoot, directory),
    };
  };
  const serverConfig = (mode) => {
    const { workspace, vault } = location(mode);
    return Object.entries({
      command: process.execPath,
      args: [server, root, workspace, vault, template, binary, source, mode],
      enabled_tools: ['agentcore_benchmark'],
      default_tools_approval_mode: 'approve',
      required: true,
      startup_timeout_sec: 60,
      tool_timeout_sec: 150,
    }).flatMap(([key, value]) => [
      '-c',
      `mcp_servers.agentcore.${key}=${JSON.stringify(value)}`,
    ]);
  };
  const template = join(root, 'template');
  const planPath = join(root, 'plan.json');
  const protectedDirs = [
    template,
    ...modes.map((mode) => location(mode).vault),
  ];
  const files = [planPath, server];
  const runtime = codexDiagnostics(binary);
  const manifest = () => ({
    commit: execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repo,
      encoding: 'utf8',
    }).trim(),
    node: process.version,
    os: process.platform,
    arch: process.arch,
    runtime: runtime.version,
    binary: digest(binary, 512 * 1024 * 1024),
    settings: sha256(JSON.stringify(isolatedArguments())),
    files: Object.fromEntries(
      [
        'scripts/vitest-pilot.mjs',
        'scripts/vitest-pilot-quota.mjs',
        'scripts/managed-benchmark.mjs',
        'scripts/managed-benchmark-sources.mjs',
        'scripts/workflow-lines.mjs',
        'scripts/workflow-test-verdict.mjs',
        'scripts/context-pilot-launch.mjs',
        'package-lock.json',
        fixture,
        ...readdirSync(join(repo, 'dist'), { recursive: true })
          .filter((name) => name.endsWith('.js'))
          .sort()
          .map((name) => join('dist', name)),
      ].map((name) => [name, digest(join(repo, name))]),
    ),
  });
  const tree = (directory) =>
    sha256(
      JSON.stringify(
        readdirSync(directory, { withFileTypes: true, recursive: true })
          .filter((entry) => !entry.isDirectory())
          .map((entry) => {
            assert.ok(
              entry.isFile() || entry.isSymbolicLink(),
              'Unsupported template entry.',
            );
            const path = join(entry.parentPath, entry.name);
            return [
              path.slice(directory.length + 1),
              entry.isSymbolicLink()
                ? ['link', readlinkSync(path)]
                : ['file', sha256(readFileSync(path))],
            ];
          })
          .sort(([a], [b]) => a.localeCompare(b)),
      ),
    );
  const inputs = (workspace) => {
    const expected = [contract.candidate, ...publicFiles].sort();
    const entries = readdirSync(workspace, {
      withFileTypes: true,
      recursive: true,
    })
      .filter((entry) => !entry.isDirectory())
      .map((entry) =>
        join(entry.parentPath, entry.name)
          .slice(workspace.length + 1)
          .replaceAll('\\', '/'),
      )
      .sort();
    assert.deepEqual(entries, expected, 'Unexpected workspace files.');
    return Object.fromEntries(
      [contract.candidate, ...publicFiles].map((file) => [
        file,
        digest(join(workspace, file)),
      ]),
    );
  };
  const temp = () => {
    const dir = mkdtempSync(join(root, 'verification-'));
    sealNewPilotArtifacts(root, [dir]);
    return dir;
  };
  const verify = (bytes) => {
    const directory = temp();
    try {
      probeSandbox(binary, directory, files, [
        ...protectedDirs,
        ...modes.map((mode) => location(mode).workspace),
      ]);
      put(
        root,
        join(directory, 'solution.mjs'),
        workflowCandidate(bytes.toString('utf8')),
      );
      return ['acceptance', 'regression'].map((kind) => {
        const outcome = spawnSync(
          binary,
          sandboxCommand(directory, workflowTestArgs(kind)),
          {
            cwd: directory,
            env: workflowEnvironment(),
            timeout: 30_000,
            windowsHide: true,
            encoding: 'utf8',
            maxBuffer: 65536,
            stdio: ['ignore', 'pipe', 'pipe'],
          },
        );
        return {
          kind,
          passed: passesWorkflowCheck(kind, outcome),
          exitCode: outcome.status,
        };
      });
    } finally {
      assert.equal(dirname(realpathSync.native(directory)), root);
      rmSync(directory, { recursive: true });
    }
  };
  const checkIsolation = (mode) => {
    const { workspace, vault } = location(mode);
    probeCodexExecArguments(binary, workspace, model, serverConfig(mode));
    assert.equal(
      read(join(vault, 'project.sha256')).toString('ascii'),
      sha256(workspace),
    );
    verifyPilotAccess(
      [root, workspace, vault, join(vault, 'project.sha256')],
      true,
    );
    probeSandbox(binary, workspace, files, [
      ...protectedDirs,
      location(modes.find((other) => other !== mode)).workspace,
    ]);
  };

  if (operation === 'prepare') {
    assert.ok(parameter && isAbsolute(parameter) && !confirmation);
    assert.ok(!containsPath(repo, root) && !containsPath(root, repo));
    assert.equal(realpathSync.native(dirname(root)), dirname(root));
    assert.equal(manifest().commit, commit);
    const preflight = auditPreflight(parameter);
    assert.ok(runtime.chatgpt);
    requireAvailableModel(model, codexModels(binary));
    const account = await readCodexQuota(binary, repo);
    mkdirSync(root, { mode: 0o700 });
    protectNewPilotDirectory(root);
    mkdirSync(vaultRoot, { mode: 0o700 });
    sealNewPilotArtifacts(root, [vaultRoot]);
    mkdirSync(template, { mode: 0o700 });
    sealNewPilotArtifacts(root, [template]);
    for (const file of [
      'src',
      'tests',
      'package.json',
      'tsconfig.json',
      'tsconfig.build.json',
      'node_modules',
    ])
      cpSync(join(repo, file), join(template, file), {
        recursive: true,
        verbatimSymlinks: true,
      });
    const broken = read(join(repo, fixture));
    const fixed = read(join(repo, contract.candidate));
    assert.equal(preflight.results[0].candidateDigest, sha256(broken));
    assert.equal(preflight.results[2].candidateDigest, sha256(fixed));
    assert.equal(digest(candidate(template)), sha256(fixed));
    for (const mode of modes) {
      const { workspace, vault } = location(mode);
      mkdirSync(join(workspace, 'src', 'cli'), {
        recursive: true,
        mode: 0o700,
      });
      mkdirSync(join(workspace, 'tests', 'unit'), {
        recursive: true,
        mode: 0o700,
      });
      mkdirSync(vault, { mode: 0o700 });
      sealNewPilotArtifacts(root, [workspace, vault]);
      put(root, candidate(workspace), broken);
      for (const file of publicFiles) {
        assert.equal(digest(join(template, file)), digest(join(repo, file)));
        put(root, join(workspace, file), read(join(repo, file)));
      }
      put(root, join(vault, 'project.sha256'), sha256(workspace));
    }
    assert.deepEqual(
      inputs(location('identity').workspace),
      inputs(location('compact').workspace),
    );
    const calibration = { broken: verify(broken), reference: verify(fixed) };
    assert.deepEqual(
      calibration.broken.map(({ passed, exitCode }) => [passed, exitCode]),
      [
        [false, 1],
        [true, 0],
      ],
    );
    assert.ok(calibration.reference.every(({ passed }) => passed));
    store(root, planPath, {
      source,
      model,
      timeoutMs,
      modes,
      prompt,
      promptDigest: sha256(prompt),
      initialDigest: sha256(broken),
      inputs: inputs(location('identity').workspace),
      manifest: manifest(),
      templateDigest: tree(template),
      preflight,
      calibration,
      account,
      estimatedInputTokens: [160000, 260000],
    });
    for (const mode of modes) checkIsolation(mode);
    const planDigest = digest(planPath);
    store(root, join(root, 'admission.json'), {
      planDigest,
      sandbox: 'passed',
      cliArguments: 'passed',
      modes,
    });
    log({
      plan: planPath,
      planDigest,
      account,
      calibration,
      estimatedInputTokens: [160000, 260000],
    });
    return;
  }

  const plan = json(planPath);
  const planDigest = digest(planPath);
  const admission = json(join(root, 'admission.json'));
  assert.equal(admission.planDigest, planDigest);
  assert.equal(admission.sandbox, 'passed');
  if (operation === 'show') {
    assert.ok(!parameter && !confirmation);
    const results = modes.map((mode) => {
      const { workspace, vault } = location(mode);
      const artifacts = readdirSync(vault);
      if (artifacts.includes('interrupted.json'))
        return json(join(vault, 'interrupted.json'));
      if (!artifacts.includes('result.json'))
        return { mode, state: 'pending-or-interrupted' };
      const result = json(join(vault, 'result.json'));
      assert.equal(result.planDigest, planDigest);
      if (result.finalDigest !== null)
        assert.equal(result.finalDigest, digest(candidate(workspace)));
      assert.ok(
        verifyForensicArtifact(
          read(join(vault, 'trace.json')),
          {
            attemptId: result.id,
            planDigest,
            workspaceDigest: sha256(workspace),
          },
          result.traceDigest,
          sha256(JSON.stringify(result.audit)),
        ),
      );
      return result;
    });
    log({ planDigest, results });
    return;
  }

  if (operation === 'recover') {
    assert.ok(modes.includes(parameter) && !confirmation);
    const { vault } = location(parameter);
    const files = readdirSync(vault);
    assert.ok(
      !files.includes('result.json') && !files.includes('interrupted.json'),
    );
    const marker = json(join(vault, 'started.json'));
    assert.equal(marker.planDigest, planDigest);
    assert.equal(marker.mode, parameter);
    const pending = (file) =>
      files.includes(file) ? json(join(vault, file)) : undefined;
    const blocked = recoveryBlockReason(
      launchState(marker, {
        intent: pending('launch.json'),
        child: pending('child.json'),
        closed: pending('closed.json'),
      }),
    );
    assert.ok(blocked === null, blocked);
    pilotReservation(marker.id, false);
    const result = {
      id: marker.id,
      planDigest,
      mode: parameter,
      state: 'interrupted',
    };
    store(root, join(vault, 'interrupted.json'), result);
    log(result);
    return;
  }

  assert.equal(parameter, planDigest, 'Provide the authorized plan digest.');
  assert.equal(
    confirmation,
    '--authorize-included-only',
    'Explicit authorization and confirmation of zero purchased credits and disabled automatic reload are required.',
  );
  assert.equal(admission.cliArguments, 'passed');
  assert.equal(realpathSync.native(root), root);
  assert.deepEqual(plan.manifest, manifest());
  assert.equal(plan.templateDigest, tree(template));
  assert.deepEqual(plan.modes, modes);
  assert.equal(plan.source, source);
  assert.equal(plan.model, model);
  assert.equal(plan.timeoutMs, timeoutMs);
  assert.equal(plan.prompt, prompt);
  assert.ok(runtime.chatgpt);
  requireAvailableModel(model, codexModels(binary));
  for (const mode of modes) {
    const { workspace, vault } = location(mode);
    assert.deepEqual(inputs(workspace), plan.inputs);
    assert.deepEqual(readdirSync(vault), ['project.sha256']);
    checkIsolation(mode);
  }
  const quota = await readCodexQuota(binary, repo);
  assert.ok(
    quota.eligible,
    'Included quota or no-credit status could not be confirmed.',
  );
  store(root, join(root, 'pair-started.json'), { planDigest, quota });
  let pairSucceeded = true;
  for (const mode of modes) {
    const account = await readCodexQuota(binary, repo);
    assert.ok(
      account.eligible,
      'Included quota no longer confirmed. No further attempt started.',
    );
    const { workspace, vault } = location(mode);
    const id = randomUUID();
    const keep = (name, value) =>
      store(root, join(vault, name + '.json'), value);
    const scope = {
      attemptId: id,
      planDigest,
      workspaceDigest: sha256(workspace),
    };
    const started = Date.now();
    keep('started', {
      mode,
      id,
      planDigest,
      account,
      runnerPid: process.pid,
      launchProtocol,
    });
    pilotReservation(id, true);
    keep('launch', { id, state: 'launching', ...launchHost(basename(binary)) });
    const launched = launchExperiment(
      binary,
      workspace,
      model,
      prompt,
      timeoutMs,
      serverConfig(mode),
      true,
      (pid) => keep('child', { id, pid }),
      true,
    );
    let evidence;
    try {
      evidence = await launched.evidence;
    } catch {
      evidence = { exitCode: null, observerFailed: true };
    } finally {
      launched.stop();
      await launched.closed;
      keep('closed', { id, ended: true });
      pilotReservation(id, false);
    }
    const elapsedMs = Date.now() - started;
    const { forensics, ...observation } = evidence;
    const rows = forensics?.rows ?? [];
    let audit = [];
    let auditInvalid = false;
    try {
      audit = auditRows(vault);
    } catch {
      auditInvalid = true;
    }
    const coverage = forensicCoverage({
      collected: Boolean(forensics),
      dropped: forensics?.dropped ?? 0,
      discardedInput: forensics?.coverage.discardedInput ?? 0,
      protocolFailures: forensics?.coverage.protocolFailures ?? 0,
      transportFailures: forensics?.coverage.transportFailures ?? 0,
      terminalObserved: Boolean(observation.diagnostics?.modelFinished),
      stderrTruncated: observation.stderr?.truncated ?? false,
    });
    keep(
      'trace',
      forensicChain(scope, [
        ...rows,
        {
          event: 'runner.closed',
          auditDigest: sha256(JSON.stringify(audit)),
          exitCode: observation.exitCode,
        },
      ]),
    );
    let finalDigest = null;
    let checks = [];
    let verificationFailed = false;
    try {
      const current = inputs(workspace);
      finalDigest = current[contract.candidate];
      assert.ok(
        publicFiles.every((file) => current[file] === plan.inputs[file]),
      );
      const bytes = read(candidate(workspace), 65536);
      checks = verify(bytes);
      assert.equal(digest(candidate(workspace)), finalDigest);
    } catch {
      verificationFailed = true;
    }
    let facts;
    try {
      const tests = audit.filter(
        (row) => row.operation === 'test' && row.outputContentDigest,
      );
      assert.ok(
        tests.length >= 2 &&
          tests[0].candidateDigest === plan.initialDigest &&
          tests.at(-1).candidateDigest === finalDigest,
      );
      const statuses = (row) => {
        assert.match(
          row.runId,
          /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/,
        );
        const file = join(vault, `benchmark-${row.runId}-test-status.json`);
        assert.equal(digest(file), row.artifactDigests['test-status']);
        const original = join(vault, `benchmark-${row.runId}.json`);
        assert.equal(digest(original, captureLimit), row.originalContentDigest);
        return json(file);
      };
      facts = {
        baselineFailed: statuses(tests[0]).filter(
          ({ status }) => status === 'failed',
        ).length,
        finalPassed: statuses(tests.at(-1)).filter(
          ({ status }) => status === 'passed',
        ).length,
      };
    } catch {
      facts = null;
    }
    const delivery = reconcileBenchmark(
      audit,
      rows,
      { ...scope, mode, initialDigest: plan.initialDigest, finalDigest },
      facts,
    );
    const success =
      delivery.taskSequence &&
      delivery.interpretation &&
      checks.length === 2 &&
      checks.every(({ passed }) => passed) &&
      observation.process?.started === true &&
      observation.progress?.turnStarted === true &&
      observation.exitCode === 0 &&
      coverage === 'projection-complete' &&
      !auditInvalid &&
      !verificationFailed;
    keep('result', {
      id,
      mode,
      planDigest,
      finalDigest,
      requestedModel: model,
      reportedModel: null,
      codexVersion: runtime.version,
      elapsedMs,
      traceDigest: digest(join(vault, 'trace.json')),
      observation,
      incidents: forensics?.incidents ?? [],
      coverage,
      audit,
      auditInvalid,
      delivery,
      checks,
      verificationFailed,
      success,
      alternateOutputAccess: 'unverified',
    });
    pairSucceeded &&= success;
    log({ id, mode, success, delivery, checks });
  }
  if (!pairSucceeded) process.exitCode = 1;
}
