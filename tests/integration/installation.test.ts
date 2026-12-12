import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { runCli } from '../../src/cli/index.js';

const parent = realpathSync(tmpdir());
let root: string;
let project: string;
let data: string;
let settings: string;
let directory: string;
let entry: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(parent, 'AgentCore install ü ')));
  project = join(root, 'project');
  data = join(root, 'data');
  entry = join(root, 'agentcore entry.mjs');
  mkdirSync(project);
  writeFileSync(entry, '');
  directory = join(project, '.claude');
  settings = join(directory, 'settings.local.json');
});

afterEach(() => {
  expect(dirname(root)).toBe(parent);
  rmSync(root, { recursive: true, force: true });
});

async function cli(args: string[], input = '', dataRoot = data) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(
    [...args, '--project', project, '--data-dir', dataRoot],
    '0.1.0',
    {
      writeOut: (value) => {
        stdout += value;
      },
      writeErr: (value) => {
        stderr += value;
      },
    },
    () => Readable.from([Buffer.from(input)]),
    { node: process.execPath, entry },
  );
  return { code, stdout, stderr };
}

function existing(value: string) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(settings, value);
}

function privateFile(extension: string) {
  const file = readdirSync(data).find((name) => name.endsWith(extension));
  expect(file).toBeDefined();
  return join(data, file!);
}

it('diagnoses without creating files and removes a generated settings file on uninstall', async () => {
  expect(JSON.parse((await cli(['doctor', '--json'])).stdout)).toMatchObject({
    installation: 'absent',
    settings: 'absent',
    database: 'absent',
  });
  expect(readdirSync(project)).toEqual([]);
  expect(readdirSync(root)).not.toContain('data');
  expect((await cli(['init'])).code).toBe(0);
  const installed = readFileSync(settings, 'utf8');
  expect(Object.keys(JSON.parse(installed).hooks)).toHaveLength(7);
  expect((await cli(['init', '--json'])).stdout).toContain('already-installed');
  expect(readFileSync(settings, 'utf8')).toBe(installed);
  expect((await cli(['uninstall'])).code).toBe(0);
  expect(readdirSync(directory)).toEqual([]);
  expect((await cli(['uninstall', '--json'])).stdout).toContain(
    'not-installed',
  );
});

it('preserves unrelated hooks and edits and avoids backing up arbitrary settings', async () => {
  const secret = 'SYNTHETIC-SETTING-DO-NOT-COPY';
  const external = {
    matcher: 'Bash',
    hooks: [{ type: 'command', command: 'example' }],
  };
  const original = {
    env: { PRIVATE: secret },
    hooks: { PostToolUse: [external], Stop: [], SessionEnd: [] },
  };
  existing(JSON.stringify(original));
  expect((await cli(['init'])).code).toBe(0);
  const raw = readFileSync(privateFile('.install.json'), 'utf8');
  expect(JSON.parse(raw)).not.toHaveProperty('backup');
  expect(raw).not.toContain(secret);
  const edited = JSON.parse(readFileSync(settings, 'utf8'));
  expect(edited.hooks.PostToolUse[0]).toEqual(external);
  edited.hooks.PostToolUse.push({
    hooks: [{ type: 'command', command: 'other' }],
  });
  edited.model = 'changed after installation';
  writeFileSync(settings, JSON.stringify(edited));
  expect((await cli(['uninstall'])).code).toBe(0);
  expect(JSON.parse(readFileSync(settings, 'utf8'))).toEqual({
    ...original,
    model: edited.model,
    hooks: {
      ...original.hooks,
      PostToolUse: [external, edited.hooks.PostToolUse[2]],
    },
  });
});

it('detects ownership conflicts and a different data directory without editing settings', async () => {
  expect((await cli(['init'])).code).toBe(0);
  const other = join(root, 'other');
  expect((await cli(['init'], '', other)).code).toBe(1);
  expect((await cli(['uninstall'], '', other)).code).toBe(1);
  const document = JSON.parse(readFileSync(settings, 'utf8'));
  document.hooks.PreToolUse[0].hooks[0].timeout = 10;
  const edited = JSON.stringify(document);
  writeFileSync(settings, edited);
  const doctor = await cli(['doctor', '--json']);
  expect(doctor.code).toBe(1);
  expect(JSON.parse(doctor.stdout).installation).toBe('conflict');
  expect((await cli(['uninstall'])).code).toBe(1);
  expect(readFileSync(settings, 'utf8')).toBe(edited);
});

it('resumes a journaled installation and reconciles a completed pending uninstall', async () => {
  const original = '{\r\n  "hooks": {}\r\n}\r\n';
  existing(original);
  expect((await cli(['init'])).code).toBe(0);
  const installed = readFileSync(settings, 'utf8');
  const journalPath = privateFile('.install.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
  writeFileSync(settings, original);
  expect(
    JSON.parse((await cli(['status', '--json'])).stdout).installation,
  ).toBe('pending-install');
  expect((await cli(['init'])).code).toBe(0);
  expect(readFileSync(settings, 'utf8')).toBe(installed);
  writeFileSync(
    journalPath,
    JSON.stringify({ ...journal, removal: { digest: journal.before } }),
  );
  writeFileSync(settings, original);
  expect((await cli(['uninstall'])).code).toBe(0);
  expect(readFileSync(settings, 'utf8')).toBe(original);
  expect(readdirSync(data)).toEqual([]);
});

it('refuses malformed, read-only and redirected configuration safely', async () => {
  existing('{ invalid');
  expect((await cli(['init'])).code).toBe(1);
  expect(readFileSync(settings, 'utf8')).toBe('{ invalid');
  const ambiguous = '{"nested":{"name":1,"na\\u006de":2}}';
  writeFileSync(settings, ambiguous);
  expect((await cli(['init'])).code).toBe(1);
  expect(readFileSync(settings, 'utf8')).toBe(ambiguous);
  writeFileSync(settings, '{}');
  chmodSync(settings, 0o444);
  try {
    expect((await cli(['init'])).code).toBe(1);
    expect(readFileSync(settings, 'utf8')).toBe('{}');
  } finally {
    chmodSync(settings, 0o600);
  }
  const redirected = join(root, 'other-project');
  mkdirSync(redirected);
  symlinkSync(directory, join(redirected, '.claude'), 'junction');
  const source = await runCli(
    ['init', '--project', redirected, '--data-dir', data],
    '0.1.0',
    { writeOut: () => {}, writeErr: () => {} },
    undefined,
    { node: process.execPath, entry },
  );
  expect(source).toBe(1);
  expect(readFileSync(settings, 'utf8')).toBe('{}');
});

it('reports an existing settings lock and serializes retries', async () => {
  existing('{}');
  const lock = join(directory, '.agentcore-install.lock');
  writeFileSync(lock, '100\n');
  expect((await cli(['init'])).stderr).toContain('locked');
  const report = await cli(['doctor', '--json']);
  expect(report.code).toBe(1);
  expect(JSON.parse(report.stdout).lock).toBe('present');
  expect(readFileSync(settings, 'utf8')).toBe('{}');
});

it('reports a locally disabled hook policy without changing it', async () => {
  existing('{"disableAllHooks":true}');
  const result = await cli(['doctor', '--json']);
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout).localHookPolicy).toBe('disabled');
  expect(readFileSync(settings, 'utf8')).toBe('{"disableAllHooks":true}');
});

it('prunes old observations and backs up no additional data during a confirmed purge', async () => {
  existing('{}');
  expect((await cli(['init'])).code).toBe(0);
  for (const session of ['old', 'current']) {
    const event = JSON.stringify({
      session_id: session,
      hook_event_name: 'SessionStart',
    });
    expect((await cli(['hook', 'claude-code'], event)).stderr).toBe('');
  }
  const db = new DatabaseSync(privateFile('.sqlite'));
  try {
    db.prepare('UPDATE events SET observed_at = ? WHERE session_id = ?').run(
      '2000-01-01T00:00:00.000Z',
      'old',
    );
    const path = privateFile('.install.json');
    const journal = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(
      path,
      JSON.stringify({
        ...journal,
        backup: { ...journal.backup, expiresAt: 0 },
      }),
    );
    expect(JSON.parse((await cli(['prune', '--json'])).stdout)).toMatchObject({
      rows: 2,
      backups: 1,
    });
    expect(db.prepare('SELECT id FROM sessions').get()?.id).toBe('current');
    expect((await cli(['purge'])).code).toBe(2);
    expect(db.prepare('SELECT id FROM sessions').get()?.id).toBe('current');
    expect(
      JSON.parse((await cli(['purge', '--yes', '--json'])).stdout).rows,
    ).toBe(2);
    expect(db.prepare('SELECT id FROM sessions').get()).toBeUndefined();
    expect(
      JSON.parse((await cli(['status', '--json'])).stdout).installation,
    ).toBe('installed');
  } finally {
    db.close();
  }
});
