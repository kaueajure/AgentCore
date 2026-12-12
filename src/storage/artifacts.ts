import { Buffer } from 'node:buffer';
import type { DatabaseSync } from 'node:sqlite';
import { isApprovedOriginal } from '../context/progress.js';
import type { RetainedOriginal } from '../evaluation/context.js';
import { schemaVersion } from './sqlite.js';

const retentionMs = 7 * 24 * 60 * 60 * 1_000;
const projectByteLimit = 2 * 1024 * 1024;

export class ArtifactWriteError extends Error {}

/** Run inside the benchmark write transaction so required originals and results commit together. */
export function storeOriginals(
  db: DatabaseSync,
  runId: string,
  originals: RetainedOriginal[],
): void {
  const now = new Date();
  db.prepare('DELETE FROM artifacts WHERE expires_at <= ?').run(
    now.toISOString(),
  );
  if (originals.length === 0) return;

  try {
    const expires = new Date(now.getTime() + retentionMs).toISOString();
    const used = Number(
      db
        .prepare('SELECT COALESCE(SUM(size_bytes), 0) AS bytes FROM artifacts')
        .get()?.bytes,
    );
    const incoming = originals.reduce(
      (sum, item) => sum + Buffer.byteLength(item.output, 'utf8'),
      0,
    );
    if (used + incoming > projectByteLimit)
      throw new Error('Artifact quota exceeded');
    const insert = db.prepare(`
      INSERT INTO artifacts (id, run_id, expires_at, size_bytes, content) VALUES (?, ?, ?, ?, ?)
    `);
    for (const item of originals) {
      if (!isApprovedOriginal(item.output))
        throw new Error('Original failed the retention allowlist');
      insert.run(
        item.id,
        runId,
        expires,
        Buffer.byteLength(item.output, 'utf8'),
        item.output,
      );
    }
  } catch (error) {
    throw new ArtifactWriteError('Required originals could not be stored', {
      cause: error,
    });
  }
}

export function recoverOriginal(
  db: DatabaseSync,
  projectId: string,
  id: string,
  now: string,
): string | undefined {
  if (schemaVersion(db) < 3) return undefined;
  const row = db
    .prepare(
      `
    SELECT a.content FROM artifacts a JOIN eval_runs r ON r.id = a.run_id
    WHERE a.id = ? AND r.project_id = ? AND a.expires_at > ?
  `,
    )
    .get(id, projectId, now);
  return typeof row?.content === 'string' && isApprovedOriginal(row.content)
    ? row.content
    : undefined;
}
