import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import process from 'node:process';
import { sha256, captureLimit, containsPath } from '../dist/context/capture.js';
import {
  protectNewPilotDirectory,
  sealNewPilotArtifacts,
} from '../dist/context/windows-acl.js';

const repo = realpathSync.native(process.cwd());
const evidence = mkdtempSync(
  join(realpathSync.native(tmpdir()), 'AgentCore-workflow-sources-'),
);
protectNewPilotDirectory(evidence);
const npm = process.env.npm_execpath;
assert.ok(npm, 'Run npm run benchmark:workflow-sources.');
const capture = (source, args) => {
  const file = join(evidence, source + '.json');
  const receipt = JSON.parse(
    execFileSync(
      process.execPath,
      [
        'scripts/capture-context.mjs',
        repo,
        file,
        source,
        '120000',
        '--',
        process.execPath,
        ...args,
      ],
      {
        cwd: repo,
        encoding: 'utf8',
        timeout: 125000,
        maxBuffer: captureLimit,
        windowsHide: true,
      },
    ),
  );
  sealNewPilotArtifacts(evidence, [file]);
  const bytes = readFileSync(file);
  assert.equal(sha256(bytes), receipt.sha256);
  const value = JSON.parse(bytes);
  assert.ok(
    value.complete &&
      value.exitCode === 0 &&
      value.termination === 'exit' &&
      value.stderr === '',
  );
  return { ...value, captureDigest: receipt.sha256 };
};

/** Only explicitly approved whole line prefixes participate. The dictionary is retained locally. */
function probe(value, prefix) {
  const marker = '@:';
  assert.ok(!value.stdout.split('\n').some((line) => line.startsWith(marker)));
  const rows = value.stdout.split('\n');
  const replacements = rows.filter((line) => line.startsWith(prefix)).length;
  assert.ok(replacements > 1);
  const body = rows
    .map((line) =>
      line.startsWith(prefix) ? marker + line.slice(prefix.length) : line,
    )
    .join('\n');
  const compact = JSON.stringify({ version: 1, prefix, body });
  const recovered = body
    .split('\n')
    .map((line) =>
      line.startsWith(marker) ? prefix + line.slice(marker.length) : line,
    )
    .join('\n');
  assert.equal(recovered, value.stdout);
  const originalBytes = Buffer.byteLength(JSON.stringify(value.stdout));
  const compactBytes = Buffer.byteLength(compact);
  assert.ok(compactBytes < originalBytes);
  const file = join(evidence, `${value.source}-encoding.json`);
  writeFileSync(file, compact, { flag: 'wx', mode: 0o600 });
  sealNewPilotArtifacts(evidence, [file]);
  return {
    captureDigest: value.captureDigest,
    originalDigest: sha256(value.stdout),
    compactDigest: sha256(compact),
    originalBytes,
    compactBytes,
    replacements,
    durationMs: value.durationMs,
  };
}

const vitest = JSON.parse(
  execFileSync(process.execPath, ['scripts/check-workflow-reporter.mjs'], {
    cwd: repo,
    encoding: 'utf8',
    timeout: 120000,
    windowsHide: true,
  }),
);
assert.ok(vitest.exactRoundTrip && vitest.transformedRows.length > 0);

const out = join(evidence, 'build');
const compile = capture('typescript-emits-v1', [
  'node_modules/typescript/bin/tsc',
  '-p',
  'tsconfig.build.json',
  '--outDir',
  out,
  '--listEmittedFiles',
]);
const emitted = compile.stdout.trimEnd().split(/\r?\n/);
assert.ok(
  emitted.length >= 2 && emitted.every((line) => line.startsWith('TSFILE: ')),
);
assert.ok(
  emitted.every((line) => {
    const path = resolve(line.slice('TSFILE: '.length));
    return containsPath(out, path) && path !== out && existsSync(path);
  }),
);
assert.ok(
  existsSync(join(out, 'index.d.ts')) && existsSync(join(out, 'cli', 'bin.js')),
);
const compilePrefix =
  'TSFILE: ' + emitted[0].slice('TSFILE: '.length).slice(0, out.length + 1);

const tarballs = join(evidence, 'packages');
mkdirSync(tarballs, { mode: 0o700 });
sealNewPilotArtifacts(evidence, [tarballs]);
const packed = capture('npm-pack-inventory-v1', [
  npm,
  'pack',
  '--json',
  '--ignore-scripts',
  '--pack-destination',
  tarballs,
]);
const [metadata] = JSON.parse(packed.stdout);
const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
assert.equal(metadata.version, manifest.version);
assert.equal(metadata.filename, basename(metadata.filename));
assert.ok(existsSync(join(tarballs, metadata.filename)));
const tarball = readFileSync(join(tarballs, metadata.filename));
assert.equal(tarball.length, metadata.size);
assert.equal(
  'sha512-' + createHash('sha512').update(tarball).digest('base64'),
  metadata.integrity,
);
assert.equal(metadata.entryCount, metadata.files.length);
const names = new Set(metadata.files.map((file) => file.path));
for (const name of [
  manifest.bin.agentcore,
  'dist/index.d.ts',
  'package.json',
  'README.md',
  'LICENSE',
])
  assert.ok(names.has(name));
assert.ok(
  [...names].every(
    (path) =>
      !path.split('/').includes('..') &&
      !path.startsWith('/') &&
      !path.includes('\\'),
  ),
);
const packagePrefix = packed.stdout
  .split('\n')
  .find((line) => /^\s*"path": "dist\//.test(line))
  ?.match(/^\s*"path": "dist\//)?.[0];
assert.ok(packagePrefix);

process.stdout.write(
  JSON.stringify(
    {
      evidence,
      vitest,
      compiler: { ...probe(compile, compilePrefix), emitted: emitted.length },
      packaging: { ...probe(packed, packagePrefix), entries: names.size },
    },
    null,
    2,
  ) + '\n',
);
