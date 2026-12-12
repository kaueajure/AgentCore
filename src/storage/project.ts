import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import process from 'node:process';

export interface Project {
  id: string;
  root: string;
  dataRoot: string;
}

export function projectFor(directory: string, dataRoot?: string): Project {
  const root = realpathSync(directory);
  if (!statSync(root).isDirectory())
    throw new Error('Invalid project directory');
  const home = homedir();
  const localAppData = process.env.LOCALAPPDATA;
  const defaultRoot = {
    win32: join(
      localAppData && isAbsolute(localAppData)
        ? localAppData
        : join(home, 'AppData', 'Local'),
      'AgentCore',
    ),
    darwin: join(home, 'Library', 'Application Support', 'AgentCore'),
    linux: join(
      process.env.XDG_DATA_HOME && isAbsolute(process.env.XDG_DATA_HOME)
        ? process.env.XDG_DATA_HOME
        : join(home, '.local', 'share'),
      'agentcore',
    ),
  };
  return {
    id: createHash('sha256').update(root).digest('hex'),
    root,
    dataRoot: resolve(
      dataRoot ??
        defaultRoot[process.platform as keyof typeof defaultRoot] ??
        defaultRoot.linux,
    ),
  };
}

export function privateDataRoot(
  project: Project,
  create: boolean,
): string | undefined {
  if (!/^[a-f0-9]{64}$/.test(project.id))
    throw new Error('Invalid project identity');
  if (create) mkdirSync(project.dataRoot, { recursive: true, mode: 0o700 });
  const root = lstatSync(project.dataRoot, { throwIfNoEntry: false });
  if (!root) return undefined;
  if (
    !root.isDirectory() ||
    (process.platform !== 'win32' && (root.mode & 0o077) !== 0)
  ) {
    throw new Error('Unprotected data directory');
  }
  return realpathSync(project.dataRoot);
}

export function databasePath(
  project: Project,
  create: boolean,
): string | undefined {
  const root = privateDataRoot(project, create);
  if (!root) return undefined;
  const path = join(root, project.id + '.sqlite');
  let exists = false;
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const metadata = lstatSync(path + suffix, { throwIfNoEntry: false });
    if (metadata && (!metadata.isFile() || metadata.nlink !== 1)) {
      throw new Error('Unexpected database file type');
    }
    if (!suffix) exists = metadata !== undefined;
  }
  return create || exists ? path : undefined;
}
