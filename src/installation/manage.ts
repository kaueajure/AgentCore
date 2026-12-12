import { createHash, randomUUID } from 'node:crypto';
import { accessSync, constants, lstatSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import process from 'node:process';
import { z } from 'zod';
import { databasePath, privateDataRoot } from '../storage/project.js';
import type { Project } from '../storage/project.js';
import {
  claudeDirectory,
  InstallError,
  readLocalFile,
  replaceLocalFile,
  withSettingsLock,
} from './files.js';
import type { FileSnapshot } from './files.js';
import {
  conflict,
  hasMarker,
  managedGroup,
  parseSettings,
  settingsLimit,
  withHooks,
  withoutHooks,
} from './settings.js';
import type { RuntimePaths } from './settings.js';

const journalLimit = 1024 * 1024;
const backupLifetime = 7 * 24 * 60 * 60 * 1000;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const runtimeSchema = z.strictObject({
  node: z.string().refine(isAbsolute),
  entry: z.string().refine(isAbsolute),
});
const journalSchema = z.strictObject({
  version: z.literal(1),
  id: z.uuid(),
  projectId: digest,
  runtime: runtimeSchema,
  data: z.string().refine(isAbsolute),
  before: digest.nullable(),
  installed: digest,
  hadHooks: z.boolean(),
  emptyEvents: z.array(z.string()),
  backup: z
    .strictObject({ base64: z.base64(), expiresAt: z.number().int() })
    .optional(),
  removal: z.strictObject({ digest: digest.nullable() }).optional(),
});
type Journal = z.infer<typeof journalSchema>;

function hash(bytes: Buffer | null): string | null {
  return bytes === null
    ? null
    : createHash('sha256').update(bytes).digest('hex');
}

function journalFile(project: Project): string | undefined {
  const root = privateDataRoot(project, false);
  return root && join(root, project.id + '.install.json');
}

function readJournal(path: string | undefined, project: Project) {
  const snapshot = path ? readLocalFile(path, journalLimit) : null;
  if (!snapshot) return null;
  try {
    if (process.platform !== 'win32' && (snapshot.mode & 0o077) !== 0)
      throw new Error('Unprotected journal');
    const journal = journalSchema.parse(
      JSON.parse(snapshot.bytes.toString('utf8')),
    );
    if (
      journal.projectId !== project.id ||
      journal.data !== privateDataRoot(project, false)
    )
      throw new Error('Scope mismatch');
    return { journal, snapshot };
  } catch {
    throw new InstallError('The private installation record is invalid.');
  }
}

function saveJournal(
  path: string,
  previous: FileSnapshot | null,
  journal: Journal | null,
) {
  replaceLocalFile(
    path,
    previous,
    journal ? Buffer.from(JSON.stringify(journal)) : null,
    journalLimit,
  );
}

function fileExists(path: string, executable = false): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(
      path,
      executable && process.platform !== 'win32'
        ? constants.X_OK
        : constants.R_OK,
    );
    return true;
  } catch {
    return false;
  }
}

function runtimeAvailable(runtime: RuntimePaths): boolean {
  return fileExists(runtime.node, true) && fileExists(runtime.entry);
}

export function installProject(
  project: Project,
  runtime: RuntimePaths,
): 'installed' | 'already-installed' {
  if (!runtimeAvailable(runtime))
    throw new InstallError(
      'The Node executable or installed CLI entry is unavailable.',
    );
  const directory = claudeDirectory(project.root, true);
  return withSettingsLock(directory, () => {
    const path = join(directory, 'settings.local.json');
    const current = readLocalFile(path, settingsLimit);
    const settings = parseSettings(current?.bytes);
    const existing = readJournal(journalFile(project), project);
    if (existing) {
      const { journal } = existing;
      if (journal.removal)
        throw new InstallError(
          'There is a pending uninstall. Run uninstall before init.',
        );
      const owned = managedGroup(
        journal.id,
        journal.runtime,
        project.root,
        journal.data,
      );
      if (hash(current?.bytes ?? null) === journal.before) {
        if (!runtimeAvailable(journal.runtime))
          throw new InstallError(
            'The pending installation entry is unavailable.',
          );
        const next = withHooks(settings, owned);
        if (hash(next) !== journal.installed) throw conflict();
        replaceLocalFile(path, current, next, settingsLimit);
        return 'installed';
      }
      withoutHooks(settings, owned, journal.hadHooks, journal.emptyEvents);
      return 'already-installed';
    }
    if (hasMarker(settings))
      throw new InstallError(
        'Managed hooks already exist. Use the data directory of the original installation.',
      );
    if (current && (current.mode & 0o222) === 0)
      throw new InstallError('Configuration file is read-only.');

    const id = randomUUID();
    const data = privateDataRoot(project, true)!;
    const journalPath = join(data, project.id + '.install.json');
    const next = withHooks(
      settings,
      managedGroup(id, runtime, project.root, data),
    );
    if (next.length > settingsLimit)
      throw new InstallError('Configuration exceeds the file size limit.');
    // Only structurally empty settings are eligible for a byte-for-byte backup.
    const backup =
      current &&
      /^\s*\{\s*(?:"hooks"\s*:\s*\{\s*\}\s*)?\}\s*$/.test(
        current.bytes.toString('utf8'),
      )
        ? {
            base64: current.bytes.toString('base64'),
            expiresAt: Date.now() + backupLifetime,
          }
        : undefined;
    const journal: Journal = {
      version: 1,
      id,
      projectId: project.id,
      data,
      runtime,
      before: hash(current?.bytes ?? null),
      installed: hash(next)!,
      hadHooks: settings.hasHooks,
      emptyEvents: Object.entries(settings.hooks)
        .filter(([, groups]) => groups.length === 0)
        .map(([key]) => key),
      ...(backup ? { backup } : {}),
    };
    saveJournal(journalPath, null, journal);
    replaceLocalFile(path, current, next, settingsLimit);
    return 'installed';
  });
}

export function uninstallProject(
  project: Project,
): 'removed' | 'not-installed' {
  const directory = claudeDirectory(project.root, false);
  const journalPath = journalFile(project);
  if (!journalPath || !readJournal(journalPath, project)) {
    const current = readLocalFile(
      join(directory, 'settings.local.json'),
      settingsLimit,
    );
    if (current && hasMarker(parseSettings(current.bytes)))
      throw new InstallError(
        'Managed hooks found without their original installation record.',
      );
    return 'not-installed';
  }
  return withSettingsLock(claudeDirectory(project.root, true), () => {
    const state = readJournal(journalPath, project);
    if (!state) return 'not-installed';
    const { journal, snapshot } = state;
    const path = join(directory, 'settings.local.json');
    const current = readLocalFile(path, settingsLimit);
    const currentHash = hash(current?.bytes ?? null);
    if (
      currentHash === journal.before ||
      (journal.removal && currentHash === journal.removal.digest)
    ) {
      saveJournal(journalPath, snapshot, null);
      return 'removed';
    }
    const settings = parseSettings(current?.bytes);
    const owned = managedGroup(
      journal.id,
      journal.runtime,
      project.root,
      journal.data,
    );
    let next: Buffer | null = withoutHooks(
      settings,
      owned,
      journal.hadHooks,
      journal.emptyEvents,
    );
    if (currentHash === journal.installed) {
      if (journal.before === null) next = null;
      else if (journal.backup && journal.backup.expiresAt > Date.now()) {
        const backup = Buffer.from(journal.backup.base64, 'base64');
        if (hash(backup) !== journal.before)
          throw new InstallError('Installation backup checksum mismatch.');
        next = backup;
      }
    }
    saveJournal(journalPath, snapshot, {
      ...journal,
      removal: { digest: hash(next) },
    });
    replaceLocalFile(path, current, next, settingsLimit);
    saveJournal(journalPath, readJournal(journalPath, project)!.snapshot, null);
    return 'removed';
  });
}

export function clearBackup(
  project: Project,
  purge: boolean,
  now: number,
): number {
  const path = journalFile(project);
  if (!path || !readJournal(path, project)?.journal.backup) return 0;
  return withSettingsLock(claudeDirectory(project.root, true), () => {
    const state = readJournal(path, project);
    if (!state) return 0;
    const { backup, ...journal } = state.journal;
    if (!backup || (!purge && backup.expiresAt > now)) return 0;
    saveJournal(path, state.snapshot, journal);
    return 1;
  });
}

export function inspectInstallation(project: Project) {
  const directory = claudeDirectory(project.root, false);
  const current = readLocalFile(
    join(directory, 'settings.local.json'),
    settingsLimit,
  );
  const settings = parseSettings(current?.bytes);
  const state = readJournal(journalFile(project), project);
  let installation = 'absent';
  if (!state && hasMarker(settings)) installation = 'unmanaged';
  if (state) {
    const { journal } = state;
    if (journal.removal) installation = 'pending-uninstall';
    else if (hash(current?.bytes ?? null) === journal.before)
      installation = 'pending-install';
    else {
      try {
        withoutHooks(
          settings,
          managedGroup(journal.id, journal.runtime, project.root, journal.data),
          journal.hadHooks,
          journal.emptyEvents,
        );
        installation = 'installed';
      } catch {
        installation = 'conflict';
      }
    }
  }
  return {
    schemaVersion: 1,
    projectId: project.id,
    installation,
    settings: current ? 'present' : 'absent',
    localHookPolicy:
      settings.document.disableAllHooks === true ? 'disabled' : 'default',
    lock: lstatSync(join(directory, '.agentcore-install.lock'), {
      throwIfNoEntry: false,
    })
      ? 'present'
      : 'absent',
    nodeEntry: !state
      ? 'unrecorded'
      : runtimeAvailable(state.journal.runtime)
        ? 'available'
        : 'unavailable',
    database: databasePath(project, false) ? 'present' : 'absent',
  };
}

export function claudeOnPath(): boolean {
  const names =
    process.platform === 'win32'
      ? ['claude.exe', 'claude.cmd', 'claude.bat']
      : ['claude'];
  return (process.env.PATH ?? '')
    .split(delimiter)
    .filter(isAbsolute)
    .some((directory) =>
      names.some((name) => fileExists(join(directory, name), true)),
    );
}
