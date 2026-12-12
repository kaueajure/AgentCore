import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import type { Observation } from '../events/observation.js';
import type { UsageSnapshot } from '../metrics/usage.js';
import { databasePath } from './project.js';
import type { Project } from './project.js';

const migrations = [
  `
  CREATE TABLE projects (id TEXT PRIMARY KEY) STRICT;
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    platform TEXT NOT NULL
  ) STRICT;
  CREATE TABLE events (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    schema_version INTEGER NOT NULL CHECK (schema_version = 1),
    source TEXT NOT NULL,
    dedupe_key TEXT,
    observed_at TEXT NOT NULL,
    type TEXT NOT NULL,
    tool_use_id TEXT,
    tool_category TEXT,
    duration_ms REAL,
    output_bytes INTEGER,
    interrupted INTEGER
  ) STRICT;
  CREATE UNIQUE INDEX event_identity ON events(dedupe_key) WHERE dedupe_key IS NOT NULL;
  CREATE INDEX session_events ON events(session_id, observed_at);
  CREATE TABLE usage_metrics (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id),
    source TEXT NOT NULL,
    digest TEXT NOT NULL,
    values_json TEXT NOT NULL,
    imported_at TEXT NOT NULL
  ) STRICT;
`,
  `
  CREATE TABLE eval_runs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    metadata TEXT NOT NULL
  ) STRICT;
  CREATE TABLE tasks (
    run_id TEXT NOT NULL REFERENCES eval_runs(id),
    id TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    snapshot TEXT NOT NULL,
    PRIMARY KEY (run_id, id)
  ) STRICT;
  CREATE TABLE eval_results (
    run_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    repetition INTEGER NOT NULL,
    strategy TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    result TEXT NOT NULL,
    PRIMARY KEY (run_id, task_id, repetition, strategy),
    FOREIGN KEY (run_id, task_id) REFERENCES tasks(run_id, id)
  ) STRICT;
`,
  `
  CREATE TABLE transformations (
    run_id TEXT NOT NULL REFERENCES eval_runs(id),
    ordinal INTEGER NOT NULL,
    detail TEXT NOT NULL,
    PRIMARY KEY (run_id, ordinal)
  ) STRICT;
  CREATE TABLE artifacts (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES eval_runs(id),
    expires_at TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 65536),
    content TEXT NOT NULL
  ) STRICT;
  CREATE INDEX artifact_expiration ON artifacts(expires_at);
`,
  `
  CREATE TABLE experiments (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    started_at TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('running', 'finished', 'interrupted', 'unavailable')),
    session_id TEXT UNIQUE,
    evidence TEXT NOT NULL
  ) STRICT;
  CREATE INDEX experiment_history ON experiments(project_id, started_at DESC, id DESC);
`,
] as const;

export function transaction<T>(
  db: DatabaseSync,
  mode: 'read' | 'write',
  run: () => T,
): T {
  db.exec(mode === 'write' ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function schemaVersion(db: DatabaseSync): number {
  return Number(db.prepare('PRAGMA user_version').get()?.user_version);
}

function verifyScope(db: DatabaseSync, project: Project): void {
  const version = schemaVersion(db);
  if (
    version < 1 ||
    version > migrations.length ||
    !db.prepare('SELECT 1 FROM projects WHERE id = ?').get(project.id)
  ) {
    throw new Error('Unsupported database schema or project');
  }
}

function busy(error: unknown): boolean {
  return (
    error instanceof Error &&
    'errcode' in error &&
    typeof error.errcode === 'number' &&
    [5, 6].includes(error.errcode & 255)
  );
}

async function initialize(db: DatabaseSync, project: Project): Promise<void> {
  const observedVersion = schemaVersion(db);
  if (observedVersion >= migrations.length) return;
  for (const retryMs of [20, 50, 0]) {
    try {
      if (observedVersion === 0) {
        const mode = db
          .prepare('PRAGMA journal_mode = WAL')
          .get()?.journal_mode;
        if (mode !== 'wal') throw new Error('WAL is unavailable');
      }
      transaction(db, 'write', () => {
        const version = schemaVersion(db);
        if (version !== 0) verifyScope(db, project);
        for (let index = version; index < migrations.length; index++) {
          const migration = migrations[index];
          if (!migration) throw new Error('Unsupported schema migration');
          db.exec(migration);
          if (index === 0)
            db.prepare('INSERT INTO projects (id) VALUES (?)').run(project.id);
          db.exec(`PRAGMA user_version = ${index + 1}`);
        }
      });
      return;
    } catch (error) {
      if (!retryMs || !busy(error)) throw error;
      await delay(retryMs);
    }
  }
}

export async function openStore(
  project: Project,
  mode: 'read' | 'write',
): Promise<DatabaseSync | undefined> {
  const path = databasePath(project, mode === 'write');
  if (!path) return undefined;
  const db = new DatabaseSync(path, {
    readOnly: mode === 'read',
    timeout: 350,
    enableForeignKeyConstraints: true,
  });
  try {
    if (mode === 'write') await initialize(db, project);
    verifyScope(db, project);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function ensureSession(
  db: DatabaseSync,
  projectId: string,
  platform: string,
  sessionId: string,
): void {
  const inserted = db
    .prepare(
      `
    INSERT INTO sessions (id, project_id, platform) VALUES (?, ?, ?)
    ON CONFLICT(id) DO NOTHING
  `,
    )
    .run(sessionId, projectId, platform);
  if (inserted.changes === 0) {
    const existing = db
      .prepare('SELECT project_id, platform FROM sessions WHERE id = ?')
      .get(sessionId);
    if (existing?.project_id !== projectId || existing.platform !== platform) {
      throw new Error(
        'Session identity belongs to another integration or project',
      );
    }
  }
}

export function storeObservation(db: DatabaseSync, event: Observation): void {
  transaction(db, 'write', () => {
    ensureSession(db, event.projectId, event.platform, event.sessionId);
    const tool = 'toolUseId' in event ? event : null;
    db.prepare(
      `
      INSERT INTO events (id, session_id, schema_version, source, dedupe_key, observed_at, type, tool_use_id, tool_category,
        duration_ms, output_bytes, interrupted)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
    `,
    ).run(
      event.id,
      event.sessionId,
      event.schemaVersion,
      event.source,
      event.identityQuality === 'deduplicable' ? event.dedupeKey : null,
      event.observedAt,
      event.type,
      tool?.toolUseId ?? null,
      tool?.toolCategory ?? null,
      tool?.durationMs ?? null,
      tool?.outputBytes ?? null,
      tool?.interrupted === undefined ? null : Number(tool.interrupted),
    );
  });
}

export type ImportResult = 'stored' | 'unchanged' | 'conflict' | 'replaced';

export function storeUsage(
  db: DatabaseSync,
  projectId: string,
  platform: string,
  snapshot: UsageSnapshot,
  importedAt: string,
  replace: boolean,
): ImportResult {
  const values = JSON.stringify(snapshot.values);
  const digest = createHash('sha256')
    .update(JSON.stringify([snapshot.source, values]))
    .digest('hex');

  return transaction(db, 'write', () => {
    ensureSession(db, projectId, platform, snapshot.sessionId);
    const existing = db
      .prepare('SELECT digest FROM usage_metrics WHERE session_id = ?')
      .get(snapshot.sessionId);
    if (existing?.digest === digest) return 'unchanged';
    if (existing && !replace) return 'conflict';

    db.prepare(
      `
      INSERT INTO usage_metrics (session_id, source, digest, values_json, imported_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        source = excluded.source, digest = excluded.digest,
        values_json = excluded.values_json, imported_at = excluded.imported_at
    `,
    ).run(snapshot.sessionId, snapshot.source, digest, values, importedAt);
    return existing ? 'replaced' : 'stored';
  });
}
