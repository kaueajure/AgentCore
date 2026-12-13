import assert from 'node:assert/strict';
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
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { sha256 } from '../dist/context/capture.js';
import {
  observeCodexProcess,
  probeSandbox,
} from '../dist/cli/experiment-runtime.js';
import {
  protectNewPilotDirectory,
  verifyPilotAccess,
} from '../dist/context/windows-acl.js';
import './check-context-evidence.mjs';
import {
  launchProtocol,
  launchState,
  updateLaunchReservation,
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
const run = (script, args, timeout = 30000) =>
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
  const prepare = (digest, modality = '--semantic', sourceFile = file) =>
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
  checked(prepare(collected.sha256));
  const planFile = join(plan, 'plan.json');
  const prepared = json(planFile);
  assert.equal(prepared.modality, 'mcp-semantic');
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
  const first = prepared.attempts[0];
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
    ...(codex ? json(join(plan, 'preflight.json')) : {}),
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
    'unknown',
  );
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
  writeFileSync(markerFile, JSON.stringify(marker));
  const recover = () =>
    run('./run-context-pilot.mjs', [
      'recover',
      planFile,
      codex ?? process.execPath,
      modeName,
    ]);
  assert.match(recover().stderr, /runner is still active/);
  const ended = spawnSync(process.execPath, ['-e', ''], {
    timeout: 10000,
    windowsHide: true,
  });
  assert.equal(ended.status, 0);
  marker.runnerPid = ended.pid;
  writeFileSync(markerFile, JSON.stringify(marker));
  writeFileSync(
    join(first.vault, 'launch.json'),
    JSON.stringify({ id: marker.id, state: 'launching' }),
  );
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
    writeFileSync(
      join(first.vault, 'child.json'),
      JSON.stringify({ id: marker.id, pid: child.pid }),
    );
    assert.match(recover().stderr, /Codex child is still active/);
  } finally {
    child.kill('SIGKILL');
    await childClosed;
  }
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
  if (codex) {
    const verification = run('./run-context-pilot.mjs', [
      'verify',
      planFile,
      codex,
      modeName,
      '--reviewed-candidate',
    ]);
    assert.equal(verification.status, 1, verification.stderr);
    assert.match(verification.stdout, /Independent verification failed/);
    const verdict = json(join(first.vault, 'verification.json'));
    assert.equal(verdict.performed, true);
    assert.equal(verdict.acceptancePassed, false);
    assert.equal(verdict.regressionsPassed, true);
    const [, fixed, missing] = prepared.attempts;
    writeFileSync(
      join(fixed.workspace, 'solution.mjs'),
      tasks.find(({ id }) => id === 'sqlite-rollback').reference,
    );
    unlinkSync(join(missing.workspace, 'solution.mjs'));
    for (const attempt of [fixed, missing]) {
      const name = `${attempt.block}-${attempt.mode}`;
      writeFileSync(
        join(attempt.vault, 'started.json'),
        JSON.stringify({ ...marker, attempt: name, id: name }),
      );
      checked(
        run('./run-context-pilot.mjs', ['recover', planFile, codex, name]),
      );
      const result = json(join(attempt.vault, 'result.json'));
      const present = attempt === fixed;
      assert.equal(result.candidateExists, present);
      const checkedCandidate = run('./run-context-pilot.mjs', [
        'verify',
        planFile,
        codex,
        name,
        '--reviewed-candidate',
      ]);
      if (present) {
        assert.equal(result.candidateChanged, true);
        assert.match(
          checked(checkedCandidate),
          /Independent verification passed/,
        );
        assert.equal(
          json(join(attempt.vault, 'verification.json')).passed,
          true,
        );
      } else {
        assert.equal(result.candidateChanged, 'unknown');
        assert.match(checkedCandidate.stderr, /candidate is unavailable/);
        assert.equal(
          existsSync(join(attempt.vault, 'verification.json')),
          false,
        );
      }
    }
  }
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
