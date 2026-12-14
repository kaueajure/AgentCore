import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { TextDecoder } from 'node:util';
import { z } from 'zod';
import {
  probeSandbox,
  sandboxCommand,
} from '../dist/cli/experiment-runtime.js';
import { serveMcp } from '../dist/cli/mcp.js';
import { captureLimit, containsPath, sha256 } from '../dist/context/capture.js';
import { contextError } from '../dist/context/mcp-progress.js';
import { openContextAudit } from '../dist/context/vault.js';
import { sealNewPilotArtifacts } from '../dist/context/windows-acl.js';
import { readLocalFile } from '../dist/installation/files.js';
import { sources } from './managed-benchmark-sources.mjs';

const [root, workspace, vault, template, binary, source, mode, ...extra] =
  process.argv.slice(2);
const contract = sources[source];
const canonical = (path) =>
  path && isAbsolute(path) && realpathSync.native(path) === path;
if (
  extra.length ||
  !Object.hasOwn(sources, source) ||
  ![root, workspace, vault, template, binary].every(canonical) ||
  ![workspace, vault, template].every(
    (path) =>
      path !== root &&
      containsPath(root, path) &&
      lstatSync(path).isDirectory(),
  ) ||
  [workspace, vault].some(
    (path) => containsPath(path, template) || containsPath(template, path),
  ) ||
  !['identity', 'compact'].includes(mode)
)
  throw new Error('Invalid managed benchmark configuration.');

const name = 'agentcore_benchmark';
const connectionId = randomUUID();
const storage = openContextAudit(workspace, vault, connectionId, root);
const candidate = join(workspace, contract.candidate);
const calls = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('test') }),
  z.strictObject({ operation: z.literal('original'), runId: z.uuid() }),
]);
const captures = new Map();
let sequence = 0;
let listed = false;
let runs = 0;
const audit = (record) =>
  storage.audit({
    protocolVersion: 1,
    tool: name,
    connectionId,
    source,
    mode,
    sequence,
    timestamp: new Date().toISOString(),
    ...record,
  });
const save = (file, text) => {
  writeFileSync(file, text, { flag: 'wx', mode: 0o600, flush: true });
  sealNewPilotArtifacts(root, [file]);
};

function candidateSnapshot() {
  if (
    realpathSync.native(workspace) !== workspace ||
    realpathSync.native(candidate) !== candidate
  )
    throw new Error('Workspace or candidate redirected.');
  const snapshot = readLocalFile(candidate, 65536);
  if (!snapshot) throw new Error('Candidate unavailable.');
  return snapshot.bytes;
}

function run() {
  if (++runs > 4) throw new Error('Run limit reached.');
  if (![root, vault, template].every(canonical))
    throw new Error('Benchmark directories redirected.');
  const code = candidateSnapshot();
  const runId = randomUUID();
  audit({ event: 'run-started', runId, candidateDigest: sha256(code) });
  const stage = mkdtempSync(join(root, 'benchmark-stage-'));
  try {
    cpSync(template, stage, { recursive: true });
    const stagingCandidate = join(stage, contract.candidate);
    if (!canonical(stagingCandidate) || !readLocalFile(stagingCandidate, 65536))
      throw new Error('Template candidate redirected.');
    writeFileSync(stagingCandidate, code);
    const temp = join(stage, 'temp');
    mkdirSync(temp, { mode: 0o700 });
    probeSandbox(
      binary,
      stage,
      [join(vault, 'project.sha256')],
      [vault, workspace, template],
    );
    const command = contract.command(stage);
    const start = performance.now();
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) =>
        /^(SYSTEMROOT|WINDIR|SYSTEMDRIVE|PATH|COMSPEC|PATHEXT|LOCALAPPDATA|PROGRAMDATA|USERPROFILE|HOME)$/i.test(
          key,
        ),
      ),
    );
    const child = spawnSync(binary, sandboxCommand(stage, command), {
      cwd: stage,
      env: {
        ...env,
        TEMP: temp,
        TMP: temp,
        TMPDIR: temp,
        NODE_OPTIONS: '--preserve-symlinks --preserve-symlinks-main',
      },
      timeout: contract.timeout ?? 90_000,
      maxBuffer: captureLimit,
      killSignal: 'SIGKILL',
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (sha256(candidateSnapshot()) !== sha256(code))
      throw new Error('Candidate changed during run.');
    const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const termination =
      child.error?.code === 'ETIMEDOUT'
        ? 'timeout'
        : child.error?.code === 'ENOBUFS'
          ? 'output-limit'
          : child.error
            ? 'process-error'
            : child.signal
              ? 'signal'
              : 'exit';
    if (termination !== 'exit' || child.status === null)
      throw new Error(termination);
    const result = {
      schemaVersion: 1,
      source,
      runId,
      candidateDigest: sha256(code),
      termination,
      complete: true,
      exitCode: child.status,
      durationMs: performance.now() - start,
      stdout: decode.decode(child.stdout),
      stderr: decode.decode(child.stderr),
    };
    let artifacts;
    try {
      artifacts = contract.inspect(stage, result);
    } catch {
      artifacts = {};
      audit({ runId, event: 'source-evidence-unavailable' });
    }
    const full = JSON.stringify(result);
    if (Buffer.byteLength(full) > captureLimit)
      throw new Error('Capture too large.');
    const file = join(vault, `benchmark-${runId}.json`);
    save(file, full);
    const evidence = {};
    for (const [key, bytes] of Object.entries(artifacts)) {
      save(join(vault, `benchmark-${runId}-${key}.json`), bytes);
      evidence[key] = sha256(bytes);
    }
    captures.set(runId, { file, digest: sha256(full) });
    const view = contract.view(
      result,
      stage,
      Object.keys(evidence).length ? mode : 'identity',
    );
    return { full, result, ...view, evidence };
  } finally {
    rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}

function call(args) {
  if (++sequence > 16)
    return contextError('Managed benchmark call limit reached.');
  const parsed = calls.safeParse(args);
  if (!parsed.success) {
    audit({ event: 'invalid-request' });
    return contextError(
      'Expected a test or original operation for this benchmark.',
    );
  }
  const { operation } = parsed.data;
  try {
    let row;
    if (operation === 'test') row = run();
    else {
      const saved = captures.get(parsed.data.runId);
      const stored =
        saved &&
        canonical(saved.file) &&
        readLocalFile(saved.file, captureLimit);
      if (
        !stored ||
        sha256(stored.bytes) !== saved.digest ||
        contract.privateOriginal
      ) {
        audit({ operation, event: 'recovery-denied' });
        return contextError('Original unavailable through this connection.');
      }
      const full = stored.bytes.toString('utf8');
      row = {
        full,
        result: JSON.parse(full),
        text: full,
        strategy: 'identity',
        evidence: {},
      };
    }
    const { full, result, text, strategy, evidence, identityViewBytes } = row;
    const receipt = {
      connectionId,
      source,
      mode,
      sequence,
      operation,
      runId: result.runId,
      candidateDigest: result.candidateDigest,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      strategy,
      artifactDigests: evidence,
      originalContentDigest: sha256(full),
      outputContentDigest: sha256(text),
      originalContentBytes: Buffer.byteLength(full),
      outputContentBytes: Buffer.byteLength(text),
      ...(identityViewBytes === undefined ? {} : { identityViewBytes }),
    };
    audit(receipt);
    return {
      content: [{ type: 'text', text }],
      _meta: { 'agentcore/benchmark': receipt },
    };
  } catch (error) {
    const reason = [
      'timeout',
      'output-limit',
      'signal',
      'process-error',
    ].includes(error.message)
      ? error.message
      : 'verification-failed';
    audit({ operation, event: 'operation-failed', reason });
    return contextError(
      'Managed benchmark operation failed. Review the operator evidence.',
    );
  }
}

await serveMcp(
  process.stdin,
  (line) => process.stdout.write(line),
  {
    project: workspace,
    managedTool: {
      definition: {
        name,
        description: contract.description,
        inputSchema: {
          type: 'object',
          properties: {
            operation: { type: 'string', enum: ['test', 'original'] },
            runId: { type: 'string' },
          },
          required: ['operation'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false },
      },
      call,
      catalogServed() {
        if (listed) return;
        audit({ event: 'catalog-served' });
        listed = true;
      },
    },
  },
  '0.3.2',
);
