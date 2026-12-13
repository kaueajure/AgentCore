import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { serveMcp } from '../../src/cli/mcp.js';
import { createProgressReader } from '../../src/context/mcp-progress.js';
import type { ContextMode } from '../../src/context/mcp-progress.js';
import { sha256 } from '../../src/context/capture.js';

type Capture = {
  schemaVersion: number;
  source: string;
  complete: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
};
const progress =
  '[progress] compile\r\n'.repeat(12) + '[progress] finalize\r\n';
const original = {
  schemaVersion: 1,
  source: 'build-progress-v1',
  complete: true,
  exitCode: 0,
  stdout: progress,
  stderr: '',
};
const tool = 'agentcore_read_progress';
const request = (id: number, method: string, params?: object) =>
  JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
const init = request(1, 'initialize', { protocolVersion: '2025-11-25' });
const call = (id: number, projectRoot: string, view?: string) =>
  request(id, 'tools/call', { name: tool, arguments: { projectRoot, view } });

async function fixture(test: (root: string, file: string) => Promise<void>) {
  const parent = realpathSync.native(tmpdir());
  const root = mkdtempSync(join(parent, 'agentcore progress '));
  try {
    const file = join(root, 'capture.json');
    writeFileSync(file, JSON.stringify(original));
    await test(root, file);
  } finally {
    expect(dirname(root)).toBe(parent);
    rmSync(root, { recursive: true, force: true });
  }
}

async function exchange(
  root: string,
  file: string | undefined,
  mode: ContextMode,
  requests: string[],
) {
  const lines: string[] = [];
  await serveMcp(
    Readable.from([init, ...requests]),
    (line) => lines.push(line),
    {
      project: root,
      dataDir: root,
      ...(file ? { contextResult: file, contextMode: mode } : {}),
    },
    '0.3.2',
  );
  return lines.slice(1).map((line) => JSON.parse(line).result);
}

it('uses the same tool and response shape for both modes and returns an exact original on request', () =>
  fixture(async (root, file) => {
    const bytes = readFileSync(file);
    const [catalog, baseline] = await exchange(root, file, 'identity', [
      request(2, 'tools/list'),
      call(3, root),
    ]);
    const [otherCatalog, treatment, recovery] = await exchange(
      root,
      file,
      'progress',
      [request(2, 'tools/list'), call(3, root), call(4, root, 'original')],
    );
    expect(catalog).toEqual(otherCatalog);
    expect(JSON.parse(baseline.content[0].text)).toEqual(original);
    expect(JSON.parse(treatment.content[0].text)).toEqual({
      ...original,
      stdout:
        '[progress] compile (repeated 12 times)\r\n[progress] finalize\r\n',
    });

    expect(recovery.content).toEqual(baseline.content);
    const evidence = treatment._meta['agentcore/context'];
    expect(evidence).toMatchObject({
      decision: 'filtered',
      originalBytes: Buffer.byteLength(progress),
      outputContentBytes: Buffer.byteLength(treatment.content[0].text),
    });
    expect(evidence.connectionId).toBe(
      recovery._meta['agentcore/context'].connectionId,
    );
    expect(evidence.connectionId).not.toBe(
      baseline._meta['agentcore/context'].connectionId,
    );
    expect(readFileSync(file)).toEqual(bytes);
  }));

it('rejects a stale digest and an envelope above the transport limit', () =>
  fixture(async (root, file) => {
    const read = createProgressReader(root, file, 'progress', '0'.repeat(64));
    expect(read({ projectRoot: root })).toMatchObject({ isError: true });
    writeFileSync(
      file,
      JSON.stringify({ ...original, stdout: 'x'.repeat(256 * 1024) }),
    );
    const [response] = await exchange(root, file, 'progress', [call(2, root)]);
    expect(response.isError).toBe(true);
  }));

it.each<[string, Partial<Capture>]>([
  ['large stdout', { stdout: '[progress] compile\n'.repeat(4000) }],
  ['failed command', { exitCode: 1 }],
  ['unknown exit', { exitCode: null }],
  ['incomplete capture', { complete: false }],
  [
    'conflicting lines',
    { stdout: progress + 'WARNING: conflicting compilation results\n' },
  ],
  ['protected content', { stdout: progress + 'protected content\n' }],
  ['stderr', { stderr: 'warning\n' }],
  [
    'stack trace and file paths',
    { stdout: progress + 'Error: test failed\n    at fn (src/build.js:4:7)\n' },
  ],
  ['insufficient reduction', { stdout: '[progress] compile\n' }],
  ['other source', { source: 'other-tool-v1' }],
])('passes through %s without removing information', (_, values) =>
  fixture(async (root, file) => {
    const input = { ...original, ...values };
    writeFileSync(file, JSON.stringify(input));
    const [result] = await exchange(root, file, 'progress', [call(2, root)]);
    expect(JSON.parse(result.content[0].text)).toEqual(input);
    expect(result._meta['agentcore/context'].decision).toBe('pass-through');
  }),
);

it('isolates projects, rejects redirected and missing captures, and leaves unconfigured MCP unchanged', () =>
  fixture(async (root, file) => {
    const project = join(root, 'project');
    mkdirSync(project);
    const [ordinary] = await exchange(root, undefined, 'progress', [
      request(2, 'tools/list'),
    ]);
    expect(ordinary.tools.map(({ name }: { name: string }) => name)).toEqual([
      'agentcore_summary',
    ]);
    const [mismatch] = await exchange(root, file, 'progress', [
      call(2, project),
    ]);
    expect(mismatch.isError).toBe(true);
    const [escaped] = await exchange(project, file, 'progress', [
      call(2, project),
    ]);
    expect(escaped.isError).toBe(true);
    renameSync(file, `${file}.saved`);
    const [missing] = await exchange(root, file, 'progress', [call(2, root)]);
    expect(missing.isError).toBe(true);
    writeFileSync(file, '{truncated');
    const [malformed] = await exchange(root, file, 'progress', [call(2, root)]);
    expect(malformed.isError).toBe(true);
  }));

it('requires approval and project binding, audits recovery, and rejects tampering on reconnect', () =>
  fixture(async (parent) => {
    const root = join(parent, 'workspace');
    const foreign = join(parent, 'foreign');
    const vault = join(parent, 'vault');
    mkdirSync(root);
    mkdirSync(foreign);
    mkdirSync(vault, { mode: 0o700 });
    writeFileSync(join(vault, 'project.sha256'), sha256(root));
    const file = join(vault, 'approved.json');
    const bytes = JSON.stringify(original);
    const digest = sha256(bytes);
    writeFileSync(file, bytes);
    const reader = () =>
      createProgressReader(root, 'approved.json', 'progress', digest, vault);
    const first = reader();
    const args = { projectRoot: root };
    expect(
      createProgressReader(
        root,
        'approved.json',
        'progress',
        undefined,
        vault,
      )(args),
    ).toMatchObject({ isError: true });
    expect(
      createProgressReader(
        foreign,
        'approved.json',
        'progress',
        digest,
        vault,
      )({ projectRoot: foreign }),
    ).toMatchObject({ isError: true });
    expect(
      createProgressReader(
        root,
        '../approved.json',
        'progress',
        digest,
        vault,
      )(args),
    ).toMatchObject({ isError: true });
    expect(first({ ...args, file })).toMatchObject({ isError: true });
    expect(first({ projectRoot: foreign })).toMatchObject({ isError: true });
    expect(first(args)).toMatchObject({
      _meta: { 'agentcore/context': { decision: 'filtered' } },
    });
    writeFileSync(file, JSON.stringify({ ...original, stdout: 'unapproved' }));
    expect(reader()(args)).toMatchObject({ isError: true });
    expect(first({ ...args, view: 'original' }).content[0]?.text).toBe(bytes);
    const logs = readdirSync(vault).filter((name) => name.endsWith('.jsonl'));
    expect(logs).toHaveLength(1);
    const evidence = readFileSync(join(vault, logs[0]!), 'utf8');
    expect(evidence).not.toContain('[progress]');
    expect(
      evidence
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
    ).toMatchObject([
      { projectDigest: sha256(root), view: 'default', originalDigest: digest },
      {
        projectDigest: sha256(root),
        view: 'original',
        outputContentDigest: digest,
      },
    ]);
    for (let index = 4; index < 32; index++) first(args);
    expect(first(args)).toMatchObject({ isError: true });
  }));

it('reports a malformed message and continues with the pinned capture', () =>
  fixture(async (root, file) => {
    const lines: string[] = [];
    async function* input() {
      yield init;
      yield '{invalid\n';
      yield call(2, root);
      writeFileSync(
        file,
        JSON.stringify({ ...original, stdout: 'changed after negotiation' }),
      );
      yield call(3, root, 'original');
    }
    await serveMcp(
      Readable.from(input()),
      (line) => lines.push(line),
      {
        project: root,
        dataDir: root,
        contextResult: file,
        contextMode: 'progress',
      },
      '0.3.2',
    );
    const [, rejected, transformed, recovered] = lines.map((line) =>
      JSON.parse(line),
    );
    expect(rejected.error.code).toBe(-32700);
    expect(transformed.result._meta['agentcore/context'].decision).toBe(
      'filtered',
    );
    expect(JSON.parse(recovered.result.content[0].text)).toEqual(original);
  }));
