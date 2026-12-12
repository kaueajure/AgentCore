import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import type { MetricReading } from '../core/contracts.js';
import { transformTrace } from './context.js';
import type {
  ContextOptions,
  RetainedOriginal,
  Transformation,
} from './context.js';
import type { CostEvidence, FileRef, Manifest } from './manifest.js';
import { fixtureReader } from './manifest.js';
import { measureReplay, readTrace } from './replay.js';
import type { ReplayMeasurement } from './replay.js';

type Task = Manifest['tasks'][number];
type Candidate = Manifest['trials'][number]['arms'][number]['attempts'][number];
type Strategy = Manifest['strategies'][number];

export interface AttemptResult {
  number: number;
  sessionId: string | null;
  verdict: 'passed' | 'failed' | 'not-run';
  failure:
    | 'tool'
    | 'model'
    | 'infrastructure'
    | 'incomplete'
    | 'unknown'
    | 'task'
    | null;
  checks: { id: string; kind: 'acceptance' | 'regression'; passed: boolean }[];
  cost: (CostEvidence & { origin: 'fixture' | 'local-session' }) | null;
  usage: MetricReading[] | null;
  executionMs: number | null;
  interventions: number | null;
}

export interface TrialResult {
  taskId: string;
  repetition: number;
  strategy: string;
  verdict: 'passed' | 'failed' | 'unavailable';
  replay: ReplayMeasurement | null;
  attempts: AttemptResult[];
}

export interface RunMetadata {
  schemaVersion: 1;
  runId: string;
  projectId: string;
  fixtureId: string;
  manifestDigest: string;
  recordedAt: string;
  runtime: { node: string; platform: string; arch: string; toolkit: string };
  configuration: Manifest['configuration'];
  context?: ContextOptions;
  strategies: Strategy[];
}

export interface BenchmarkRun extends RunMetadata {
  tasks: {
    id: string;
    repository: string;
    initialCommit: string | null;
    criteria: string[];
  }[];
  trials: TrialResult[];
  transformations: Transformation[];
}

function verify(
  task: Task,
  candidate: Candidate,
  number: number,
  usage: MetricReading[] | null,
  read: (file: FileRef) => unknown,
): AttemptResult {
  const checks = candidate.failure
    ? []
    : task.checks.map((check) => {
        const artifact = Object.hasOwn(candidate.artifacts, check.id)
          ? candidate.artifacts[check.id]
          : undefined;
        return {
          id: check.id,
          kind: check.kind,
          passed:
            !!artifact && isDeepStrictEqual(read(artifact), check.expected),
        };
      });
  const verdict = candidate.failure
    ? 'not-run'
    : checks.every((check) => check.passed)
      ? 'passed'
      : 'failed';
  const reading = usage?.find(
    (item) => item.kind === 'cost' && item.status === 'available',
  );
  let cost: AttemptResult['cost'] = null;
  if (candidate.cost) cost = { ...candidate.cost, origin: 'fixture' };
  if (
    reading?.status === 'available' &&
    reading.basis === 'provider-estimated'
  ) {
    cost = {
      basis: reading.basis,
      source: reading.source,
      usdMicros: reading.value,
      origin: 'local-session',
    };
  }
  return {
    number,
    sessionId: candidate.sessionId ?? null,
    verdict,
    failure: candidate.failure ?? (verdict === 'failed' ? 'task' : null),
    checks,
    cost,
    usage,
    executionMs: candidate.executionMs ?? null,
    interventions: candidate.interventions ?? null,
  };
}

export function executeReplay(
  manifest: Manifest,
  root: string,
  manifestDigest: string,
  projectId: string,
  toolkit: string,
  usage: ReadonlyMap<string, MetricReading[]>,
  context: ContextOptions,
): { run: BenchmarkRun; originals: RetainedOriginal[] } {
  const read = fixtureReader(root);
  const transformations: Transformation[] = [];
  const originals: RetainedOriginal[] = [];
  const tasks = new Map(manifest.tasks.map((task) => [task.id, task]));
  const trials = manifest.trials.flatMap((trial) => {
    const task = tasks.get(trial.task);
    if (!task) throw new Error('Unknown benchmark task');
    const input = readTrace(read(trial.input));
    const arms = new Map(trial.arms.map((arm) => [arm.strategy, arm]));
    return manifest.strategies.map((strategy): TrialResult => {
      const arm = arms.get(strategy.id);
      const identity = {
        taskId: task.id,
        repetition: trial.repetition,
        strategy: strategy.id,
      };
      if (!arm)
        return {
          ...identity,
          verdict: 'unavailable',
          replay: null,
          attempts: [],
        };
      const output = arm.progressTools
        ? transformTrace(
            input,
            arm.progressTools,
            identity,
            context,
            transformations,
            originals,
          )
        : arm.output
          ? readTrace(read(arm.output))
          : input;
      const replay = measureReplay(input, output, task.requiredOutput);
      const attempts = arm.attempts.map((attempt, index) =>
        verify(
          task,
          attempt,
          index + 1,
          usage.get(attempt.sessionId ?? '') ?? null,
          read,
        ),
      );
      const success =
        replay.integrity === 'preserved' &&
        attempts.some((attempt) => attempt.verdict === 'passed');
      return {
        ...identity,
        verdict: success ? 'passed' : 'failed',
        replay,
        attempts,
      };
    });
  });
  const run: BenchmarkRun = {
    schemaVersion: 1,
    runId: randomUUID(),
    projectId,
    fixtureId: manifest.id,
    manifestDigest,
    recordedAt: new Date().toISOString(),
    runtime: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      toolkit,
    },
    configuration: manifest.configuration,
    ...(manifest.strategies.some((strategy) => strategy.mode === 'progress')
      ? { context }
      : {}),
    strategies: manifest.strategies,
    tasks: manifest.tasks.map((task) => ({
      id: task.id,
      repository: task.repository,
      initialCommit: task.initialCommit,
      criteria: task.checks.map((check) => check.id),
    })),
    trials,
    transformations,
  };
  return { run, originals };
}
