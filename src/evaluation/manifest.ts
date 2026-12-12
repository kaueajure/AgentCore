import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { progressStrategy } from '../context/progress.js';

export const evaluationId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const relativePath = z
  .string()
  .max(300)
  .refine((path) =>
    path
      .split('/')
      .every(
        (part) =>
          part !== '' &&
          part !== '.' &&
          part !== '..' &&
          !/[\\:]/.test(part) &&
          [...part].every((char) => char.charCodeAt(0) >= 32),
      ),
  );
const file = z.strictObject({ path: relativePath, sha256: digest });
const counter = z.int().nonnegative();
const label = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[\w .:@/+()-]+$/);
const strategy = z.strictObject({
  id: evaluationId,
  version: label.nullable(),
  mode: z.enum(['identity', 'recorded', 'progress', 'unavailable']),
});
const check = z.strictObject({
  id: evaluationId,
  kind: z.enum(['acceptance', 'regression']),
  expected: z.json(),
});
const task = z.strictObject({
  id: evaluationId,
  repository: label,
  initialCommit: z
    .string()
    .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
    .nullable(),
  checks: z.array(check).min(1).max(20),
  requiredOutput: z.array(z.string().min(1).max(200)).max(20).default([]),
});

export const costEvidence = z.strictObject({
  basis: z.enum([
    'provider-estimated',
    'locally-estimated',
    'billing-reported',
  ]),
  source: evaluationId,
  usdMicros: counter,
});

const attempt = z.strictObject({
  artifacts: z.record(evaluationId, file).default({}),
  failure: z
    .enum(['tool', 'model', 'infrastructure', 'incomplete', 'unknown'])
    .optional(),
  sessionId: evaluationId.optional(),
  cost: costEvidence.optional(),
  executionMs: counter.optional(),
  interventions: counter.optional(),
});
const arm = z.strictObject({
  strategy: evaluationId,
  output: file.optional(),
  progressTools: z.array(evaluationId).min(1).max(16).optional(),
  attempts: z.array(attempt).min(1).max(5),
});

export const manifestSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    id: evaluationId,
    configuration: z.strictObject({
      agent: label.nullable(),
      model: label.nullable(),
      cache: z.enum(['cold', 'warm', 'unknown']),
    }),
    strategies: z.array(strategy).min(1).max(8),
    tasks: z.array(task).min(1).max(30),
    trials: z
      .array(
        z.strictObject({
          task: evaluationId,
          repetition: z.int().min(1).max(1000),
          input: file,
          arms: z.array(arm).min(1).max(8),
        }),
      )
      .min(1)
      .max(60),
  })
  .superRefine((manifest, ctx) => {
    const issue = (message: string) =>
      ctx.addIssue({ code: 'custom', message });
    const strategies = new Map(
      manifest.strategies.map((item) => [item.id, item.mode]),
    );
    if (
      manifest.strategies.some(
        (item) =>
          (item.mode !== 'unavailable' && item.version === null) ||
          (item.mode === 'progress' && item.version !== progressStrategy),
      )
    )
      issue('Runnable strategies must pin a version');
    const tasks = new Map(
      manifest.tasks.map((item) => [
        item.id,
        new Set(item.checks.map((criterion) => criterion.id)),
      ]),
    );
    if (
      strategies.size !== manifest.strategies.length ||
      tasks.size !== manifest.tasks.length
    )
      issue('Duplicate strategy or task');
    const identities = manifest.strategies.filter(
      (item) => item.mode === 'identity',
    );
    if (identities.length !== 1)
      issue('Exactly one identity strategy is required');
    for (const item of manifest.tasks) {
      if (
        tasks.get(item.id)?.size !== item.checks.length ||
        !item.checks.some((entry) => entry.kind === 'acceptance')
      ) {
        issue('Each task requires unique checks and an acceptance criterion');
      }
    }
    const sessions = new Set<string>();
    const repetitions = new Set<string>();
    const scheduled = new Set<string>();
    let attempts = 0;
    for (const trial of manifest.trials) {
      const criteria = tasks.get(trial.task);
      const key = trial.task + ':' + trial.repetition;
      if (!criteria || repetitions.has(key))
        issue('Unknown task or duplicate repetition');
      scheduled.add(trial.task);
      repetitions.add(key);
      const armIds = new Set(trial.arms.map((entry) => entry.strategy));
      if (
        armIds.size !== trial.arms.length ||
        !armIds.has(identities[0]?.id ?? '')
      )
        issue('Each trial requires a unique identity arm');
      for (const entry of trial.arms) {
        const mode = strategies.get(entry.strategy);
        if (
          !mode ||
          mode === 'unavailable' ||
          (mode === 'recorded') !== Boolean(entry.output) ||
          (mode === 'progress') !== Boolean(entry.progressTools) ||
          (entry.progressTools &&
            new Set(entry.progressTools).size !== entry.progressTools.length)
        )
          issue('Invalid strategy evidence');
        for (const candidate of entry.attempts) {
          attempts++;
          if (candidate.sessionId) {
            if (sessions.has(candidate.sessionId) || candidate.cost)
              issue('Ambiguous session cost attribution');
            sessions.add(candidate.sessionId);
          }
          if (Object.keys(candidate.artifacts).some((id) => !criteria?.has(id)))
            issue('Unknown artifact criterion');
          if (candidate.failure && Object.keys(candidate.artifacts).length)
            issue('Incomplete attempts cannot supply verdict artifacts');
        }
      }
    }
    if (attempts > 240 || scheduled.size !== tasks.size)
      issue('Too many attempts or an unscheduled task');
  });

export type Manifest = z.infer<typeof manifestSchema>;
export type CostEvidence = z.infer<typeof costEvidence>;
export type FileRef = z.infer<typeof file>;

export function sha256(value: Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

function readBounded(path: string, limit: number): Buffer {
  if (!statSync(path).isFile()) throw new Error('Fixture path is not a file');
  const fd = openSync(
    path,
    constants.O_RDONLY |
      (constants.O_NONBLOCK ?? 0) |
      (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > limit)
      throw new Error('Fixture file exceeds limits');
    const buffer = Buffer.allocUnsafe(stat.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const size = readSync(fd, buffer, length, buffer.length - length, null);
      if (size === 0) break;
      length += size;
    }
    if (length !== stat.size)
      throw new Error('Fixture file changed while reading');
    return buffer.subarray(0, length);
  } finally {
    closeSync(fd);
  }
}

function parseJson(bytes: Uint8Array): unknown {
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(bytes),
  ) as unknown;
}

export function loadManifest(path: string) {
  const manifestPath = realpathSync(path);
  const root = dirname(manifestPath);
  const bytes = readBounded(manifestPath, 256 * 1024);
  return {
    manifest: manifestSchema.parse(parseJson(bytes)),
    digest: sha256(bytes),
    root,
  };
}

export function fixtureReader(root: string): (reference: FileRef) => unknown {
  let bytesRead = 0;
  return (reference) => {
    const target = realpathSync(resolve(root, reference.path));
    const within = relative(root, target);
    if (
      !within ||
      within === '..' ||
      within.startsWith('..' + sep) ||
      isAbsolute(within)
    ) {
      throw new Error('Fixture file escaped its manifest directory');
    }
    const bytes = readBounded(target, 1024 * 1024);
    bytesRead += bytes.length;
    if (bytesRead > 32 * 1024 * 1024 || sha256(bytes) !== reference.sha256) {
      throw new Error('Fixture byte budget or checksum mismatch');
    }
    return parseJson(bytes);
  };
}
