import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath, URL } from 'node:url';
import { captureLimit, sha256 } from '../dist/context/capture.js';
import {
  protectNewPilotDirectory,
  sealNewPilotArtifacts,
  verifyPilotAccess,
} from '../dist/context/windows-acl.js';
import { sandboxCommand } from '../dist/cli/experiment-runtime.js';
import { installedExecutable } from '../dist/installation/executable.js';
import { readLocalFile } from '../dist/installation/files.js';
import { sources } from './managed-benchmark-sources.mjs';
import { workflowEnvironment } from './workflow-lines.mjs';

const [source, ...extra] = process.argv.slice(2);
if (source === 'recover') {
  const [receipt, runId] = extra;
  assert.ok(
    extra.length === 2 &&
      receipt &&
      isAbsolute(receipt) &&
      basename(receipt) === 'preflight.json' &&
      realpathSync.native(receipt) === receipt &&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(runId ?? ''),
    'Expected recover ABSOLUTE_PREFLIGHT_RECEIPT RUN_ID.',
  );
  const root = dirname(receipt);
  verifyPilotAccess([root, receipt], true);
  const saved = readLocalFile(receipt, captureLimit);
  assert.ok(saved);
  const fixture = JSON.parse(saved.bytes);
  const record = fixture.results.find((row) => row.runId === runId);
  assert.ok(
    record &&
      ['baseline', 'reference-identity', 'reference-compact'].includes(
        record.label,
      ),
  );
  const vault = join(root, record.label + '-vault');
  const binding = join(vault, 'project.sha256');
  const file = join(vault, `benchmark-${runId}.json`);
  assert.equal(realpathSync.native(file), file);
  verifyPilotAccess([root, vault, binding, file], true);
  assert.equal(
    readLocalFile(binding, 65)?.bytes.toString('ascii'),
    sha256(join(root, record.label)),
  );
  const original = readLocalFile(file, captureLimit);
  assert.ok(
    original && sha256(original.bytes) === record.originalContentDigest,
  );
  const result = JSON.parse(original.bytes);
  assert.equal(result.runId, runId);
  assert.equal(result.source, fixture.source);
  assert.equal(result.candidateDigest, record.candidateDigest);
  await new Promise((done, fail) => {
    process.stdout.write(original.bytes, (error) =>
      error ? fail(error) : done(),
    );
  });
  process.exit();
}
assert.ok(
  Object.hasOwn(sources, source) && !extra.length,
  'Select one managed benchmark source.',
);
const contract = sources[source];
const repo = realpathSync.native(fileURLToPath(new URL('..', import.meta.url)));
const binary = realpathSync.native(installedExecutable('codex'));
const root = mkdtempSync(
  join(realpathSync.native(tmpdir()), 'AgentCore-benchmark-'),
);
protectNewPilotDirectory(root);

const directory = (name) => {
  const path = join(root, name);
  mkdirSync(path, { mode: 0o700 });
  sealNewPilotArtifacts(root, [path]);
  return path;
};
const template = directory('template');
const templateFiles =
  source === 'npm-pack-inventory-v1'
    ? ['package.json']
    : [
        'src',
        'tests',
        'package.json',
        'tsconfig.json',
        'tsconfig.build.json',
        'node_modules',
      ];
for (const path of templateFiles)
  cpSync(join(repo, path), join(template, path), { recursive: true });
if (source === 'npm-pack-inventory-v1') {
  assert.ok(
    process.env.npm_execpath,
    'Run npm run benchmark:managed -- npm-pack-inventory-v1.',
  );
  for (const path of [
    'dist',
    'README.md',
    'LICENSE',
    'CHANGELOG.md',
    'SECURITY.md',
    'scripts/check-native-pilot.mjs',
    'benchmarks/native/tasks.mjs',
    'benchmarks/native/pilot-lock.json',
  ]) {
    const target = join(template, path);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(repo, path), target, { recursive: true });
  }
  cpSync(
    dirname(dirname(realpathSync.native(process.env.npm_execpath))),
    join(template, 'npm-tool'),
    { recursive: true },
  );
  cpSync(
    join(repo, 'scripts', 'managed-npm-smoke.mjs'),
    join(template, 'managed-npm-smoke.mjs'),
  );
  mkdirSync(join(template, 'dependency-packs'));
  for (const dependency of ['commander', 'smol-toml', 'zod']) {
    execFileSync(
      process.execPath,
      [
        process.env.npm_execpath,
        'pack',
        join(repo, 'node_modules', dependency),
        '--ignore-scripts',
        '--offline',
        '--pack-destination',
        join(template, 'dependency-packs'),
      ],
      {
        cwd: template,
        stdio: 'pipe',
        timeout: 30_000,
        windowsHide: true,
      },
    );
  }
}

const original = readFileSync(join(template, contract.candidate));
const baseline = contract.baseline(original, repo);
assert.notEqual(sha256(baseline), sha256(original));

async function probe(
  label,
  mode,
  candidate,
  expected,
  otherRunId = randomUUID(),
) {
  const workspace = directory(label);
  const vault = directory(label + '-vault');
  const candidateFile = join(workspace, contract.candidate);
  mkdirSync(dirname(candidateFile), { recursive: true, mode: 0o700 });
  writeFileSync(candidateFile, candidate, { mode: 0o600 });
  const verification =
    contract.independent &&
    spawnSync(binary, sandboxCommand(workspace, contract.independent), {
      cwd: workspace,
      timeout: 30_000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      maxBuffer: 8192,
      env: {
        ...workflowEnvironment(),
        NODE_OPTIONS: '--preserve-symlinks --preserve-symlinks-main',
      },
    });
  if (verification) {
    assert.equal(
      verification.status,
      expected ? 0 : 1,
      'Independent verifier did not calibrate.',
    );
    assert.equal(
      verification.stdout.trim(),
      expected ? 'verified:pass' : 'verified:fail',
    );
  }
  const binding = join(vault, 'project.sha256');
  writeFileSync(binding, sha256(workspace), { flag: 'wx', mode: 0o600 });
  sealNewPilotArtifacts(root, [binding]);
  const child = spawn(
    process.execPath,
    [
      join(repo, 'scripts', 'managed-benchmark.mjs'),
      root,
      workspace,
      vault,
      template,
      binary,
      source,
      mode,
    ],
    { cwd: repo, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true },
  );
  const closed = once(child, 'close');
  closed.catch(() => {});
  child.stdin.on('error', () => {});
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  const timer = setTimeout(
    () => child.kill('SIGKILL'),
    (contract.timeout ?? 90_000) + 60_000,
  );
  let id = 0;
  const rpc = async (method, params = {}) => {
    child.stdin.write(
      JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n',
    );
    const { value } = await lines.next();
    assert.ok(value && value.length < 1024 * 1024);
    const reply = JSON.parse(value);
    assert.equal(reply.id, id);
    assert.ok(reply.result);
    return reply.result;
  };
  const call = (args) =>
    rpc('tools/call', { name: 'agentcore_benchmark', arguments: args });
  try {
    assert.equal(
      (await rpc('initialize', { protocolVersion: '2025-11-25' }))
        .protocolVersion,
      '2025-11-25',
    );
    assert.deepEqual(
      (await rpc('tools/list')).tools.map(({ name }) => name),
      ['agentcore_benchmark'],
    );
    assert.equal(
      (await call({ operation: 'test', command: 'untrusted' })).isError,
      true,
    );
    assert.equal(
      (await call({ operation: 'original', runId: otherRunId })).isError,
      true,
    );
    const reply = await call({ operation: 'test' });
    assert.ok(!reply.isError, JSON.stringify(reply));
    const receipt = reply._meta['agentcore/benchmark'];
    const output = reply.content[0].text;
    const delivered = JSON.parse(output);
    assert.equal(receipt.outputContentDigest, sha256(output));
    assert.equal(receipt.outputContentBytes, Buffer.byteLength(output));
    assert.equal(delivered.candidateDigest, sha256(candidate));
    const file = join(vault, `benchmark-${delivered.runId}.json`);
    const raw = readFileSync(file, 'utf8');
    assert.equal(receipt.originalContentDigest, sha256(raw));
    assert.equal(receipt.originalContentBytes, Buffer.byteLength(raw));
    const recovery = await call({
      operation: 'original',
      runId: delivered.runId,
    });
    if (contract.privateOriginal) assert.equal(recovery.isError, true);
    else {
      assert.equal(recovery.content[0].text, raw);
      assert.equal(
        recovery._meta['agentcore/benchmark'].outputContentDigest,
        receipt.originalContentDigest,
      );
    }
    const artifacts = Object.fromEntries(
      Object.entries(receipt.artifactDigests).map(([key, digest]) => {
        const bytes = readFileSync(
          join(vault, `benchmark-${delivered.runId}-${key}.json`),
        );
        assert.equal(sha256(bytes), digest);
        return [key, JSON.parse(bytes)];
      }),
    );
    assert.deepEqual(
      contract.verify(JSON.parse(raw), delivered, artifacts),
      JSON.parse(raw),
    );
    assert.equal(contract.accept(JSON.parse(raw), artifacts), expected);
    assert.equal(
      receipt.strategy === source,
      (expected || contract.compactBaseline === true) && mode === 'compact',
    );
    assert.equal(sha256(readFileSync(candidateFile)), receipt.candidateDigest);
    const [auditFile] = readdirSync(vault).filter((name) =>
      name.startsWith('audit-'),
    );
    const audit = readFileSync(join(vault, auditFile), 'utf8')
      .trimEnd()
      .split('\n')
      .map(JSON.parse);
    const sent = audit.find(
      (row) => row.runId === delivered.runId && row.operation === 'test',
    );
    assert.equal(sent.projectDigest, sha256(workspace));
    for (const [key, value] of Object.entries(receipt))
      assert.deepEqual(sent[key], value);
    if (!contract.privateOriginal) {
      writeFileSync(file, raw + ' ');
      assert.equal(
        (await call({ operation: 'original', runId: delivered.runId })).isError,
        true,
      );
      writeFileSync(file, raw);
    }
    return { label, ...receipt, exactRecovery: true };
  } finally {
    child.stdin.end();
    const [code] = await closed;
    clearTimeout(timer);
    assert.equal(code, 0);
  }
}

try {
  const initial = await probe('baseline', 'compact', baseline, false);
  const identity = await probe(
    'reference-identity',
    'identity',
    original,
    true,
    initial.runId,
  );
  const compact = await probe(
    'reference-compact',
    'compact',
    original,
    true,
    identity.runId,
  );
  const results = [initial, identity, compact];
  const receipt = join(root, 'preflight.json');
  writeFileSync(receipt, JSON.stringify({ source, results }, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
  sealNewPilotArtifacts(root, [receipt]);
  process.stdout.write(JSON.stringify({ receipt, results }, null, 2) + '\n');
} catch (error) {
  process.stderr.write(`Operator evidence: ${root}\n`);
  throw error;
}
