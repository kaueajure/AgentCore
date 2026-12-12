import type { DatabaseSync } from 'node:sqlite';
import type { MetricReading } from '../core/contracts.js';
import { usageReadings } from '../metrics/usage.js';
import type { UsageSnapshot } from '../metrics/usage.js';
import { transaction } from './sqlite.js';

export interface SessionReport {
  sessionId: string;
  platform: string;
  firstObservedAt: string | null;
  lastObservedAt: string | null;
  status: 'end-observed' | 'end-unobserved' | 'usage-only';
  hooks: {
    total: number;
    starts: number;
    ends: number;
    compactStarts: number;
    compactEnds: number;
  };
  tools: {
    observed: number;
    succeeded: number;
    failed: number;
    interrupted: number;
    incomplete: number;
    conflicts: number;
    terminalsWithoutStart: number;
    byCategory: { category: string; observed: number }[];
    duration: MetricReading;
    textOutputSize: MetricReading;
  };
  usageImportedAt: string | null;
  usage: MetricReading[];
  billedCost: MetricReading;
}

const toolSummary = `
  WITH calls AS (
    SELECT tool_use_id,
      COUNT(*) FILTER (WHERE type = 'tool.start') AS starts,
      COUNT(*) FILTER (WHERE type = 'tool.success') AS successes,
      COUNT(*) FILTER (WHERE type = 'tool.failure') AS failures,
      MAX(interrupted) AS interrupted, MAX(duration_ms) AS duration, MAX(output_bytes) AS bytes
    FROM events WHERE session_id = ? AND tool_use_id IS NOT NULL GROUP BY tool_use_id
  )
  SELECT COUNT(*) AS total,
    COUNT(*) FILTER (WHERE successes = 1 AND failures = 0) AS successes,
    COUNT(*) FILTER (WHERE failures = 1 AND successes = 0) AS failures,
    COUNT(*) FILTER (WHERE failures = 1 AND successes = 0 AND interrupted = 1) AS interruptions,
    COUNT(*) FILTER (WHERE successes + failures = 0) AS incomplete,
    COUNT(*) FILTER (WHERE successes + failures > 1) AS conflicts,
    COUNT(*) FILTER (WHERE starts = 0 AND successes + failures > 0) AS without_start,
    COUNT(duration) FILTER (WHERE successes + failures = 1) AS duration_count,
    SUM(duration) FILTER (WHERE successes + failures = 1) AS duration_sum,
    COUNT(bytes) FILTER (WHERE successes = 1 AND failures = 0) AS bytes_count,
    SUM(bytes) FILTER (WHERE successes = 1 AND failures = 0) AS bytes_sum
  FROM calls
`;

const hookSummary = `
  SELECT MIN(observed_at) AS first_seen, MAX(observed_at) AS last_seen, COUNT(*) AS total,
    COUNT(*) FILTER (WHERE type = 'session.start') AS starts,
    COUNT(*) FILTER (WHERE type = 'session.end') AS ends,
    COUNT(*) FILTER (WHERE type = 'compact.start') AS compact_starts,
    COUNT(*) FILTER (WHERE type = 'compact.end') AS compact_ends
  FROM events WHERE session_id = ?
`;

const toolsByCategory = `
  SELECT category, COUNT(*) AS observed FROM (
    SELECT CASE WHEN MIN(tool_category) = MAX(tool_category) THEN MIN(tool_category)
      ELSE 'Mixed' END AS category
    FROM events WHERE session_id = ? AND tool_use_id IS NOT NULL GROUP BY tool_use_id
  )
  GROUP BY category ORDER BY category
`;

function toolAggregate(
  sessionId: string,
  kind: 'duration' | 'output_size',
  value: number,
  measured: number,
  observed: number,
): MetricReading {
  const duration = kind === 'duration';
  const base = {
    schemaVersion: 1,
    scope: 'session',
    subjectId: sessionId,
    kind,
    unit: duration ? 'milliseconds' : 'bytes',
    source: duration ? 'hook.tool-duration' : 'hook.utf8-text-response',
  } as const;
  return measured === 0
    ? {
        ...base,
        status: 'unavailable',
        coverage: 'unknown',
        reason: 'no-eligible-observations',
      }
    : {
        ...base,
        status: 'available',
        value,
        coverage: measured === observed ? 'complete' : 'partial',
        basis: duration ? 'provider-reported' : 'measured-locally',
      };
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export function readSessionReports(
  db: DatabaseSync,
  session: string | undefined,
  limit: number,
  defaultUsageSource: string,
  offset = 0,
): SessionReport[] {
  return transaction(db, 'read', () => {
    const sessions = db
      .prepare(
        `
      SELECT s.id, s.platform, u.source, u.values_json, u.imported_at
      FROM sessions s LEFT JOIN usage_metrics u ON u.session_id = s.id
      WHERE (? IS NULL OR s.id = ?)
      ORDER BY MAX(
        COALESCE((SELECT MAX(observed_at) FROM events WHERE session_id = s.id), ''),
        COALESCE(u.imported_at, '')
      ) DESC, s.id
      LIMIT ? OFFSET ?
    `,
      )
      .all(session ?? null, session ?? null, limit, offset);
    const hooksFor = db.prepare(hookSummary);
    const toolsFor = db.prepare(toolSummary);
    const categoriesFor = db.prepare(toolsByCategory);

    return sessions.map((row) => {
      const sessionId = String(row.id);
      const hooks = hooksFor.get(sessionId);
      const tools = toolsFor.get(sessionId);
      const observed = Number(tools?.total);
      const total = Number(hooks?.total);
      const ends = Number(hooks?.ends);
      const values =
        typeof row.values_json === 'string'
          ? (JSON.parse(row.values_json) as UsageSnapshot['values'])
          : null;

      return {
        sessionId,
        platform: String(row.platform),
        firstObservedAt: text(hooks?.first_seen),
        lastObservedAt: text(hooks?.last_seen),
        status:
          ends > 0
            ? 'end-observed'
            : total > 0
              ? 'end-unobserved'
              : 'usage-only',
        hooks: {
          total,
          starts: Number(hooks?.starts),
          ends,
          compactStarts: Number(hooks?.compact_starts),
          compactEnds: Number(hooks?.compact_ends),
        },
        tools: {
          observed,
          succeeded: Number(tools?.successes),
          failed: Number(tools?.failures),
          interrupted: Number(tools?.interruptions),
          incomplete: Number(tools?.incomplete),
          conflicts: Number(tools?.conflicts),
          terminalsWithoutStart: Number(tools?.without_start),
          byCategory: categoriesFor.all(sessionId).map((item) => ({
            category: String(item.category),
            observed: Number(item.observed),
          })),
          duration: toolAggregate(
            sessionId,
            'duration',
            Number(tools?.duration_sum),
            Number(tools?.duration_count),
            observed,
          ),
          textOutputSize: toolAggregate(
            sessionId,
            'output_size',
            Number(tools?.bytes_sum),
            Number(tools?.bytes_count),
            observed,
          ),
        },
        usageImportedAt: text(row.imported_at),
        usage: usageReadings(
          sessionId,
          text(row.source) ?? defaultUsageSource,
          values,
        ),
        billedCost: {
          schemaVersion: 1,
          scope: 'session',
          subjectId: sessionId,
          kind: 'cost',
          unit: 'usd_micros',
          source: 'billing',
          status: 'unavailable',
          coverage: 'unknown',
          reason: 'billing-not-collected',
        },
      };
    });
  });
}
