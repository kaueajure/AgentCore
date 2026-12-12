import type { DatabaseSync } from 'node:sqlite';
import type { MetricReading } from '../core/contracts.js';
import type {
  RetainedOriginal,
  Transformation,
} from '../evaluation/context.js';
import type {
  BenchmarkRun,
  RunMetadata,
  TrialResult,
} from '../evaluation/run.js';
import { usageReadings } from '../metrics/usage.js';
import type { UsageSnapshot } from '../metrics/usage.js';
import { storeOriginals } from './artifacts.js';
import { schemaVersion, transaction } from './sqlite.js';

export function storeBenchmark(
  db: DatabaseSync,
  run: BenchmarkRun,
  originals: RetainedOriginal[],
): void {
  const { tasks, trials, transformations, ...metadata } = run;
  transaction(db, 'write', () => {
    db.prepare(
      'INSERT INTO eval_runs (id, project_id, metadata) VALUES (?, ?, ?)',
    ).run(run.runId, run.projectId, JSON.stringify(metadata));
    const task = db.prepare(
      'INSERT INTO tasks (run_id, id, ordinal, snapshot) VALUES (?, ?, ?, ?)',
    );
    const result = db.prepare(`
      INSERT INTO eval_results (run_id, task_id, repetition, strategy, ordinal, result)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    tasks.forEach((item, index) =>
      task.run(run.runId, item.id, index, JSON.stringify(item)),
    );
    trials.forEach((item, index) =>
      result.run(
        run.runId,
        item.taskId,
        item.repetition,
        item.strategy,
        index,
        JSON.stringify(item),
      ),
    );
    const detail = db.prepare(
      'INSERT INTO transformations (run_id, ordinal, detail) VALUES (?, ?, ?)',
    );
    transformations.forEach((item, index) =>
      detail.run(run.runId, index, JSON.stringify(item)),
    );
    storeOriginals(db, run.runId, originals);
  });
}

export function getBenchmark(
  db: DatabaseSync,
  id?: string,
): BenchmarkRun | undefined {
  if (schemaVersion(db) < 2) return undefined;
  return transaction(db, 'read', () => {
    const runId = id ?? listBenchmarks(db, 1, 0)[0]?.id;
    if (!runId) return undefined;
    const row = db
      .prepare('SELECT metadata FROM eval_runs WHERE id = ?')
      .get(runId);
    if (typeof row?.metadata !== 'string') return undefined;
    const metadata = JSON.parse(row.metadata) as RunMetadata;
    const tasks = db
      .prepare('SELECT snapshot FROM tasks WHERE run_id = ? ORDER BY ordinal')
      .all(runId)
      .map(
        (entry) =>
          JSON.parse(String(entry.snapshot)) as BenchmarkRun['tasks'][number],
      );
    const trials = db
      .prepare(
        'SELECT result FROM eval_results WHERE run_id = ? ORDER BY ordinal',
      )
      .all(runId)
      .map((entry) => JSON.parse(String(entry.result)) as TrialResult);
    const transformations =
      schemaVersion(db) < 3
        ? []
        : db
            .prepare(
              'SELECT detail FROM transformations WHERE run_id = ? ORDER BY ordinal',
            )
            .all(runId)
            .map((entry) => JSON.parse(String(entry.detail)) as Transformation);
    return { ...metadata, tasks, trials, transformations };
  });
}

export function listBenchmarks(
  db: DatabaseSync,
  limit: number,
  offset: number,
) {
  if (schemaVersion(db) < 2) return [];
  return db
    .prepare(
      `
    SELECT id, json_extract(metadata, '$.fixtureId') AS fixture,
      json_extract(metadata, '$.recordedAt') AS recorded
    FROM eval_runs ORDER BY recorded DESC, id DESC LIMIT ? OFFSET ?
  `,
    )
    .all(limit, offset)
    .map((row) => ({
      id: String(row.id),
      fixture: String(row.fixture),
      recorded: String(row.recorded),
    }));
}

export function getBenchmarkUsage(
  db: DatabaseSync,
  sessions: string[],
): Map<string, MetricReading[]> {
  return transaction(db, 'read', () => {
    const statement = db.prepare(
      'SELECT source, values_json FROM usage_metrics WHERE session_id = ?',
    );
    const usage = new Map<string, MetricReading[]>();
    for (const session of sessions) {
      const item = statement.get(session);
      if (
        typeof item?.source === 'string' &&
        typeof item.values_json === 'string'
      ) {
        usage.set(
          session,
          usageReadings(
            session,
            item.source,
            JSON.parse(item.values_json) as UsageSnapshot['values'],
          ),
        );
      }
    }
    return usage;
  });
}
