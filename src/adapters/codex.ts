import { z } from 'zod';
import { sha256 } from '../context/capture.js';
import { legacyAnswer, semanticAnswer } from '../context/semantic.js';
import { createCodexForensics } from './codex-forensics.js';
import type { UsageSnapshot } from '../metrics/usage.js';
import { classifyCodexFailure } from './codex-diagnostics.js';
import type { CodexDiagnosticCode } from './codex-diagnostics.js';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,115}$/);
const count = z.int().nonnegative();
const thread = z.object({ thread_id: id });
const totals = z.object({
  input_tokens: count,
  cached_input_tokens: count.optional(),
  output_tokens: count,
  reasoning_output_tokens: count.optional(),
});
const partialTotals = totals.partial();
const message = z.object({ type: z.string() });

export interface CodexCapture {
  snapshot: UsageSnapshot;
  commands: number;
  outcome: 'completed' | 'failed';
}

/** Extract allowlisted metadata from one fresh Codex exec turn. */
export function createCodexCapture({
  countCommands = true,
  partialUsage = false,
} = {}) {
  let sessionId: string | undefined;
  let outcome: CodexCapture['outcome'] | undefined;
  let usage: z.infer<typeof partialTotals> | undefined;
  let started = false;
  const commands = new Set<string>();

  function add(raw: unknown): void {
    const { type } = message.parse(raw);
    if (type === 'thread.started') {
      if (sessionId || started || outcome)
        throw new Error('Multiple or misplaced Codex threads');
      sessionId = 'codex-' + thread.parse(raw).thread_id;
    } else if (type === 'turn.started') {
      if (!sessionId || started || outcome)
        throw new Error('Expected one fresh Codex turn');
      started = true;
    } else if (type === 'turn.completed' || type === 'turn.failed') {
      if (!sessionId || !started || outcome)
        throw new Error('Expected one Codex terminal event');
      outcome = type === 'turn.completed' ? 'completed' : 'failed';
      if (partialUsage)
        usage =
          z.object({ usage: partialTotals.nullish() }).safeParse(raw).data
            ?.usage ?? undefined;
      else if (outcome === 'completed')
        usage = z.object({ usage: totals }).parse(raw).usage;
    } else if (type === 'item.completed' && started && !outcome) {
      const { item } = z.object({ item: message }).parse(raw);
      if (item.type === 'command_execution') {
        const commandId = z.object({ item: z.object({ id }) }).parse(raw)
          .item.id;
        if (countCommands) commands.add(commandId);
      }
    }
  }
  function finish(): CodexCapture {
    if (!sessionId || !outcome) throw new Error('Incomplete Codex session');
    return {
      commands: commands.size,
      outcome,
      snapshot: {
        sessionId,
        source: 'codex.exec',
        values: {
          input_tokens: usage?.input_tokens ?? null,
          cache_read_tokens: usage?.cached_input_tokens ?? null,
          cache_creation_tokens: null,
          output_tokens: usage?.output_tokens ?? null,
          reasoning_output_tokens: usage?.reasoning_output_tokens ?? null,
          cost: null,
        },
      },
    };
  }
  return { add, finish };
}

export function readCodexExec(input: string): CodexCapture {
  const capture = createCodexCapture();
  for (const line of input.split(/\r?\n/)) {
    if (line.trim()) capture.add(JSON.parse(line));
  }
  return capture.finish();
}

const item = z.object({
  arguments: z.unknown().optional(),
  type: z.string(),
  id: z.string().max(128).optional(),
  server: z.string().optional(),
  tool: z.string().optional(),
  status: z.string().optional(),
  error: z.unknown().optional(),
  exit_code: z.number().nullable().optional(),
  result: z.unknown().optional(),
  text: z.string().optional(),
  phase: z.unknown().optional(),
});
const toolKinds = new Set([
  'command_execution',
  'mcp_tool_call',
  'file_change',
  'web_search',
  'collab_tool_call',
  'dynamic_tool_call',
]);
const summaryResult = z.object({
  isError: z.boolean().optional(),
  content: z
    .array(z.object({ type: z.literal('text'), text: z.string() }))
    .length(1),
});

function validSummary(result: unknown): boolean {
  const content = summaryResult.safeParse(result);
  if (!content.success) return false;
  try {
    return z
      .object({
        replay: z.unknown(),
        tokenSavings: z.null(),
        billedCostSavings: z.null(),
        recentSessions: z.array(z.unknown()),
      })
      .safeParse(JSON.parse(content.data.content[0]!.text)).success;
  } catch {
    return false;
  }
}

export async function observeExperiment(
  lines: AsyncIterable<string | null> | Iterable<string | null>,
  observeProgress = false,
  forensicWorkspace?: string,
) {
  const forensic =
    forensicWorkspace === undefined
      ? undefined
      : createCodexForensics(forensicWorkspace);
  const capture = createCodexCapture({
    countCommands: false,
    partialUsage: true,
  });
  const calls = new Map<
    string,
    { kind: string; failed: boolean; summarySucceeded: boolean }
  >();
  let invalid = false;
  let events = 0;
  let errors = 0;
  const reasons = new Set<CodexDiagnosticCode>();
  let modelFinished: boolean | null = null;
  let turnStarted = false;
  let modelOutputObserved = false;
  let callAttempted = false;
  let callCompleted = false;
  let responseReceived = false;
  const progressCalls: {
    digest: string | null;
    view?: 'default' | 'original' | null;
  }[] = [];
  let progressAttempted = 0;
  let latestProgressReply = false;
  let interpretation:
    z.infer<typeof legacyAnswer> | z.infer<typeof semanticAnswer> | null = null;
  let interpretationObserved = false;
  let interpretationFollowsResponse = false;
  function note(value: unknown) {
    const error = z
      .union([
        z.string(),
        z.object({
          message: z.string().optional(),
          code: z.string().optional(),
        }),
      ])
      .safeParse(value);
    if (!error.success) return;
    const reason = classifyCodexFailure(
      typeof error.data === 'string'
        ? error.data
        : [error.data.code, error.data.message].join(' '),
    );
    if (reason) reasons.add(reason);
  }
  try {
    for await (const line of lines) {
      if (line === null || ++events > 32768) {
        forensic?.discardInput();
        invalid = true;
        continue;
      }
      if (!line.trim()) continue;
      try {
        const raw: unknown = JSON.parse(line);
        const event = z
          .object({
            type: z.string(),
            item: z.unknown().optional(),
            message: z.unknown().optional(),
            error: z.unknown().optional(),
          })
          .parse(raw);
        capture.add(raw);
        if (event.type === 'turn.started') turnStarted = true;
        if (event.type === 'turn.completed') modelFinished = true;
        if (event.type === 'turn.failed') modelFinished = false;
        if (event.type === 'error' || event.type === 'turn.failed') {
          errors++;
          note(event.error);
          note(event.message);
        }
        if (event.type === 'item.started' || event.type === 'item.completed') {
          const observed = item.parse(event.item);
          const summary =
            observed.type === 'mcp_tool_call' &&
            observed.server === 'agentcore' &&
            observed.tool === 'agentcore_summary';
          if (toolKinds.has(observed.type) || observed.type === 'agent_message')
            modelOutputObserved = true;
          if (
            observeProgress &&
            event.type === 'item.completed' &&
            observed.type === 'agent_message' &&
            observed.phase !== 'commentary'
          ) {
            interpretationObserved = true;
            interpretationFollowsResponse = forensic
              ? latestProgressReply &&
                progressCalls.length === progressAttempted
              : progressCalls.some(({ digest }) => digest !== null);
            try {
              interpretation = z
                .union([legacyAnswer, semanticAnswer])
                .parse(JSON.parse(observed.text ?? ''));
            } catch {
              interpretation = null;
            }
          }
          if (
            observeProgress &&
            observed.type === 'mcp_tool_call' &&
            observed.server === 'agentcore' &&
            observed.tool === 'agentcore_read_progress'
          ) {
            interpretationFollowsResponse = false;
            latestProgressReply = false;
            if (event.type === 'item.started') progressAttempted++;
            else {
              const content = summaryResult.safeParse(observed.result);
              const view = forensic
                ? z
                    .object({
                      view: z.enum(['default', 'original']).default('default'),
                    })
                    .safeParse(observed.arguments)
                : undefined;
              progressCalls.push({
                digest:
                  observed.status === 'completed' &&
                  observed.error == null &&
                  content.success &&
                  content.data.isError !== true
                    ? sha256(content.data.content[0]!.text)
                    : null,
                ...(view === undefined
                  ? {}
                  : { view: view.data?.view ?? null }),
              });
              latestProgressReply = progressCalls.at(-1)?.digest != null;
            }
          }
          if (summary) {
            callAttempted = true;
            if (event.type === 'item.completed') {
              callCompleted = true;
              responseReceived ||=
                observed.status === 'completed' &&
                observed.error == null &&
                validSummary(observed.result);
              note(observed.error);
            }
          }
          if (observed.type === 'error')
            note((event.item as { message?: unknown }).message);
        }
        if (event.type === 'item.completed') {
          const observed = item.parse(event.item);
          if (observed.type === 'error') errors++;
          if (observed.id && toolKinds.has(observed.type)) {
            const failed =
              observed.status === 'failed' ||
              observed.error != null ||
              (observed.exit_code != null && observed.exit_code !== 0);
            calls.set(observed.id, {
              kind: observed.type,
              failed,
              summarySucceeded:
                !failed &&
                observed.type === 'mcp_tool_call' &&
                observed.server === 'agentcore' &&
                observed.tool === 'agentcore_summary' &&
                observed.status === 'completed' &&
                validSummary(observed.result),
            });
          }
        }
        try {
          forensic?.add(raw);
        } catch {
          forensic?.projectionFailure();
        }
      } catch {
        forensic?.protocolFailure();
        invalid = true;
      }
    }
  } catch (error) {
    if (!forensic) throw error;
    forensic.transportFailure();
    invalid = true;
  }
  const items = [...calls.values()];
  const forensics = forensic?.finish(!invalid && modelFinished === true);
  const tools = invalid
    ? null
    : {
        commands: items.filter((value) => value.kind === 'command_execution')
          .length,
        mcp: items.filter((value) => value.kind === 'mcp_tool_call').length,
        observedItems: items.length,
        errors:
          forensics && forensics.dropped === 0
            ? forensics.incidents.length
            : errors + items.filter((value) => value.failed).length,
        agentcoreSummarySucceeded: items.some(
          (value) => value.summarySucceeded,
        ),
      };
  const diagnostics = {
    reasons: [...reasons],
    modelFinished,
    modelOutputObserved,
    callAttempted,
    callCompleted,
    responseReceived,
    outputInvalid: invalid,
  };
  const progress =
    observeProgress && !invalid
      ? {
          progressAttempted,
          progressCalls,
          interpretation,
          interpretationObserved,
          interpretationFollowsResponse,
          turnStarted,
        }
      : null;
  try {
    if (!invalid)
      return {
        capture: capture.finish(),
        tools,
        diagnostics,
        progress,
        ...(forensics ? { forensics } : {}),
      };
  } catch {
    /* Missing terminal events leave usage unavailable. */
  }
  return {
    capture: null,
    tools,
    diagnostics,
    progress,
    ...(forensics ? { forensics } : {}),
  };
}
