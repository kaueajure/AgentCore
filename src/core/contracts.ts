import { z } from 'zod';

const identifier = z.string().min(1);
const eventFields = {
  schemaVersion: z.literal(1),
  id: identifier,
  platform: identifier,
  projectId: identifier,
  sessionId: identifier,
  source: identifier,
  observedAt: z.iso.datetime(),
  sourceTimestamp: z.iso.datetime().optional(),
};

/** Metadata shared by version 1 events. Event types will extend this envelope. */
export const eventEnvelopeSchema = z.discriminatedUnion('identityQuality', [
  z.strictObject({
    ...eventFields,
    identityQuality: z.literal('deduplicable'),
    dedupeKey: identifier,
  }),
  z.strictObject({
    ...eventFields,
    identityQuality: z.literal('observation-only'),
  }),
]);

export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;

const metricUnits = {
  input_tokens: 'tokens',
  output_tokens: 'tokens',
  reasoning_output_tokens: 'tokens',
  cache_read_tokens: 'tokens',
  cache_creation_tokens: 'tokens',
  cost: 'usd_micros',
  duration: 'milliseconds',
  output_size: 'bytes',
} as const;

const metricFields = {
  schemaVersion: z.literal(1),
  kind: z.enum(Object.keys(metricUnits) as (keyof typeof metricUnits)[]),
  unit: z.enum(['tokens', 'usd_micros', 'milliseconds', 'bytes']),
  scope: z.enum(['session', 'task', 'tool', 'run']),
  subjectId: identifier,
  source: identifier,
  coverage: z.enum(['complete', 'partial', 'unknown']),
};

/** A normalized reading with explicit availability, coverage and provenance. */
export const metricReadingSchema = z
  .discriminatedUnion('status', [
    z.strictObject({
      ...metricFields,
      status: z.literal('available'),
      basis: z.enum([
        'measured-locally',
        'provider-reported',
        'provider-estimated',
        'locally-estimated',
        'billing-reported',
      ]),
      value: z.number().nonnegative(),
    }),
    z.strictObject({
      ...metricFields,
      status: z.literal('unavailable'),
      reason: identifier,
    }),
  ])
  .refine((reading) => reading.unit === metricUnits[reading.kind], {
    path: ['unit'],
    message: 'Unit does not match metric kind',
  })
  .refine(
    (reading) =>
      reading.status === 'unavailable' ||
      reading.unit === 'milliseconds' ||
      Number.isSafeInteger(reading.value),
    { path: ['value'], message: 'This unit requires a safe integer value' },
  );

export type MetricReading = z.infer<typeof metricReadingSchema>;
