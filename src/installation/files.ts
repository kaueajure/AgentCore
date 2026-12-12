import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

export class InstallError extends Error {}

export interface FileSnapshot {
  bytes: Buffer;
  mode: number;
}

export function readLocalFile(
  path: string,
  limit: number,
): FileSnapshot | null {
  const metadata = lstatSync(path, { throwIfNoEntry: false });
  if (!metadata) return null;
  if (!metadata.isFile() || metadata.nlink !== 1 || metadata.size > limit) {
    throw new InstallError(
      'Expected a bounded, regular, non-linked configuration file.',
    );
  }
  const fd = openSync(
    path,
    constants.O_RDONLY |
      (constants.O_NONBLOCK ?? 0) |
      (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const current = fstatSync(fd);
    if (
      !current.isFile() ||
      current.nlink !== 1 ||
      current.size > limit ||
      current.ino !== metadata.ino ||
      current.dev !== metadata.dev
    ) {
      throw new InstallError('Configuration changed while it was being read.');
    }
    const bytes = Buffer.alloc(current.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length !== current.size)
      throw new InstallError('Configuration changed while it was being read.');
    return { bytes: bytes.subarray(0, length), mode: current.mode & 0o777 };
  } finally {
    closeSync(fd);
  }
}

export function claudeDirectory(root: string, create: boolean): string {
  return configDirectory(root, '.claude', create);
}

export function configDirectory(
  root: string,
  name:
    | '.claude'
    | '.codex'
    | '.cursor'
    | '.cursor-plugin'
    | 'plugins'
    | 'local'
    | 'rules'
    | `agentcore-${string}`,
  create: boolean,
): string {
  const path = join(root, name);
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (!existing && create) {
    try {
      mkdirSync(path, { mode: 0o700 });
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'EEXIST'
      ))
        throw error;
    }
  }
  const current = lstatSync(path, { throwIfNoEntry: false });
  if (current && !current.isDirectory())
    throw new InstallError(
      `The ${name} configuration directory is redirected or invalid.`,
    );
  return path;
}

export function withSettingsLock<T>(directory: string, run: () => T): T {
  const path = join(directory, '.agentcore-install.lock');
  let fd: number;
  try {
    fd = openSync(path, 'wx', 0o600);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw new InstallError(
        'Settings are locked. Run doctor to inspect the project.',
      );
    }
    throw error;
  }
  try {
    writeFileSync(fd, String(process.pid) + '\n');
    return run();
  } finally {
    closeSync(fd);
    unlinkSync(path);
  }
}

export function replaceLocalFile(
  path: string,
  previous: FileSnapshot | null,
  next: Buffer | null,
  limit: number,
): void {
  if (next && next.length > limit)
    throw new InstallError('Configuration exceeds the file size limit.');
  if (previous && (previous.mode & 0o222) === 0)
    throw new InstallError('Configuration file is read-only.');
  const verify = () => {
    const current = readLocalFile(path, limit);
    if (
      previous
        ? !current ||
          current.mode !== previous.mode ||
          !previous.bytes.equals(current.bytes)
        : current
    ) {
      throw new InstallError(
        'Configuration changed before replacement. Retry after reviewing your edits.',
      );
    }
  };
  if (!next) {
    verify();
    if (previous) unlinkSync(path);
    return;
  }
  const temporary = path + '.agentcore-' + randomUUID() + '.tmp';
  const fd = openSync(temporary, 'wx', previous?.mode ?? 0o600);
  try {
    try {
      writeFileSync(fd, next);
      if (previous && process.platform !== 'win32')
        fchmodSync(fd, previous.mode);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    verify();
    renameSync(temporary, path);
  } finally {
    if (lstatSync(temporary, { throwIfNoEntry: false })) unlinkSync(temporary);
  }
}
