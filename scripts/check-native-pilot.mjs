import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { URL } from 'node:url';
import { tasks } from '../benchmarks/native/tasks.mjs';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const lock = JSON.parse(
  readFileSync(
    new URL('../benchmarks/native/pilot-lock.json', import.meta.url),
    'utf8',
  ),
);
const suite = readFileSync(
  new URL('../benchmarks/native/tasks.mjs', import.meta.url),
);
assert.equal(
  sha256(suite),
  lock.suiteSha256,
  'Native pilot fixture has changed',
);

assert.deepEqual(
  tasks.map(({ id }) => id),
  lock.taskIds,
);

async function verify(task, source) {
  const solution = await import(
    'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
  );
  return task.checks.map((check) => {
    try {
      check.run(solution, { assert, DatabaseSync });
      return { id: check.id, kind: check.kind, passed: true };
    } catch (error) {
      if (!(error instanceof assert.AssertionError)) throw error;
      return { id: check.id, kind: check.kind, passed: false };
    }
  });
}

const write = (value) =>
  process.stdout.write(
    JSON.stringify({ schemaVersion: 1, ...value }, null, 2) + '\n',
  );
const [mode, id, target, ...extra] = process.argv.slice(2);
if (mode === undefined) {
  const results = [];
  for (const task of tasks) {
    const base = await verify(task, task.base);
    const reference = await verify(task, task.reference);
    assert(
      base.some((check) => check.kind === 'acceptance' && !check.passed),
      task.id,
    );
    assert(
      base
        .filter((check) => check.kind === 'regression')
        .every((check) => check.passed),
      task.id,
    );
    assert(
      reference.every((check) => check.passed),
      task.id,
    );
    results.push({ id: task.id, base, reference });
  }
  write({ mode: 'verifier-calibration', results });
} else {
  const task = tasks.find((item) => item.id === id);
  assert(
    task && target && !extra.length,
    'Expected --prepare TASK DIRECTORY or --verify TASK REVIEWED_FILE',
  );
  if (mode === '--prepare') {
    assert(
      lstatSync(target).isDirectory(),
      'Use a dedicated local task directory',
    );
    writeFileSync(join(target, 'solution.mjs'), task.base, { flag: 'wx' });
    write({
      mode: 'prepared',
      id,
      inputDigest: sha256(task.base),
      prompt: task.prompt,
    });
  } else {
    assert.equal(mode, '--verify');
    const metadata = lstatSync(target);
    assert(
      metadata.isFile() && metadata.nlink === 1 && metadata.size < 65536,
      'Expected a bounded, reviewed source file',
    );
    const source = readFileSync(target, 'utf8');
    const checks = await verify(task, source);
    const passed = checks.every((check) => check.passed);
    write({
      mode: 'candidate-verification',
      id,
      sourceDigest: sha256(source),
      passed,
      checks,
    });
    if (!passed) process.exitCode = 1;
  }
}
