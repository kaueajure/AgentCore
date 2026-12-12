import {
  normalizeClaudeHook,
  normalizeClaudeUsage,
  claudePlatform,
  usageSource,
} from '../adapters/claude-code.js';
import type { MetricReading } from '../core/contracts.js';
import type { UsageSnapshot } from '../metrics/usage.js';
import { projectFor } from '../storage/project.js';
import { openStore, storeObservation, storeUsage } from '../storage/sqlite.js';
import { readSessionReports } from '../storage/session-report.js';
import type { SessionReport } from '../storage/session-report.js';

export interface ProjectOptions {
  project: string;
  dataDir?: string;
}

export async function ingestHook(
  input: unknown,
  options: ProjectOptions,
): Promise<void> {
  const project = projectFor(options.project, options.dataDir);
  const event = normalizeClaudeHook(
    input,
    project.id,
    new Date().toISOString(),
  );
  const db = await openStore(project, 'write');
  if (!db) throw new Error('Database unavailable');
  try {
    storeObservation(db, event);
  } finally {
    db.close();
  }
}

export async function importUsage(
  input: unknown,
  options: ProjectOptions & { replace?: boolean },
) {
  return importSnapshot(normalizeClaudeUsage(input), claudePlatform, options);
}

export async function importSnapshot(
  snapshot: UsageSnapshot,
  platform: string,
  options: ProjectOptions & { replace?: boolean },
) {
  const project = projectFor(options.project, options.dataDir);
  const db = await openStore(project, 'write');
  if (!db) throw new Error('Database unavailable');
  try {
    return storeUsage(
      db,
      project.id,
      platform,
      snapshot,
      new Date().toISOString(),
      options.replace ?? false,
    );
  } finally {
    db.close();
  }
}

export interface ReportOptions extends ProjectOptions {
  json?: boolean;
  session?: string;
  limit: number;
}

interface Report {
  schemaVersion: 1;
  projectId: string;
  sessions: SessionReport[];
}

export async function reportSessions(options: ReportOptions): Promise<string> {
  const project = projectFor(options.project, options.dataDir);
  const db = await openStore(project, 'read');
  let sessions: SessionReport[] = [];
  if (db) {
    try {
      sessions = readSessionReports(
        db,
        options.session,
        options.limit,
        usageSource,
      );
    } finally {
      db.close();
    }
  }
  const report: Report = { schemaVersion: 1, projectId: project.id, sessions };
  if (options.json) return JSON.stringify(report, null, 2) + '\n';
  if (sessions.length === 0) return 'No sessions found for this project.\n';
  return sessions.map(formatSession).join('\n\n') + '\n';
}

function metric(reading: MetricReading): string {
  if (reading.status === 'unavailable') return 'unavailable';
  const label = reading.coverage === 'partial' ? ', partial' : '';
  const value =
    reading.unit === 'usd_micros'
      ? (reading.value / 1_000_000).toFixed(6) + ' USD'
      : `${reading.value} ${reading.unit}`;
  return `${value} (${reading.basis}${label})`;
}

function formatSession(session: SessionReport): string {
  const { hooks, tools } = session;
  return [
    `Session ${session.sessionId} (${session.platform}, ${session.status})`,
    `  Hook deliveries recorded: ${hooks.total} (${hooks.starts} start, ${hooks.ends} end, ${hooks.compactStarts} pre-compact, ${hooks.compactEnds} post-compact)`,
    `  Tools observed: ${tools.observed} (${tools.succeeded} succeeded, ${tools.failed} failed, ${tools.incomplete} incomplete, ${tools.conflicts} conflicting)`,
    ...(tools.byCategory.length
      ? [
          `  Tool categories: ${tools.byCategory.map(({ category, observed }) => `${category} ${observed}`).join(', ')}`,
        ]
      : []),
    `  Interruptions: ${tools.interrupted}. Terminal without start: ${tools.terminalsWithoutStart}`,
    `  Tool execution time sum: ${metric(tools.duration)}`,
    `  UTF-8 text output size: ${metric(tools.textOutputSize)}`,
    ...session.usage.map(
      (reading) =>
        `  ${reading.kind === 'cost' ? 'Estimated cost' : reading.kind}: ${metric(reading)}`,
    ),
    `  Billed cost: ${metric(session.billedCost)}`,
  ].join('\n');
}
