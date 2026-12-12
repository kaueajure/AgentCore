import { describe, expect, it } from 'vitest';
import { eventEnvelopeSchema, metricReadingSchema } from '../../src/index.js';

const event = {
  schemaVersion: 1,
  id: 'event-1',
  platform: 'claude-code',
  projectId: 'project-1',
  sessionId: 'session-1',
  observedAt: '2026-12-11T20:00:00.000Z',
  source: 'claude-code.hook',
  identityQuality: 'observation-only',
} as const;

const reportedInput = {
  schemaVersion: 1,
  kind: 'input_tokens',
  scope: 'session',
  subjectId: 'session-1',
  unit: 'tokens',
  source: 'claude-code.headless',
  coverage: 'complete',
  status: 'available',
  basis: 'provider-reported',
  value: 0,
};

describe('normalized event contract', () => {
  it('accepts a local observation without inventing a provider timestamp', () => {
    const result = eventEnvelopeSchema.parse(event);

    expect(result).toEqual(event);
    expect(result.sourceTimestamp).toBeUndefined();
  });

  it('requires a key for deduplication and prevents ambiguous keys on other observations', () => {
    expect(
      eventEnvelopeSchema.safeParse({
        ...event,
        identityQuality: 'deduplicable',
      }).success,
    ).toBe(false);
    expect(
      eventEnvelopeSchema.safeParse({ ...event, dedupeKey: 'key-1' }).success,
    ).toBe(false);
    expect(
      eventEnvelopeSchema.parse({
        ...event,
        identityQuality: 'deduplicable',
        dedupeKey: 'key-1',
      }),
    ).toMatchObject({ dedupeKey: 'key-1' });
  });

  it('rejects unsupported versions, invalid timestamps and undeclared fields', () => {
    expect(
      eventEnvelopeSchema.safeParse({ ...event, schemaVersion: 2 }).success,
    ).toBe(false);
    expect(
      eventEnvelopeSchema.safeParse({ ...event, observedAt: '2026-12-11' })
        .success,
    ).toBe(false);
    expect(
      eventEnvelopeSchema.safeParse({ ...event, tool_input: {} }).success,
    ).toBe(false);
  });
});

describe('metric reading contract', () => {
  it('distinguishes measured zero from missing data', () => {
    expect(metricReadingSchema.parse(reportedInput)).toMatchObject({
      status: 'available',
      value: 0,
    });

    const { basis, value, ...metadata } = reportedInput;
    const missing = {
      ...metadata,
      coverage: 'unknown',
      status: 'unavailable',
      reason: 'missing',
    };

    expect(metricReadingSchema.parse(missing)).toEqual(missing);
    expect(
      metricReadingSchema.safeParse({ ...missing, value, basis }).success,
    ).toBe(false);
  });

  it.each([-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid token count %s',
    (value) => {
      expect(
        metricReadingSchema.safeParse({ ...reportedInput, value }).success,
      ).toBe(false);
    },
  );

  it('rejects incompatible units and accepts an estimated cost with distinct provenance', () => {
    expect(
      metricReadingSchema.safeParse({ ...reportedInput, unit: 'bytes' })
        .success,
    ).toBe(false);
    const estimated = {
      ...reportedInput,
      kind: 'cost',
      unit: 'usd_micros',
      basis: 'provider-estimated',
      value: 123,
    };

    expect(metricReadingSchema.parse(estimated)).toMatchObject({
      status: 'available',
      basis: 'provider-estimated',
    });
  });
});
