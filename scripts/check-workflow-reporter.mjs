import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { captureSchema, sha256 } from '../dist/context/capture.js';
import {
  protectNewPilotDirectory,
  sealNewPilotArtifacts,
} from '../dist/context/windows-acl.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const captureCommand = fileURLToPath(
  new URL('./capture-context.mjs', import.meta.url),
);
const source = 'vitest-dot-v5';
const passedDot = '\u001b[33m\u001b[39m\u001b[32m\u00b7\u001b[39m';
const directory = mkdtempSync(join(tmpdir(), 'AgentCore-Workflow-Reporter-'));
protectNewPilotDirectory(directory);
const artifact = join(directory, 'vitest-dot.json');
const receipt = JSON.parse(
  execFileSync(
    process.execPath,
    [
      captureCommand,
      root,
      artifact,
      source,
      '90000',
      '--',
      process.execPath,
      join(root, 'node_modules', 'vitest', 'vitest.mjs'),
      'run',
      'tests/integration',
      '--reporter=dot',
    ],
    { encoding: 'utf8', timeout: 95000, windowsHide: true },
  ),
);
sealNewPilotArtifacts(directory, [artifact]);
const bytes = readFileSync(artifact);
assert.equal(sha256(bytes), receipt.sha256);
const capture = captureSchema.parse(JSON.parse(bytes.toString('utf8')));

// This probe recognizes only entire reporter success rows. Every other byte is literal.
function encode(result) {
  if (
    result.source !== source ||
    !result.complete ||
    result.exitCode !== 0 ||
    result.termination !== 'exit' ||
    result.stderr !== ''
  )
    return result.stdout;
  const lines = result.stdout.split(/(?<=\n)/);
  const compact = lines.map((line) => {
    const body = line.replace(/\r?\n$/, '');
    const count = body.length / passedDot.length;
    return Number.isInteger(count) &&
      count >= 16 &&
      body === passedDot.repeat(count)
      ? { passedDotCount: count, ending: line.slice(body.length) }
      : line;
  });
  return Buffer.byteLength(JSON.stringify(compact)) <
    Buffer.byteLength(JSON.stringify(result.stdout))
    ? compact
    : result.stdout;
}

const compact = encode(capture);
const restored =
  typeof compact === 'string'
    ? compact
    : compact
        .map((line) =>
          typeof line === 'string'
            ? line
            : passedDot.repeat(line.passedDotCount) + line.ending,
        )
        .join('');
assert.equal(restored, capture.stdout);
for (const control of [
  { exitCode: 1 },
  { stderr: 'Error: diagnostic\n    at example' },
  { complete: false },
  { source: 'unrecognized-reporter' },
]) {
  assert.equal(encode({ ...capture, ...control }), capture.stdout);
}
assert.ok(capture.complete && capture.exitCode === 0);
process.stdout.write(
  JSON.stringify({
    capture: artifact,
    captureDigest: receipt.sha256,
    stdoutBytes: receipt.stdoutBytes,
    stderrBytes: receipt.stderrBytes,
    identityJsonBytes: Buffer.byteLength(JSON.stringify(capture.stdout)),
    compactJsonBytes: Buffer.byteLength(JSON.stringify(compact)),
    transformedRows:
      typeof compact === 'string'
        ? []
        : compact.flatMap((line) =>
            typeof line === 'string' ? [] : [line.passedDotCount],
          ),
    exactRoundTrip: true,
  }) + '\n',
);
