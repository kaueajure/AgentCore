import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { captureSchema, sha256 } from '../dist/context/capture.js';
import {
  compactVitestDots,
  restoreVitestDots,
} from '../dist/context/vitest-dot.js';
import {
  protectNewPilotDirectory,
  sealNewPilotArtifacts,
} from '../dist/context/windows-acl.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const captureCommand = fileURLToPath(
  new URL('./capture-context.mjs', import.meta.url),
);
const source = 'vitest-dot-v5';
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

const compact = compactVitestDots(capture);
const restored =
  typeof compact === 'string' ? compact : restoreVitestDots(compact);
assert.equal(restored, capture.stdout);
for (const control of [
  { exitCode: 1 },
  { stderr: 'Error: diagnostic\n    at example' },
  { complete: false },
  { source: 'unrecognized-reporter' },
]) {
  assert.equal(compactVitestDots({ ...capture, ...control }), capture.stdout);
}
assert.ok(capture.complete && capture.exitCode === 0);
const visible = stripVTControlCharacters(capture.stdout);
const summary = /^\s*Tests\s+(\d+) passed\s+\((\d+)\)\s*$/m.exec(visible);
assert.ok(summary && Number(summary[1]) > 0 && summary[1] === summary[2]);
const passedTests = Number(summary[1]);
const statusMarkers = visible
  .split(/\r?\n/)
  .filter((line) => /^\u00b7+$/.test(line))
  .reduce((n, line) => n + line.length, 0);
assert.equal(statusMarkers, passedTests);
const encoding = join(directory, 'vitest-dot-encoding.json');
const representation = JSON.stringify(compact);
writeFileSync(encoding, representation, { flag: 'wx', mode: 0o600 });
sealNewPilotArtifacts(directory, [encoding]);
process.stdout.write(
  JSON.stringify({
    capture: artifact,
    encoding,
    captureDigest: receipt.sha256,
    originalDigest: sha256(capture.stdout),
    compactDigest: sha256(representation),
    passedTests,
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
