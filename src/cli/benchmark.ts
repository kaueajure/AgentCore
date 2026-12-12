import type { MetricReading } from '../core/contracts.js';
import { loadManifest } from '../evaluation/manifest.js';
import { renderBenchmark } from '../evaluation/report.js';
import { executeReplay } from '../evaluation/run.js';
import { ArtifactWriteError, recoverOriginal } from '../storage/artifacts.js';
import {
  getBenchmark,
  getBenchmarkUsage,
  storeBenchmark,
} from '../storage/benchmarks.js';
import { projectFor } from '../storage/project.js';
import { openStore } from '../storage/sqlite.js';
import type { ProjectOptions } from './observability.js';

export interface BenchmarkOptions extends ProjectOptions {
  json?: boolean;
  filterProgress?: boolean;
  retainOriginals?: boolean;
}

export async function runBenchmark(
  path: string,
  version: string,
  options: BenchmarkOptions,
) {
  const { manifest, digest, root } = loadManifest(path);
  const project = projectFor(options.project, options.dataDir);
  const sessions = manifest.trials.flatMap((trial) =>
    trial.arms.flatMap((arm) =>
      arm.attempts.flatMap((attempt) =>
        attempt.sessionId ? [attempt.sessionId] : [],
      ),
    ),
  );
  const input = sessions.length ? await openStore(project, 'read') : undefined;
  let usage: ReadonlyMap<string, MetricReading[]>;
  try {
    usage = input
      ? getBenchmarkUsage(input, sessions)
      : new Map<string, MetricReading[]>();
  } finally {
    input?.close();
  }
  const evaluate = (recovery: 'off' | 'required' | 'unavailable') =>
    executeReplay(manifest, root, digest, project.id, version, usage, {
      enabled: options.filterProgress ?? false,
      recovery,
    });
  let evaluation = evaluate(options.retainOriginals ? 'required' : 'off');
  const output = await openStore(project, 'write');
  if (!output) throw new Error('Database unavailable');
  try {
    try {
      storeBenchmark(output, evaluation.run, evaluation.originals);
    } catch (error) {
      if (!(error instanceof ArtifactWriteError)) throw error;
      evaluation = evaluate('unavailable');
      storeBenchmark(output, evaluation.run, evaluation.originals);
    }
  } finally {
    output.close();
  }
  const { run } = evaluation;
  return {
    report: renderBenchmark(run, options.json ?? false),
    failed: run.trials.some((trial) => trial.verdict === 'failed'),
  };
}

export async function showOriginal(
  id: string,
  options: ProjectOptions,
): Promise<string | undefined> {
  const project = projectFor(options.project, options.dataDir);
  const db = await openStore(project, 'read');
  if (!db) return undefined;
  try {
    return recoverOriginal(db, project.id, id, new Date().toISOString());
  } finally {
    db.close();
  }
}

export async function showBenchmark(
  id: string,
  options: BenchmarkOptions,
): Promise<string | undefined> {
  const project = projectFor(options.project, options.dataDir);
  const db = await openStore(project, 'read');
  if (!db) return undefined;
  try {
    const result = getBenchmark(db, id);
    return result ? renderBenchmark(result, options.json ?? false) : undefined;
  } finally {
    db.close();
  }
}
