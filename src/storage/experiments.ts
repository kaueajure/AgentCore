import type { DatabaseSync } from 'node:sqlite';
import type { Experiment } from '../evaluation/experiment.js';
import type { Project } from './project.js';
import { openStore, schemaVersion } from './sqlite.js';

function decode(row: Record<string, unknown>): Experiment {
  return JSON.parse(String(row.evidence)) as Experiment;
}

export function experiments(
  db: DatabaseSync,
  project: Project,
  limit = 51,
  offset = 0,
) {
  if (schemaVersion(db) < 4) return [];
  return db
    .prepare(
      'SELECT evidence FROM experiments WHERE project_id = ? ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?',
    )
    .all(project.id, limit, offset)
    .map(decode);
}

export function findExperiment(
  db: DatabaseSync,
  project: Project,
  id: string,
): Experiment | undefined {
  if (schemaVersion(db) < 4) return undefined;
  const row = db
    .prepare('SELECT evidence FROM experiments WHERE project_id = ? AND id = ?')
    .get(project.id, id);
  return row ? decode(row) : undefined;
}

export async function writeExperiment(
  project: Project,
  next: Experiment,
  previous?: Experiment,
) {
  const db = await openStore(project, 'write');
  if (!db) throw new Error('Experiment store unavailable.');
  try {
    const json = JSON.stringify(next);
    const result = previous
      ? db
          .prepare(
            'UPDATE experiments SET state = ?, session_id = ?, evidence = ? WHERE id = ? AND project_id = ? AND evidence = ?',
          )
          .run(
            next.state,
            next.usage?.sessionId ?? null,
            json,
            next.id,
            project.id,
            JSON.stringify(previous),
          )
      : db
          .prepare(
            'INSERT INTO experiments (id, project_id, started_at, state, session_id, evidence) VALUES (?, ?, ?, ?, ?, ?)',
          )
          .run(
            next.id,
            project.id,
            next.startedAt,
            next.state,
            next.usage?.sessionId ?? null,
            json,
          );
    if (result.changes !== 1)
      throw new Error(
        'Experiment changed concurrently. Read the latest record before retrying.',
      );
  } finally {
    db.close();
  }
}

export async function readExperiment(project: Project, id?: string) {
  const db = await openStore(project, 'read');
  try {
    return id
      ? db
        ? findExperiment(db, project, id)
        : undefined
      : db
        ? experiments(db, project)
        : [];
  } finally {
    db?.close();
  }
}
