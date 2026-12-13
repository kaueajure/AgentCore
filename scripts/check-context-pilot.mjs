import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { sha256 } from '../dist/context/capture.js';
import { probeSandbox } from '../dist/cli/experiment-runtime.js';

const root = mkdtempSync(
  join(realpathSync.native(tmpdir()), 'agentcore-context-'),
);
const project = join(root, 'project');
const captures = join(root, 'captures');
const plan = join(root, 'plan');
mkdirSync(project);
mkdirSync(captures, { mode: 0o700 });
const run = (script, args, timeout = 12000) =>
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
  const prepare = (digest) =>
    run('./prepare-context-pilot.mjs', [
      'sqlite-rollback',
      plan,
      file,
      digest,
      'gpt-6.2-sol',
      '2',
      'local-check',
    ]);
  assert.equal(prepare('0'.repeat(64)).status, 1);
  checked(prepare(collected.sha256));
  const planFile = join(plan, 'plan.json');
  const prepared = json(planFile);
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
