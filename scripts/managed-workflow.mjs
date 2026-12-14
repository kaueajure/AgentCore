import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { TextDecoder } from 'node:util';
import { z } from 'zod';
import { sandboxCommand } from '../dist/cli/experiment-runtime.js';
import { serveMcp } from '../dist/cli/mcp.js';
import { captureLimit, sha256 } from '../dist/context/capture.js';
import { contextError } from '../dist/context/mcp-progress.js';
import { openContextAudit } from '../dist/context/vault.js';
import { sealNewPilotArtifacts } from '../dist/context/windows-acl.js';
import { readLocalFile } from '../dist/installation/files.js';
import { workflowEnvironment, workflowTestArgs } from './workflow-lines.mjs';

const [root, workspace, vault, mode, binary, timeout, ...extra] =
  process.argv.slice(2);
const timeoutMs = Number(timeout);
if (
  extra.length ||
  ![root, workspace, vault, binary].every(
    (p) => p && isAbsolute(p) && realpathSync.native(p) === p,
  ) ||
  !['identity', 'progress'].includes(mode) ||
  !Number.isSafeInteger(timeoutMs) ||
  timeoutMs < 1_000 ||
  timeoutMs > 30_000
)
  throw new Error('Invalid managed workflow configuration.');

const name = 'agentcore_workflow';
const source = 'node-test-dot-v1';
const connectionId = randomUUID();
const storage = openContextAudit(workspace, vault, connectionId, root);
const candidate = join(workspace, 'solution.mjs');
const descriptor = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('test') }),
  z.strictObject({ operation: z.literal('original'), runId: z.uuid() }),
]);
let sequence = 0;
let runs = 0;
let listed = false;
const captures = new Map();

function trustedRun() {
  if (runs >= 4) throw new Error('Test run limit reached.');
  if (
    realpathSync.native(workspace) !== workspace ||
    !lstatSync(workspace).isDirectory() ||
    realpathSync.native(candidate) !== candidate
  )
    throw new Error('Invalid workspace or candidate.');
  const snapshot = readLocalFile(candidate, 65536);
  if (!snapshot) throw new Error('Candidate unavailable.');
  runs++;
  const start = performance.now();
  const child = spawnSync(
    binary,
    sandboxCommand(workspace, workflowTestArgs('workflow')),
    {
      cwd: workspace,
      env: workflowEnvironment(),
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      maxBuffer: 65536,
    },
  );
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
  const after =
    realpathSync.native(candidate) === candidate &&
    readLocalFile(candidate, 65536);
  if (!after || sha256(snapshot.bytes) !== sha256(after.bytes))
    throw new Error('Candidate changed during test execution.');
  // JSON carries UTF-8 diagnostics literally. Binary streams fail closed rather than silently losing bytes.
  const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const runId = randomUUID();
  const result = {
    protocolVersion: 1,
    source,
    runId,
    candidateDigest: sha256(snapshot.bytes),
    termination,
    complete: termination === 'exit' && child.status !== null,
    exitCode: child.status,
    signal: child.signal,
    durationMs: performance.now() - start,
    stdout: decode.decode(child.stdout ?? Buffer.alloc(0)),
    stderr: decode.decode(child.stderr ?? Buffer.alloc(0)),
  };
  const text = JSON.stringify(result);
  if (Buffer.byteLength(text) > captureLimit)
    throw new Error('Result exceeds storage limit.');
  const file = join(vault, `workflow-${runId}.json`);
  writeFileSync(file, text, { flag: 'wx', mode: 0o600, flush: true });
  sealNewPilotArtifacts(root, [file]);
  captures.set(runId, { file, digest: sha256(text) });
  return result;
}

function call(args) {
  if (++sequence > 12)
    return contextError('Managed workflow call limit reached.');
  const parsed = descriptor.safeParse(args);
  if (!parsed.success)
    return contextError(
      'Expected a test operation or an original view for a run ID.',
    );
  try {
    const { operation } = parsed.data;
    const original = operation === 'original';
    let result;
    if (!original) result = trustedRun();
    else {
      const saved = captures.get(parsed.data.runId);
      const stored = saved && readLocalFile(saved.file, captureLimit);
      if (!stored || sha256(stored.bytes) !== saved.digest)
        return contextError('Original unavailable for this connection.');
      result = JSON.parse(stored.bytes.toString('utf8'));
    }
    const full = JSON.stringify(result);
    const start = performance.now();
    const condensed =
      !original &&
      mode === 'progress' &&
      result.complete &&
      result.exitCode === 0 &&
      result.stderr === ''
        ? result.stdout.replace(
            /(^|\n)(\.{16,})(?=\r?\n|$)/g,
            (_, start, dots) => `${start}[${dots.length} passed]`,
          )
        : result.stdout;
    // A successful native dot report is an exact grammar. Unknown lines must never look like encoding markers.
    const filtered =
      condensed !== result.stdout &&
      /^\.+(?:\r?\n\.+)*\r?\n?$/.test(result.stdout) &&
      condensed.replace(/\[(\d+) passed\]/g, (_, count) =>
        '.'.repeat(Number(count)),
      ) === result.stdout;
    const text = filtered
      ? JSON.stringify({ ...result, stdout: condensed })
      : full;
    const evidence = {
      protocolVersion: 1,
      tool: name,
      connectionId,
      sequence,
      mode,
      operation,
      runId: result.runId,
      strategy: filtered ? 'node-test-dot-v1' : 'identity',
      candidateDigest: result.candidateDigest,
      exitCode: result.exitCode,
      termination: result.termination,
      originalContentDigest: sha256(full),
      outputContentDigest: sha256(text),
      originalContentBytes: Buffer.byteLength(full),
      outputContentBytes: Buffer.byteLength(text),
      processingMs: performance.now() - start,
      timestamp: new Date().toISOString(),
    };
    storage.audit(evidence);
    return {
      content: [{ type: 'text', text }],
      _meta: { 'agentcore/workflow': evidence },
    };
  } catch {
    storage.audit({
      tool: name,
      connectionId,
      sequence,
      mode,
      operation: parsed.data.operation,
      event: 'operation-failed',
      timestamp: new Date().toISOString(),
    });
    return contextError(
      'Managed workflow operation failed. Ask the operator to review the attempt.',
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
        description:
          'Run the pinned Node tests for this workspace. Use operation=original with a returned runId to recover exact output. In a compact stdout, [N passed] represents N consecutive passing dot-reporter markers.',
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
        storage.audit({
          tool: name,
          connectionId,
          mode,
          event: 'catalog-served',
          timestamp: new Date().toISOString(),
        });
        listed = true;
      },
    },
  },
  '0.3.2',
);
