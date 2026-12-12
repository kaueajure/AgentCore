import type { MetricReading } from '../core/contracts.js';

const kinds = [
  'input_tokens',
  'output_tokens',
  'cache_read_tokens',
  'cache_creation_tokens',
  'cost',
] as const;
type UsageKind = (typeof kinds)[number];

export interface UsageSnapshot {
  sessionId: string;
  source: string;
  values: Record<UsageKind, number | null> & {
    reasoning_output_tokens?: number | null;
  };
}

export function usageReadings(
  sessionId: string,
  source: string,
  values: UsageSnapshot['values'] | null,
): MetricReading[] {
  const measurements = Object.hasOwn(values ?? {}, 'reasoning_output_tokens')
    ? [...kinds, 'reasoning_output_tokens' as const]
    : kinds;
  return measurements.map((kind) => {
    const value = values?.[kind] ?? null;
    const reading = {
      schemaVersion: 1,
      scope: 'session',
      subjectId: sessionId,
      kind,
      unit: kind === 'cost' ? 'usd_micros' : 'tokens',
      source,
    } as const;
    return value === null
      ? {
          ...reading,
          status: 'unavailable',
          coverage: 'unknown',
          reason: values ? 'field-not-reported' : 'no-usage-snapshot',
        }
      : {
          ...reading,
          status: 'available',
          coverage: 'complete',
          basis: kind === 'cost' ? 'provider-estimated' : 'provider-reported',
          value,
        };
  });
}
