import { databasePath } from './project.js';
import type { Project } from './project.js';
import { openStore, transaction } from './sqlite.js';

const age = 30 * 24 * 60 * 60 * 1000;

export async function maintainData(
  project: Project,
  purge: boolean,
  now: number,
): Promise<number> {
  if (!databasePath(project, false)) return 0;
  const db = await openStore(project, 'write');
  if (!db) return 0;
  try {
    return transaction(db, 'write', () => {
      const cutoff = new Date(now - age).toISOString();
      const removal = purge ? null : cutoff;
      const expiration = purge ? null : new Date(now).toISOString();
      // Table names are fixed here. Only temporal boundaries are supplied as SQL parameters.
      const oldRun = `SELECT id FROM eval_runs
        WHERE ? IS NULL OR json_extract(metadata, '$.recordedAt') <= ?`;
      const remove = (sql: string, ...parameters: (string | null)[]) =>
        Number(db.prepare(sql).run(...parameters).changes);
      let count = remove(
        `DELETE FROM artifacts WHERE ? IS NULL OR expires_at <= ?
        OR run_id IN (${oldRun})`,
        expiration,
        expiration,
        removal,
        removal,
      );
      for (const table of ['transformations', 'eval_results', 'tasks']) {
        count += remove(
          `DELETE FROM ${table} WHERE run_id IN (${oldRun})`,
          removal,
          removal,
        );
      }
      count += remove(
        "DELETE FROM eval_runs WHERE ? IS NULL OR json_extract(metadata, '$.recordedAt') <= ?",
        removal,
        removal,
      );
      count += remove(
        'DELETE FROM events WHERE ? IS NULL OR observed_at <= ?',
        removal,
        removal,
      );
      count += remove(
        'DELETE FROM usage_metrics WHERE ? IS NULL OR imported_at <= ?',
        removal,
        removal,
      );
      count += remove(
        "DELETE FROM experiments WHERE state <> 'running' AND (? IS NULL OR started_at <= ?)",
        removal,
        removal,
      );
      count += remove(`DELETE FROM sessions WHERE NOT EXISTS
        (SELECT 1 FROM events WHERE session_id = sessions.id)
        AND NOT EXISTS (SELECT 1 FROM usage_metrics WHERE session_id = sessions.id)`);
      return count;
    });
  } finally {
    db.close();
  }
}
