import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import {
  protectNewPilotDirectory,
  verifyPilotAccess,
} from '../dist/context/windows-acl.js';

export const launchProtocol = 1;
export const launchJournal = ['launch.json', 'child.json', 'closed.json'];

function processState(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return 'unknown';
  try {
    process.kill(pid, 0);
    return 'started';
  } catch (error) {
    return error.code === 'ESRCH' ? 'ended' : 'unknown';
  }
}

export function launchState(
  start,
  { intent, child, closed },
  probe = processState,
) {
  const runner = probe(start.runnerPid);
  if ([intent, child, closed].some((entry) => entry && entry.id !== start.id))
    return { runner, launch: 'unknown' };
  if (closed?.ended === true) return { runner, launch: 'ended' };
  if (child) return { runner, launch: probe(child.pid) };
  if (!intent && start.launchProtocol === launchProtocol)
    return { runner, launch: 'pending' };
  return { runner, launch: 'unknown' };
}

// SQLite provides cross-plan exclusion and a compare-by-ID release. An
// ambiguous launch deliberately keeps its reservation.
export function updateLaunchReservation(file, id, reserve) {
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info && !reserve) return;
  if (info && (!info.isFile() || info.nlink !== 1))
    throw new Error('The pilot reservation database is invalid.');
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS launch_reservation (
        slot INTEGER PRIMARY KEY CHECK (slot = 1), attempt_id TEXT NOT NULL
      ) STRICT;`);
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
    if (!reserve) return;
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
  updateLaunchReservation(join(directory, 'launch.sqlite'), id, reserve);
}
