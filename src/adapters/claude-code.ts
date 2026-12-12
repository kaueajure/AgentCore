import { createHash, randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { z } from 'zod';
import { eventEnvelopeSchema } from '../core/contracts.js';
import type { Observation } from '../events/observation.js';
import type { UsageSnapshot } from '../metrics/usage.js';

export const claudePlatform = 'claude-code';
export const usageSource = 'claude-code.headless';
export const providerId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

const hookTypes = {
  SessionStart: 'session.start',
  SessionEnd: 'session.end',
  PreCompact: 'compact.start',
  PostCompact: 'compact.end',
} as const;

const hookSchema = z.discriminatedUnion('hook_event_name', [
  z.object({
    session_id: providerId,
    hook_event_name: z.enum(
      Object.keys(hookTypes) as (keyof typeof hookTypes)[],
    ),
  }),
  z.object({
    session_id: providerId,
    hook_event_name: z.enum([
      'PreToolUse',
      'PostToolUse',
      'PostToolUseFailure',
    ]),
    tool_use_id: providerId,
    tool_name: z.string().min(1).max(512),
    duration_ms: z.number().nonnegative().optional().catch(undefined),
    is_interrupt: z.boolean().optional().catch(undefined),
    tool_response: z.unknown().optional(),
  }),
]);

const builtInTools = new Set([
  'Agent',
  'Bash',
  'Edit',
  'Glob',
  'Grep',
  'Read',
  'Write',
  'NotebookEdit',
  'PowerShell',
  'WebFetch',
  'WebSearch',
]);

function toolCategory(name: string): string {
  if (builtInTools.has(name)) return name;
  return name.startsWith('mcp__') ? 'MCP' : 'Other';
}

/** Map a documented hook to metadata without retaining its input or output. */
export function normalizeClaudeHook(
  input: unknown,
  projectId: string,
  observedAt: string,
): Observation {
  const hook = hookSchema.parse(input);
  const base = {
    schemaVersion: 1,
    platform: claudePlatform,
    source: 'claude-code.hook',
    id: randomUUID(),
    projectId,
    sessionId: hook.session_id,
    observedAt,
  };

  if (!('tool_use_id' in hook)) {
    const envelope = eventEnvelopeSchema.parse({
      ...base,
      identityQuality: 'observation-only',
    });
    return { ...envelope, type: hookTypes[hook.hook_event_name] };
  }

  const type =
    hook.hook_event_name === 'PreToolUse'
      ? 'tool.start'
      : hook.hook_event_name === 'PostToolUse'
        ? 'tool.success'
        : 'tool.failure';
  const dedupeKey = createHash('sha256')
    .update(
      JSON.stringify([
        projectId,
        claudePlatform,
        hook.session_id,
        hook.tool_use_id,
        type,
      ]),
    )
    .digest('hex');
  const envelope = eventEnvelopeSchema.parse({
    ...base,
    identityQuality: 'deduplicable',
    dedupeKey,
  });
  const observation: Observation = {
    ...envelope,
    type,
    toolUseId: hook.tool_use_id,
    toolCategory: toolCategory(hook.tool_name),
  };
  if (type !== 'tool.start' && hook.duration_ms !== undefined) {
    observation.durationMs = hook.duration_ms;
  }
  if (type === 'tool.failure' && hook.is_interrupt !== undefined) {
    observation.interrupted = hook.is_interrupt;
  }
  if (type === 'tool.success' && typeof hook.tool_response === 'string') {
    observation.outputBytes = Buffer.byteLength(hook.tool_response, 'utf8');
  }
  return observation;
}

const tokenCount = z.int().nonnegative().nullish();
const cost = z
  .number()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER / 1_000_000)
  .nullish();
const usageResult = z.object({
  type: z.literal('result'),
  session_id: providerId,
  total_cost_usd: cost,
  usage: z
    .object({
      input_tokens: tokenCount,
      output_tokens: tokenCount,
      cache_read_input_tokens: tokenCount,
      cache_creation_input_tokens: tokenCount,
    })
    .nullish(),
});

/** Extract only session totals from one documented headless result. */
export function normalizeClaudeUsage(input: unknown): UsageSnapshot {
  const result = usageResult.parse(input);
  const estimatedCost = result.total_cost_usd;
  return {
    sessionId: result.session_id,
    source: usageSource,
    values: {
      input_tokens: result.usage?.input_tokens ?? null,
      output_tokens: result.usage?.output_tokens ?? null,
      cache_read_tokens: result.usage?.cache_read_input_tokens ?? null,
      cache_creation_tokens: result.usage?.cache_creation_input_tokens ?? null,
      cost:
        estimatedCost == null ? null : Math.round(estimatedCost * 1_000_000),
    },
  };
}
