import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import {
  protectNewPilotDirectory,
  sealNewPilotArtifacts,
  verifyPilotAccess,
} from '../dist/context/windows-acl.js';

export const launchProtocol = 2;
export const launchJournal = [
  'launch.json',
  'child.json',
  'closed.json',
  'administrative-recovery.json',
];
const bootIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function processState(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return 'unknown';
  try {
    process.kill(pid, 0);
    return 'occupied';
  } catch (error) {
    return error.code === 'ESRCH' ? 'ended' : 'unknown';
  }
}

export function recoveryBlockReason({ runner, launch }) {
  if (runner !== 'ended')
    return 'The runner is still active or its process state is unknown.';
  if (launch === 'started' || launch === 'occupied')
    return 'The recorded Codex child is still active or its PID was reused.';
  if (launch === 'inconsistent')
    return 'The Codex launch journal is inconsistent. The reservation was retained.';
  if (launch !== 'ended' && launch !== 'pending')
    return 'The Codex launch state is unknown. The attempt and reservation were retained.';
  return null;
}

export function launchState(
  start,
  { intent, child, closed },
  probe = processState,
) {
  const runner = probe(start.runnerPid);
  const pidValid = (pid) => Number.isSafeInteger(pid) && pid > 0;
  if (
    [intent, child, closed].some((entry) => entry && entry.id !== start.id) ||
    ((child || closed) && !intent) ||
    (intent && intent.state !== 'launching') ||
    (child && (!pidValid(child.pid) || child.pid === start.runnerPid)) ||
    (closed && closed.ended !== true)
  )
    return { runner, launch: 'inconsistent' };
  if (closed?.ended === true) return { runner, launch: 'ended' };
  if (child) return { runner, launch: probe(child.pid) };
  if (!intent && [1, launchProtocol].includes(start.launchProtocol))
    return { runner, launch: 'pending' };
  return { runner, launch: 'unknown' };
}

function bootIdentity() {
  try {
    const value =
      process.platform === 'linux'
        ? readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()
        : process.platform === 'darwin'
          ? execFileSync('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], {
              encoding: 'utf8',
              timeout: 5000,
            }).trim()
          : null;
    return bootIdPattern.test(value ?? '') ? value.toLowerCase() : null;
  } catch {
    return null;
  }
}

export function launchHost(image) {
  return {
    image,
    host: hostname(),
    platform: process.platform,
    bootIdentity: bootIdentity(),
  };
}

function windowsImageAbsent(image) {
  // GetProcessesByName uses the executable basename and includes other users.
  if (!/^[a-z0-9_. -]{1,128}\.exe$/i.test(image ?? '')) return false;
  const script =
    '[Console]::Write([Diagnostics.Process]::GetProcessesByName([Console]::In.ReadLine()).Length)';
  try {
    const count = execFileSync(
      join(
        process.env.SystemRoot ?? 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      ),
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64'),
      ],
      {
        input: image.slice(0, -4) + '\n',
        encoding: 'utf8',
        maxBuffer: 1024,
        timeout: 10000,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    return count.trim() === '0';
  } catch {
    return false;
  }
}

export function administrativeProof(intent, state) {
  if (
    state.launch !== 'unknown' ||
    intent?.host !== hostname() ||
    intent.platform !== process.platform
  )
    return null;
  if (process.platform === 'win32')
    return state.runner === 'ended' && windowsImageAbsent(intent.image)
      ? 'windows-executable-absent-after-runner-exit'
      : null;
  const current = bootIdentity();
  return current &&
    bootIdPattern.test(intent.bootIdentity ?? '') &&
    current !== intent.bootIdentity.toLowerCase()
    ? 'different-local-boot'
    : null;
}

// SQLite provides cross-plan exclusion and a compare-by-ID release. An
// ambiguous launch deliberately keeps its reservation.
export function updateLaunchReservation(file, id, reserve) {
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info && reserve !== true) return false;
  if (info && (!info.isFile() || info.nlink !== 1))
    throw new Error('The pilot reservation database is invalid.');
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS launch_reservation (
        slot INTEGER PRIMARY KEY CHECK (slot = 1), attempt_id TEXT NOT NULL
      ) STRICT;`);
    if (reserve === 'inspect')
      return Boolean(
        db
          .prepare('SELECT 1 FROM launch_reservation WHERE attempt_id = ?')
          .get(id),
      );
    if (!reserve) {
      db.prepare('DELETE FROM launch_reservation WHERE attempt_id = ?').run(id);
      return;
    }
    const result = db
      .prepare('INSERT OR IGNORE INTO launch_reservation VALUES (1, ?)')
      .run(id);
    if (result.changes !== 1)
      throw new Error(
        'Another pilot may still be active. Recover the previous attempt before launching a new one.',
      );
  } finally {
    db.close();
  }
}

export function pilotReservation(id, reserve) {
  const directory = join(
    realpathSync.native(homedir()),
    '.agentcore-context-pilot',
  );
  const info = lstatSync(directory, { throwIfNoEntry: false });
  if (!info) {
    if (reserve !== true) return false;
    try {
      mkdirSync(directory, { mode: 0o700 });
      protectNewPilotDirectory(directory);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  } else if (
    !info.isDirectory() ||
    (process.platform !== 'win32' &&
      ((info.mode & 0o077) !== 0 || info.uid !== process.getuid()))
  ) {
    throw new Error('Unprotected pilot reservation directory.');
  }
  verifyPilotAccess([directory], true);
  const file = join(directory, 'launch.sqlite');
  const existing = lstatSync(file, { throwIfNoEntry: false });
  if (existing) verifyPilotAccess([directory, file], true);
  const result = updateLaunchReservation(file, id, reserve);
  if (!existing && reserve === true) sealNewPilotArtifacts(directory, [file]);
  return result;
}
