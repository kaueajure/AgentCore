import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { sha256 } from '../dist/context/capture.js';
import {
  observeCodexProcess,
  probeSandbox,
} from '../dist/cli/experiment-runtime.js';
import {
  protectNewPilotDirectory,
  sealNewPilotArtifacts,
  verifyPilotAccess,
} from '../dist/context/windows-acl.js';
import './check-context-evidence.mjs';
import './check-workflow-test-verdict.mjs';
import {
  launchProtocol,
  launchHost,
  launchState,
  recoveryBlockReason,
  updateLaunchReservation,
  administrativeProof,
} from './context-pilot-launch.mjs';
import { tasks } from '../benchmarks/native/tasks.mjs';

const root = mkdtempSync(
  join(realpathSync.native(tmpdir()), 'agentcore-context-'),
);
const project = join(root, 'project');
const captures = join(root, 'captures');
const plan = join(root, 'plan');
mkdirSync(project);
mkdirSync(captures, { mode: 0o700 });
const run = (script, args, timeout = 75_000) =>
  spawnSync(
    process.execPath,
    [fileURLToPath(new URL(script, import.meta.url)), ...args],
    { encoding: 'utf8', timeout, windowsHide: true },
  );
const runCapture = (file, code, timeout = '5000', binary = process.execPath) =>
  run('./capture-context.mjs', [
    project,
    file,
    'build-progress-v1',
    timeout,
    '--',
    binary,
    '-e',
    code,
    'literal; & | text',
  ]);
const checked = (result) => {
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const syntheticRunnerPid = 2147483000;
const launchModule = new URL('./context-pilot-launch.mjs', import.meta.url)
  .href;
const runnerModule = new URL('./run-context-pilot.mjs', import.meta.url).href;
const recoverFixture = (args, syntheticChildPid = null) =>
  spawnSync(
    process.execPath,
    [
      '--experimental-test-module-mocks',
      '--input-type=module',
      '-e',
      `import { mock } from 'node:test';
      import * as launch from ${JSON.stringify(launchModule)};
      const probe = pid => pid === ${syntheticRunnerPid} || pid === ${JSON.stringify(syntheticChildPid)}
        ? 'ended' : launch.processState(pid);
      mock.module(${JSON.stringify(launchModule)}, { namedExports: {
        ...launch, launchState: (start, journal) => launch.launchState(start, journal, probe)
      }});
      process.argv.splice(1, 0, 'run-context-pilot');
      await import(${JSON.stringify(runnerModule)});`,
      '--',
      ...args,
    ],
    { encoding: 'utf8', timeout: 75_000, windowsHide: true },
  );

try {
  process.env.AGENTCORE_CAPTURE_TEST_SECRET = 'fixture-only';
  const file = join(captures, 'approved.json');
  const output =
    '[progress] compile\r\n'.repeat(12) + '[progress] finalize\r\n';
  const collected = JSON.parse(
    checked(
      runCapture(
        file,
        `if (process.argv[1] !== 'literal; & | text' || process.env.AGENTCORE_CAPTURE_TEST_SECRET) process.exit(7); process.stdout.write(${JSON.stringify(output)})`,
      ),
    ),
  );
  assert.equal(collected.approval, 'review-required');
  assert.equal(collected.sha256, sha256(readFileSync(file)));
  assert.equal(json(file).stdout, output);
  assert.equal(json(file).complete, true);
  assert.equal(runCapture(file, 'process.stdout.write("changed")').status, 1);
  assert.equal(json(file).stdout, output);
  const failed = join(captures, 'failed.json');
  checked(
    runCapture(
      failed,
      `process.stderr.write('Error: test failed\\n at test (src/file.js:1:2)\\n'); process.exitCode = 7`,
    ),
  );
  assert.equal(json(failed).exitCode, 7);
  assert.equal(json(failed).complete, true);
  assert.match(json(failed).stderr, /src\/file.js:1:2/);
  const timeout = join(captures, 'timeout.json');
  checked(runCapture(timeout, 'setInterval(() => {}, 100)', '120'));
  assert.equal(json(timeout).complete, false);
  assert.equal(json(timeout).termination, 'timeout');
  const rejected = join(captures, 'rejected.json');
  assert.equal(
    runCapture(rejected, 'process.stdout.write("x".repeat(300000))').status,
    1,
  );
  assert.equal(
    runCapture(rejected, 'process.stdout.write(Buffer.from([255]))').status,
    1,
  );
  assert.equal(
    runCapture(rejected, '', '5000', join(root, 'missing.exe')).status,
    1,
  );
  assert.equal(existsSync(rejected), false);
  assert.equal(runCapture(join(project, 'capture.json'), '').status, 1);
  const prepare = (
    digest,
    modality = '--semantic-v2-default',
    sourceFile = file,
  ) =>
    run('./prepare-context-pilot.mjs', [
      modality,
      'sqlite-rollback',
      plan,
      sourceFile,
      digest,
      'gpt-6.2-sol',
      '2',
      'local-check',
    ]);
  assert.equal(prepare('0'.repeat(64)).status, 1);
  assert.match(
    prepare(collected.sha256, '--real-workflow').stderr,
    /Real Workflow Pilot unavailable/,
  );
  const preparedOutput = checked(prepare(collected.sha256));
  for (const line of preparedOutput.split(/\r?\n/))
    if (/^owner-normalized object\[\d+\] token-default$/.test(line))
      process.stdout.write(line + '\n');
  const planFile = join(plan, 'plan.json');
  const prepared = json(planFile);
  const writeJournal = (file, value) => {
    writeFileSync(file, JSON.stringify(value));
    sealNewPilotArtifacts(plan, [file]);
  };
  assert.equal(prepared.modality, 'mcp-semantic');
  assert.equal(prepared.semanticContract, 'progress-v2');
  assert.equal(prepared.promptVariant, 'default-first-v1');
  const prompt = readFileSync(join(plan, 'prompt.txt'), 'utf8');
  assert.match(
    prompt,
    /Request view=original only if the default response is missing information/,
  );
  assert.equal(sha256(prompt), prepared.promptDigest);
  assert.equal(prepared.efficiencyScope, 'unavailable');
  assert.equal(prepared.attempts.length, 4);
  assert.notEqual(prepared.attempts[0].mode, prepared.attempts[2].mode);
  for (const attempt of prepared.attempts) {
    assert.deepEqual(readdirSync(attempt.workspace), ['solution.mjs']);
    assert.equal(sha256(readFileSync(attempt.capture)), collected.sha256);
    assert.equal(
      sha256(readFileSync(join(attempt.workspace, 'solution.mjs'))),
      prepared.inputDigest,
    );
  }
  const [first] = prepared.attempts;
  const progressAttempt = prepared.attempts.find(
    ({ mode }) => mode === 'progress',
  );
  assert.ok(progressAttempt);
  const request = (id, method, params) =>
    JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
  const replies = checked(
    spawnSync(progressAttempt.server.command, progressAttempt.server.args, {
      input:
        request(1, 'initialize', { protocolVersion: '2025-11-25' }) +
        request(2, 'tools/list', {}) +
        request(3, 'tools/call', {
          name: 'agentcore_read_progress',
          arguments: { projectRoot: progressAttempt.workspace },
        }) +
        request(4, 'tools/call', {
          name: 'agentcore_read_progress',
          arguments: {
            projectRoot: progressAttempt.workspace,
            view: 'original',
          },
        }),
      encoding: 'utf8',
      timeout: 30000,
      maxBuffer: 262144,
      windowsHide: true,
    }),
  )
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).result);
  assert.ok(
    replies[1].tools.some(({ name }) => name === 'agentcore_read_progress'),
  );
  assert.equal(
    replies[2]._meta['agentcore/context'].originalDigest,
    collected.sha256,
  );
  const compact = replies[2].content[0].text;
  const original = replies[3].content[0].text;
  assert.match(
    JSON.parse(compact).stdout,
    /^\[progress\] compile \| total=12\r?\n\[progress\] finalize\r?\n$/,
  );
  assert.equal(original, JSON.stringify(json(file)));
  assert.ok(Buffer.byteLength(compact) < Buffer.byteLength(original));
  const audit = readdirSync(progressAttempt.vault).find((name) =>
    /^audit-.*\.jsonl$/.test(name),
  );
  assert.ok(audit);
  verifyPilotAccess([plan, join(progressAttempt.vault, audit)], true);
  const [catalog, delivered, recoveredAudit] = readFileSync(
    join(progressAttempt.vault, audit),
    'utf8',
  )
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(catalog.strategy, 'progress-v2');
  assert.equal(delivered.outputContentDigest, sha256(compact));
  assert.equal(recoveredAudit.outputContentDigest, sha256(original));
  const workflowDirectory = join(root, 'workflow');
  const workflow = JSON.parse(
    checked(
      run('./capture-workflow-pilot.mjs', [
        'sqlite-rollback',
        first.workspace,
        workflowDirectory,
      ]),
    ),
  );
  assert.equal(workflow.modality, 'real-workflow');
  assert.equal(workflow.initialDigest, prepared.inputDigest);
  assert.deepEqual(
    workflow.checks.map(({ passed }) => passed),
    [false, true],
  );
  assert.match(
    prepare(
      workflow.captureDigest,
      '--real-workflow',
      join(workflowDirectory, 'workflow.json'),
    ).stderr,
    /acceptance and regression diagnostics/,
  );
  assert.match(
    prepare(
      workflow.captureDigest,
      '--semantic',
      join(workflowDirectory, 'workflow.json'),
    ).stderr,
    /does not qualify for progress filtering/,
  );
  if (process.platform === 'win32') {
    const powershell = join(
      process.env.SystemRoot,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    const tokenDiffers =
      checked(
        spawnSync(
          powershell,
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            '$id = [Security.Principal.WindowsIdentity]::GetCurrent(); [Console]::Write($id.Owner.Value -ne $id.User.Value)',
          ],
          { encoding: 'utf8', timeout: 10000 },
        ),
      ).trim() === 'True';
    const fresh = join(plan, 'owner-fixture');
    mkdirSync(fresh);
    if (tokenDiffers) {
      assert.throws(
        () => verifyPilotAccess([plan, fresh], true),
        /verify-owner for object\[1\] \(token-default/,
      );
    }
    sealNewPilotArtifacts(plan, [fresh], true);
    verifyPilotAccess([plan, fresh], true);
    const alias = join(plan, 'redirected-fixture');
    symlinkSync(fresh, alias, 'junction');
    assert.throws(
      () => sealNewPilotArtifacts(plan, [alias]),
      /Invalid protected location for object\[1\]/,
    );
    const privateDirectory = join(root, 'windows-acl');
    mkdirSync(privateDirectory);
    protectNewPilotDirectory(privateDirectory);
    verifyPilotAccess([privateDirectory], true);
    const icacls = join(process.env.SystemRoot, 'System32', 'icacls.exe');
    checked(
      spawnSync(icacls, [privateDirectory, '/grant', '*S-1-1-0:(OI)(CI)R'], {
        encoding: 'utf8',
        timeout: 10000,
        windowsHide: true,
      }),
    );
    assert.throws(
      () => verifyPilotAccess([privateDirectory], true),
      /verify-access-rules/,
    );
    assert.throws(
      () => sealNewPilotArtifacts(plan, [privateDirectory]),
      /Invalid protected location/,
    );
    const inherited = join(root, 'windows-inherited');
    mkdirSync(inherited);
    protectNewPilotDirectory(inherited);
    checked(
      spawnSync(icacls, [inherited, '/inheritance:e'], {
        encoding: 'utf8',
        timeout: 10000,
      }),
    );
    assert.throws(
      () => verifyPilotAccess([inherited], true),
      /verify-inheritance/,
    );
    assert.throws(
      () => protectNewPilotDirectory(join(root, 'private-nonexistent-path')),
      (error) =>
        /inspect-new-root.*ItemNotFoundException.*HRESULT/.test(
          error.message,
        ) && !error.message.includes('private-nonexistent-path'),
    );
  }
  const codex = process.argv[2];
  if (codex) {
    const [{ workspace }] = prepared.attempts;
    assert.throws(
      () => probeSandbox(codex, workspace, [join(workspace, 'solution.mjs')]),
      /could not confirm workspace writes and denial/,
    );
    process.stdout.write(
      checked(
        run('./run-context-pilot.mjs', ['preflight', planFile, codex], 120000),
      ),
    );
  }
  const modeName = `${first.block}-${first.mode}`;
  const markerFile = join(first.vault, 'started.json');
  const marker = {
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    inputDigest: prepared.inputDigest,
    verifierDigest: sha256(
      readFileSync(new URL('./check-native-pilot.mjs', import.meta.url)),
    ),
    taskSuiteDigest: sha256(
      readFileSync(new URL('../benchmarks/native/tasks.mjs', import.meta.url)),
    ),
    attempt: modeName,
    id: 'interrupted-fixture',
    planDigest: sha256(readFileSync(planFile)),
    runnerPid: process.pid,
    launchProtocol,
  };
  const lock = join(root, 'launch.sqlite');
  updateLaunchReservation(lock, marker.id, true);
  assert.throws(
    () => updateLaunchReservation(lock, 'other-plan', true),
    /Another pilot/,
  );
  updateLaunchReservation(lock, 'other-plan', false);
  assert.throws(
    () => updateLaunchReservation(lock, 'other-plan', true),
    /Another pilot/,
  );
  const pendingOnly = launchState(marker, {}, () => 'ended');
  assert.equal(pendingOnly.launch, 'pending');
  assert.equal(recoveryBlockReason(pendingOnly), null);
  assert.match(
    recoveryBlockReason(launchState(marker, {}, () => 'occupied')),
    /runner is still active/,
  );
  assert.match(
    recoveryBlockReason(launchState(marker, {}, () => 'unknown')),
    /runner is still active/,
  );
  assert.match(
    recoveryBlockReason({ runner: 'ended', launch: 'unknown' }),
    /launch state is unknown/,
  );
  assert.equal(
    launchState({ ...marker, launchProtocol: undefined }, {}, () => 'ended')
      .launch,
    'unknown',
  );
  assert.equal(
    launchState(
      marker,
      { child: { id: 'different-id', pid: 5 } },
      () => 'ended',
    ).launch,
    'inconsistent',
  );
  const intent = {
    id: marker.id,
    state: 'launching',
    ...launchHost(basename(process.execPath)),
  };
  const childRecord = { id: marker.id, pid: process.pid + 100 };
  assert.equal(
    launchState(marker, { intent }, () => 'ended').launch,
    'unknown',
  );
  assert.equal(
    launchState(marker, { intent, child: childRecord }, (pid) =>
      pid === childRecord.pid ? 'started' : 'ended',
    ).launch,
    'started',
  );
  assert.equal(
    launchState(marker, { intent, child: childRecord }, () => 'ended').launch,
    'ended',
  );
  assert.equal(
    launchState(
      marker,
      { intent, child: childRecord, closed: { id: marker.id, ended: true } },
      (pid) => (pid === childRecord.pid ? 'started' : 'ended'),
    ).launch,
    'ended',
  );
  assert.equal(
    administrativeProof(intent, { runner: 'ended', launch: 'started' }),
    null,
  );
  assert.equal(
    administrativeProof(intent, { runner: 'ended', launch: 'unknown' }),
    null,
  );
  if (process.platform === 'win32') {
    const unusedImage = launchHost('agentcore-no-process-fixture-72963.exe');
    assert.equal(
      administrativeProof(unusedImage, { runner: 'ended', launch: 'unknown' }),
      'windows-executable-absent-after-runner-exit',
    );
  } else if (intent.bootIdentity) {
    assert.equal(
      administrativeProof(
        { ...intent, bootIdentity: '00000000-0000-0000-0000-000000000000' },
        { runner: 'ended', launch: 'unknown' },
      ),
      'different-local-boot',
    );
  }
  const concurrentLock = join(root, 'concurrent.sqlite');
  const claim = (id) => {
    const worker = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import {updateLaunchReservation} from ${JSON.stringify(launchModule)}; updateLaunchReservation(process.argv[1], process.argv[2], true);`,
        concurrentLock,
        id,
      ],
      { stdio: 'ignore', windowsHide: true },
    );
    return once(worker, 'close').then(([status]) => ({ status, id }));
  };
  const claims = await Promise.all([
    claim('plan-a-attempt'),
    claim('plan-b-attempt'),
  ]);
  assert.deepEqual(claims.map(({ status }) => status).sort(), [0, 1]);
  const winner = claims.find(({ status }) => status === 0).id;
  updateLaunchReservation(concurrentLock, 'wrong-owner', false);
  assert.equal(
    updateLaunchReservation(concurrentLock, winner, 'inspect'),
    true,
  );
  updateLaunchReservation(concurrentLock, winner, false);
  const noPrompt = observeCodexProcess(
    process.execPath,
    ['-e', 'process.stdin.resume()'],
    project,
    'fixture prompt',
    5000,
    false,
    () => {
      throw new Error('fixture journal failure');
    },
  );
  await assert.rejects(noPrompt.evidence, /before supplying the prompt/);
  await noPrompt.closed;
  writeJournal(markerFile, marker);
  const recoveryArgs = [
    'recover',
    planFile,
    codex ?? process.execPath,
    modeName,
  ];
  assert.match(
    run('./run-context-pilot.mjs', recoveryArgs).stderr,
    /runner is still active/,
  );
  marker.runnerPid = syntheticRunnerPid;
  const syntheticChildPid = syntheticRunnerPid - 1;
  const recover = () => recoverFixture(recoveryArgs, syntheticChildPid);
  writeJournal(markerFile, marker);
  writeJournal(join(first.vault, 'launch.json'), {
    id: marker.id,
    state: 'launching',
  });
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    windowsHide: true,
  });
  const childClosed = once(child, 'close');
  try {
    assert.match(recover().stderr, /Codex launch state is unknown/);
    assert.equal(existsSync(join(first.vault, 'result.json')), false);
    assert.throws(
      () => updateLaunchReservation(lock, 'other-plan', true),
      /Another pilot/,
    );
    writeJournal(join(first.vault, 'child.json'), {
      id: marker.id,
      pid: child.pid,
    });
    assert.match(recover().stderr, /Codex child is still active/);
  } finally {
    child.kill('SIGKILL');
    await childClosed;
  }
  writeJournal(join(first.vault, 'child.json'), {
    id: marker.id,
    pid: syntheticChildPid,
  });
  checked(recover());
  updateLaunchReservation(lock, marker.id, false);
  updateLaunchReservation(lock, 'other-plan', true);
  updateLaunchReservation(lock, 'other-plan', false);
  assert.deepEqual(json(markerFile), marker);
  const recovered = JSON.parse(
    checked(
      run('./run-context-pilot.mjs', [
        'show',
        planFile,
        codex ?? process.execPath,
        modeName,
      ]),
    ),
  );
  assert.equal(recovered.state, 'interrupted');
  assert.equal(recovered.states.runnerCompleted, false);
  assert.equal(recovered.states.modelCompleted, 'unknown');
  assert.equal(recovered.launchState, 'ended');
  assert.equal(recovered.states.candidateExists, true);
  assert.equal(recovered.states.candidateChanged, false);
  assert.equal(recovered.finalDigest, prepared.inputDigest);
  assert.equal(recovered.experimentalEligibility.eligible, false);
  assert.match(checked(recover()), /Kept the existing terminal record/);
  {
    const native = process.execPath;
    const verify = (attempt) =>
      run('./run-context-pilot.mjs', [
        'verify',
        planFile,
        native,
        attempt,
        '--reviewed-candidate',
      ]);
    const verification = run('./run-context-pilot.mjs', [
      'verify',
      planFile,
      native,
      modeName,
      '--reviewed-candidate',
    ]);
    assert.equal(verification.status, 1, verification.stderr);
    assert.match(verification.stdout, /Independent verification failed/);
    const verdict = json(join(first.vault, 'verification.json'));
    assert.equal(verdict.performed, true);
    assert.equal(verdict.acceptancePassed, false);
    assert.equal(verdict.regressionsPassed, true);
    assert.match(verify(modeName).stderr, /already has an independent verdict/);
    assert.deepEqual(json(join(first.vault, 'verification.json')), verdict);
    const [, fixed, rejected, missing] = prepared.attempts;
    writeFileSync(
      join(fixed.workspace, 'solution.mjs'),
      tasks.find(({ id }) => id === 'sqlite-rollback').reference,
    );
    const rejectedFile = join(rejected.workspace, 'solution.mjs');
    const rejectedSource =
      readFileSync(rejectedFile, 'utf8') +
      '\n// Modified without fixing rollback.\n';
    writeFileSync(rejectedFile, rejectedSource);
    unlinkSync(join(missing.workspace, 'solution.mjs'));
    for (const attempt of [fixed, rejected, missing]) {
      const name = `${attempt.block}-${attempt.mode}`;
      writeJournal(join(attempt.vault, 'started.json'), {
        ...marker,
        attempt: name,
        id: name,
      });
      const stagedFailure = join(
        attempt.vault,
        'result-12345678-1234-1234-1234-123456789abc.tmp',
      );
      if (attempt === fixed) {
        writeJournal(join(attempt.vault, 'launch.json'), {
          id: name,
          state: 'launching',
        });
        writeJournal(join(attempt.vault, 'closed.json'), {
          id: name,
          ended: true,
        });
        writeJournal(stagedFailure, { unpublished: true });
      }
      checked(recoverFixture(['recover', planFile, native, name]));
      const result = json(join(attempt.vault, 'result.json'));
      const present = attempt !== missing;
      assert.equal(result.candidateExists, present);
      if (attempt === fixed) {
        assert.equal(result.launchState, 'ended');
        assert.equal(json(stagedFailure).unpublished, true);
        writeJournal(join(attempt.vault, 'verification.json'), verdict);
        assert.match(
          run('./run-context-pilot.mjs', ['show', planFile, native, name])
            .stderr,
          /verdict does not match/,
        );
        unlinkSync(join(attempt.vault, 'verification.json'));
        assert.equal(result.candidateChanged, true);
        assert.match(checked(verify(name)), /Independent verification passed/);
        assert.equal(
          json(join(attempt.vault, 'verification.json')).passed,
          true,
        );
      } else if (attempt === rejected) {
        assert.equal(result.candidateChanged, true);
        writeFileSync(
          rejectedFile,
          rejectedSource + '\n// Unrecorded change.\n',
        );
        assert.match(verify(name).stderr, /differs from the recorded result/);
        writeFileSync(rejectedFile, rejectedSource);
        const outcome = verify(name);
        assert.equal(outcome.status, 1);
        assert.match(outcome.stdout, /Independent verification failed/);
        assert.equal(
          json(join(attempt.vault, 'verification.json')).acceptancePassed,
          false,
        );
        assert.deepEqual(json(join(attempt.vault, 'result.json')), result);
      } else {
        assert.equal(result.candidateChanged, 'unknown');
        assert.match(verify(name).stderr, /candidate is unavailable/);
        assert.equal(
          existsSync(join(attempt.vault, 'verification.json')),
          false,
        );
      }
    }
  }
  const failingPlan = join(root, 'verifier-failure');
  checked(
    run('./prepare-context-pilot.mjs', [
      '--semantic',
      'sqlite-rollback',
      failingPlan,
      file,
      collected.sha256,
      'gpt-6.2-sol',
      '2',
      'verifier-failure',
    ]),
  );
  const failingPlanFile = join(failingPlan, 'plan.json');
  const [failureAttempt] = json(failingPlanFile).attempts;
  const failingName = basename(failureAttempt.workspace);
  writeFileSync(
    join(failureAttempt.workspace, 'solution.mjs'),
    'throw new Error("test fixture runtime failure");\n',
  );
  const failingMarker = join(failureAttempt.vault, 'started.json');
  writeFileSync(
    failingMarker,
    JSON.stringify({
      ...marker,
      id: 'verifier-failure-fixture',
      attempt: failingName,
      planDigest: sha256(readFileSync(failingPlanFile)),
    }),
  );
  sealNewPilotArtifacts(failingPlan, [failingMarker]);
  checked(
    recoverFixture(['recover', failingPlanFile, process.execPath, failingName]),
  );
  const verifierFailure = run('./run-context-pilot.mjs', [
    'verify',
    failingPlanFile,
    process.execPath,
    failingName,
    '--reviewed-candidate',
  ]);
  assert.match(
    verifierFailure.stderr,
    /verifier did not produce a valid result/,
  );
  assert.equal(
    existsSync(join(failureAttempt.vault, 'verification.json')),
    false,
  );
  const resultFile = join(first.vault, 'result.json');
  const staged = join(
    first.vault,
    'result-12345678-1234-1234-1234-123456789abc.tmp',
  );
  const contents = readFileSync(resultFile);
  linkSync(resultFile, staged);
  assert.match(checked(recover()), /Restored the published terminal record/);
  assert.equal(existsSync(staged), false);
  assert.deepEqual(readFileSync(resultFile), contents);
  assert.equal(
    run('./run-context-pilot.mjs', [
      'run',
      planFile,
      process.execPath,
      '1-identity',
    ]).status,
    1,
  );
  process.stdout.write(
    'Command capture, approval, paired workspace layout and live authorization gate passed.\n',
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
