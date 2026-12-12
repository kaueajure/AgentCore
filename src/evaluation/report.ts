import type { AttemptResult, BenchmarkRun, TrialResult } from './run.js';

function percentiles(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return null;
  const rank = (percentile: number) =>
    sorted[Math.ceil(sorted.length * percentile) - 1]!;
  const median =
    sorted[Math.floor((sorted.length - 1) / 2)]! / 2 +
    sorted[Math.floor(sorted.length / 2)]! / 2;
  return { samples: sorted.length, median, p95: rank(0.95) };
}

function totalCost(attempts: AttemptResult[], completed: number) {
  const costs = attempts.flatMap((attempt) =>
    attempt.cost ? [attempt.cost] : [],
  );
  const coverage = { available: costs.length, attempts: attempts.length };
  if (!completed)
    return {
      status: 'unavailable',
      reason: 'no-verified-completions',
      coverage,
    } as const;
  if (costs.length !== attempts.length)
    return {
      status: 'unavailable',
      reason: 'missing-costs',
      coverage,
    } as const;
  const [first] = costs;
  if (
    !first ||
    costs.some(
      (cost) =>
        cost.basis !== first.basis ||
        cost.source !== first.source ||
        cost.origin !== first.origin,
    )
  )
    return {
      status: 'unavailable',
      reason: 'incompatible-cost-sources',
      coverage,
    } as const;
  const total = costs.reduce((sum, cost) => sum + BigInt(cost.usdMicros), 0n);
  if (total > BigInt(Number.MAX_SAFE_INTEGER))
    return {
      status: 'unavailable',
      reason: 'unsafe-cost-total',
      coverage,
    } as const;
  return {
    status: 'available',
    coverage,
    basis: first.basis,
    source: first.source,
    origin: first.origin,
    totalUsdMicros: Number(total),
    usdMicrosPerVerifiedCompletion: Number(total) / completed,
  } as const;
}

function summarize(strategy: string, trials: TrialResult[]) {
  const scheduled = trials.filter((trial) => trial.strategy === strategy);
  const available = scheduled.filter(
    (trial) => trial.verdict !== 'unavailable',
  );
  const completed = available.filter(
    (trial) => trial.verdict === 'passed',
  ).length;
  const attempts = available.flatMap((trial) => trial.attempts);
  const replay = available.flatMap((trial) =>
    trial.replay ? [trial.replay] : [],
  );
  const observedElapsed = available.flatMap((trial) => {
    const times = trial.attempts.map((attempt) => attempt.executionMs);
    return times.every((time) => time !== null)
      ? [times.reduce((sum, time) => sum + time, 0)]
      : [];
  });
  return {
    strategy,
    scheduled: scheduled.length,
    available: available.length,
    completed,
    failed: available.length - completed,
    unavailable: scheduled.length - available.length,
    successRate: available.length ? completed / available.length : null,
    attempts: attempts.length,
    regressions: attempts
      .flatMap((attempt) => attempt.checks)
      .filter((check) => check.kind === 'regression' && !check.passed).length,
    cost: totalCost(attempts, completed),
    replayOverheadMs: percentiles(replay.map((item) => item.overheadMs)),
    fixtureExecutionMs: percentiles(observedElapsed),
  };
}

export function benchmarkPairs(run: BenchmarkRun) {
  const baseline = run.strategies.find(
    (strategy) => strategy.mode === 'identity',
  );
  const identity = new Map(
    run.trials
      .filter((trial) => trial.strategy === baseline?.id)
      .map((trial) => [`${trial.taskId}:${trial.repetition}`, trial]),
  );
  const comparisons = run.strategies
    .filter((strategy) => strategy !== baseline)
    .map((strategy) => {
      const pairs = run.trials
        .filter(
          (trial) => trial.strategy === strategy.id && trial.replay !== null,
        )
        .flatMap((trial) => {
          const base = identity.get(`${trial.taskId}:${trial.repetition}`);
          return base?.replay && trial.replay
            ? [{ base, trial, before: base.replay, after: trial.replay }]
            : [];
        });
      return { strategy: strategy.id, pairs };
    });
  return comparisons;
}

export function benchmarkReport(run: BenchmarkRun) {
  const comparisons = benchmarkPairs(run).map(({ strategy, pairs }) => ({
    strategy,
    pairedRepetitions: pairs.length,
    outputByteDelta: pairs.length
      ? pairs.reduce(
          (sum, pair) => sum + pair.after.outputBytes - pair.before.outputBytes,
          0,
        )
      : null,
    successRateDelta: pairs.length
      ? pairs.reduce(
          (sum, { base, trial }) =>
            sum +
            Number(trial.verdict === 'passed') -
            Number(base.verdict === 'passed'),
          0,
        ) / pairs.length
      : null,
  }));
  return {
    ...run,
    mode: 'offline-replay' as const,
    summaries: run.strategies.map((strategy) =>
      summarize(strategy.id, run.trials),
    ),
    comparisons,
  };
}

export function renderBenchmark(run: BenchmarkRun, json: boolean): string {
  const report = benchmarkReport(run);
  if (json) return JSON.stringify(report, null, 2) + '\n';
  const strategies = report.summaries.map((item) => {
    const cost =
      item.cost.status === 'available'
        ? `${item.cost.usdMicrosPerVerifiedCompletion} USD micros (${item.cost.basis}, ${item.cost.origin})`
        : `unavailable (${item.cost.reason})`;
    const rate =
      item.successRate === null
        ? 'unavailable'
        : `${(100 * item.successRate).toFixed(1)}%`;
    const overhead = item.replayOverheadMs
      ? `${item.replayOverheadMs.median.toFixed(3)} ms`
      : 'unavailable';
    const pairing = report.comparisons.find(
      (comparison) => comparison.strategy === item.strategy,
    );
    const transformations = run.transformations.filter(
      (record) => record.strategy === item.strategy,
    );
    const filtered = transformations.filter(
      (record) => record.decision === 'filtered',
    ).length;
    return [
      `${item.strategy}: ${item.completed}/${item.available} verified (${rate}), ${item.unavailable} unavailable`,
      `  Cost per verified completion: ${cost}`,
      `  Median replay overhead: ${overhead}`,
      ...(transformations.length
        ? [
            `  Progress filter: ${filtered} filtered, ${transformations.length - filtered} passed through`,
          ]
        : []),
      ...(pairing
        ? [
            `  Output byte delta vs. identity: ${pairing.outputByteDelta ?? 'unavailable'} (${pairing.pairedRepetitions} paired)`,
          ]
        : []),
    ].join('\n');
  });
  return (
    [`Offline benchmark ${run.runId} (${run.fixtureId})`, ...strategies].join(
      '\n',
    ) + '\n'
  );
}
