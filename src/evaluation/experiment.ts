import { z } from 'zod';
import type { UsageSnapshot } from '../metrics/usage.js';
import type { CodexDiagnostic } from '../adapters/codex-diagnostics.js';

export class ExperimentError extends Error {}

const digest = z.string().regex(/^[0-9a-f]{64}$/);
export const experimentId = z.uuid();
const check = z.strictObject({
  id: z.string(),
  kind: z.enum(['acceptance', 'regression']),
  passed: z.boolean(),
});
export const verification = z.object({
  schemaVersion: z.literal(1),
  mode: z.literal('candidate-verification'),
  id: z.string(),
  sourceDigest: digest,
  passed: z.boolean(),
  checks: z.array(check).min(1).max(32),
});
export type Verification = z.infer<typeof verification>;

export interface ExperimentDiagnostics {
  process: {
    started: boolean | null;
    termination:
      | 'exit'
      | 'signal'
      | 'timeout'
      | 'spawn-error'
      | 'stdin-error'
      | 'preflight'
      | 'interrupted';
    signal: string | null;
    spawnError: string | null;
  };
  stderr: { present: boolean; truncated: boolean };
  reasons: CodexDiagnostic[];
  modelAccepted: boolean | null;
  modelFinished: boolean | null;
  mcp: {
    serverStarted: boolean | null;
    toolDiscovered: boolean | null;
    callAttempted: boolean | null;
    callCompleted: boolean | null;
    serverReplied: boolean | null;
    responseReceived: boolean | null;
    assessment:
      | 'used'
      | 'not-used'
      | 'infrastructure-failure'
      | 'tool-failure'
      | 'not-reached'
      | 'unknown';
  } | null;
}

export interface Experiment {
  schemaVersion: 1;
  id: string;
  task: string;
  purpose: 'task' | 'mcp-smoke';
  arm: 'baseline' | 'agentcore';
  strategy: 'identity' | 'codex-live-filter-unavailable';
  state: 'running' | 'finished' | 'interrupted' | 'unavailable';
  startedAt: string;
  finishedAt: string | null;
  agentcoreVersion: string;
  agentVersion: string | null;
  requestedModel: string;
  reportedModel: null;
  platform: string;
  nodeVersion: string;
  suiteDigest: string;
  promptDigest: string | null;
  initialDigest: string | null;
  conditionsDigest: string | null;
  finalDigest: string | null;
  timeoutMs: number;
  ownerPid: number | null;
  childPid: number | null;
  exitCode: number | null;
  elapsedMs: number | null;
  outcome: 'completed' | 'failed' | null;
  tools: {
    commands: number;
    mcp: number;
    observedItems: number;
    errors: number;
    agentcoreSummarySucceeded: boolean;
  } | null;
  errors: string[];
  usage: UsageSnapshot | null;
  billedCost: null;
  verification: Verification | null;
  diagnostics?: ExperimentDiagnostics;
}

export const unavailableStrategy = 'no-validated-codex-output-transformation';

export function compareExperiments(runs: Experiment[]) {
  const groups = new Map<
    string,
    {
      task: string;
      model: string;
      attempts: number;
      verified: number;
      rejected: number;
    }
  >();
  for (const run of runs) {
    if (
      !run.conditionsDigest ||
      run.purpose !== 'task' ||
      run.arm !== 'baseline'
    )
      continue;
    const group = groups.get(run.conditionsDigest) ?? {
      task: run.task,
      model: run.requestedModel,
      attempts: 0,
      verified: 0,
      rejected: 0,
    };
    group.attempts++;
    if (run.verification?.passed === true) group.verified++;
    if (run.verification?.passed === false) group.rejected++;
    groups.set(run.conditionsDigest, group);
  }
  return {
    status: 'unavailable' as const,
    reason: unavailableStrategy,
    baselineGroups: [...groups.entries()].map(([conditionsDigest, group]) => ({
      conditionsDigest,
      ...group,
    })),
    comparablePairs: 0,
  };
}
