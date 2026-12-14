import { z } from 'zod';
import { basename, dirname, join } from 'node:path';
import { captureSchema, sha256 } from '../context/capture.js';
import {
  legacyAnswer,
  semanticAnswer,
  semanticFacts,
} from '../context/semantic.js';
import { classifyCodexFailure } from './codex-diagnostics.js';

const fields = z.object({
  aggregated_output: z.string().optional(),
  command: z.string().optional(),
  id: z.string().max(128).optional(),
  item_id: z.string().max(128).optional(),
  incident_id: z.string().max(128).optional(),
  type: z.string(),
  status: z.string().optional(),
  server: z.string().optional(),
  tool: z.string().optional(),
  error: z.unknown().optional(),
  message: z.unknown().optional(),
  text: z.string().optional(),
  phase: z.unknown().optional(),
  result: z.unknown().optional(),
  arguments: z.unknown().optional(),
  exit_code: z.int().nullable().optional(),
});
const details = z.object({
  message: z.string().optional(),
  code: z.union([z.string(), z.int()]).optional(),
  item_id: z.string().max(128).optional(),
  incident_id: z.string().max(128).optional(),
  fatal: z.boolean().optional(),
});
const knownTools = new Set([
  'command_execution',
  'mcp_tool_call',
  'file_change',
  'web_search',
  'collab_tool_call',
  'dynamic_tool_call',
]);
const benchmarkAnswer = z.strictObject({
  baselineFailed: z.int().min(0).max(4096),
  finalPassed: z.int().min(0).max(4096),
});
const vocabulary = new Set(
  'i we will need want to check verify confirm use read request recover original exact default compact counts count total totals occurrences order highest most frequent runs stages stage format ambiguity ambiguous unclear answer before after because the a an is are and or of with without for from again received response tool mcp result progress prepare compile bundle finalize error failed failure permission denied connection reset timed out timeout retry retrying completed complete transaction rollback commit solution file syntax protocol transport'.split(
    ' ',
  ),
);

/** Preserve only a small public vocabulary. Unknown tokens and long messages are discarded. */
function publicMessage(value: string) {
  return value
    .slice(0, 1000)
    .split(/\s+/)
    .slice(0, 80)
    .map((token) => {
      const word = token.toLowerCase().replace(/^[.,!?;:]+|[.,!?;:]+$/g, '');
      return vocabulary.has(word) ? word : '…';
    })
    .join(' ');
}
const identifier = (value?: string) =>
  !value ? undefined : /^item_\d{1,12}$/.test(value) ? value : sha256(value);

type EventRow = {
  ordinal: number;
  observedAt: string;
  event: string;
  data: object;
};
type FailureKind = 'tool' | 'execution' | 'transport' | 'protocol';
type Failure = {
  ordinal: number;
  keys: string[];
  kind: FailureKind;
  fatal: boolean;
};

export function createCodexForensics(workspace: string) {
  const vault = join(dirname(workspace), 'vault', basename(workspace)).replace(
    /\\/g,
    '/',
  );
  const rows: EventRow[] = [];
  const failures: Failure[] = [];
  let ordinal = 0;
  let remainingBytes = 384 * 1024;
  let dropped = 0;
  const coverage = {
    excludedReasoningItems: 0,
    excludedKnownItems: 0,
    unsupportedEventTypes: 0,
    unsupportedItemTypes: 0,
    discardedInput: 0,
    protocolFailures: 0,
    transportFailures: 0,
  };
  function record(event: string, data: object = {}) {
    const row = {
      ordinal: ++ordinal,
      observedAt: new Date().toISOString(),
      event,
      data,
    };
    remainingBytes -= Buffer.byteLength(JSON.stringify(row));
    if (remainingBytes < 0 || rows.length >= 512) dropped++;
    else rows.push(row);
    return row.ordinal;
  }
  function failure(
    observation: number,
    kind: FailureKind,
    fatal: boolean,
    itemId?: string,
    incidentId?: string,
  ) {
    if (failures.length >= 512) {
      dropped++;
      return;
    }
    const keys = [];
    if (itemId) keys.push('item:' + itemId);
    if (incidentId) keys.push('incident:' + incidentId);
    failures.push({ ordinal: observation, kind, fatal, keys });
  }
  function protocolFailure() {
    coverage.protocolFailures++;
    failure(record('protocol.invalid-event'), 'protocol', false);
  }
  function discardInput() {
    coverage.discardedInput++;
    if (coverage.discardedInput === 1) protocolFailure();
  }
  function projectionFailure() {
    dropped++;
    coverage.protocolFailures++;
    failure(record('protocol.unprojected-event'), 'protocol', false);
  }
  function transportFailure() {
    coverage.transportFailures++;
    failure(record('transport.stream-failed'), 'transport', true);
  }
  function add(raw: unknown) {
    const { type } = z.object({ type: z.string() }).parse(raw);
    if (
      type === 'thread.started' ||
      type === 'turn.started' ||
      type === 'turn.completed'
    ) {
      record(type);
      return;
    }
    if (type === 'turn.failed' || type === 'error') {
      noteFailure(type, fields.parse(raw), type === 'turn.failed');
      return;
    }
    if (
      type !== 'item.started' &&
      type !== 'item.completed' &&
      type !== 'item.updated'
    ) {
      coverage.unsupportedEventTypes++;
      return;
    }
    const itemPayload = z
      .object({ item: z.object({ type: z.string() }) })
      .parse(raw).item;
    if (itemPayload.type === 'reasoning') {
      coverage.excludedReasoningItems++;
      return;
    }
    if (itemPayload.type === 'todo_list') {
      const todo = fields
        .extend({
          items: z
            .array(z.object({ text: z.string(), completed: z.boolean() }))
            .max(16),
        })
        .parse((raw as { item: unknown }).item);
      record(type, {
        callId: identifier(todo.id),
        kind: 'todo_list',
        items: todo.items.map(({ text, completed }) => ({
          excerpt: publicMessage(text),
          completed,
        })),
      });
      return;
    }
    if (itemPayload.type === 'plan') {
      coverage.excludedKnownItems++;
      return;
    }
    if (
      !knownTools.has(itemPayload.type) &&
      itemPayload.type !== 'agent_message' &&
      itemPayload.type !== 'error'
    ) {
      coverage.unsupportedItemTypes++;
      return;
    }
    const item = fields.parse((raw as { item: unknown }).item);
    const callId = identifier(item.id);
    if (item.type === 'agent_message') {
      const message = item.text ?? '';
      let answer;
      try {
        const parsed: unknown =
          type === 'item.completed' ? JSON.parse(message) : null;
        answer =
          semanticAnswer.safeParse(parsed).data ??
          legacyAnswer.safeParse(parsed).data ??
          benchmarkAnswer.safeParse(parsed).data;
      } catch {
        /* Intermediate public message. */
      }
      record(
        type === 'item.completed'
          ? 'agent.public-message'
          : type === 'item.updated'
            ? 'agent.public-message-update'
            : 'agent.public-message-started',
        {
          callId,
          phase:
            item.phase === 'commentary' || item.phase === 'final_answer'
              ? item.phase
              : null,
          ...(answer ? { answer } : { excerpt: publicMessage(message) }),
        },
      );
      return;
    }
    if (item.type === 'error') {
      if (type === 'item.completed') noteFailure('item.error', item, false);
      else record(type, { callId, kind: 'error' });
      return;
    }
    const failed =
      item.status === 'failed' ||
      item.error != null ||
      (item.exit_code != null && item.exit_code !== 0);
    const isProgress =
      item.type === 'mcp_tool_call' &&
      item.server === 'agentcore' &&
      item.tool === 'agentcore_read_progress';
    const isWorkflow =
      item.type === 'mcp_tool_call' &&
      item.server === 'agentcore' &&
      (item.tool === 'agentcore_workflow' ||
        item.tool === 'agentcore_benchmark');
    const args = z
      .object({
        projectRoot: z.string().optional(),
        view: z.enum(['default', 'original']).optional(),
      })
      .safeParse(item.arguments);
    const response =
      type === 'item.completed'
        ? z
            .object({
              content: z
                .array(z.object({ type: z.literal('text'), text: z.string() }))
                .length(1),
              isError: z.boolean().optional(),
            })
            .safeParse(item.result).data
        : undefined;
    const body = response?.content[0]?.text;
    const workflowArgs = isWorkflow
      ? z
          .object({
            operation: z.enum(['test', 'original']),
            runId: z.uuid().optional(),
          })
          .safeParse(item.arguments).data
      : undefined;
    let approvedBody;
    if (isProgress && body && response?.isError !== true) {
      try {
        const capture = captureSchema.safeParse(JSON.parse(body));
        if (
          capture.success &&
          capture.data.source === 'build-progress-v1' &&
          capture.data.stderr === '' &&
          semanticFacts(capture.data.stdout)
        )
          approvedBody = capture.data;
      } catch {
        /* Persist only the digest when a body is outside the pilot grammar. */
      }
    }
    const row = record(type, {
      callId,
      kind: item.type,
      status:
        item.status === 'completed'
          ? 'completed'
          : failed
            ? 'failed'
            : 'pending',
      exitCode: item.exit_code ?? null,
      ...(item.type === 'command_execution' &&
      item.command &&
      item.command.length <= 8192
        ? {
            commandScope: {
              mentionsBoundVault: item.command
                .replace(/\\/g, '/')
                .split(vault)
                .slice(1)
                .some((suffix) => !suffix || /^[/\s'";,)]/.test(suffix)),
              mentionsTestRunner:
                /\b(?:node(?:\.exe)?\s+--test|vitest(?:\.mjs)?|npm(?:\.cmd)?\s+(?:run\s+)?test)\b/i.test(
                  item.command,
                ),
            },
          }
        : {}),
      ...(isProgress
        ? {
            tool: 'agentcore_read_progress',
            arguments: args.success
              ? {
                  view: args.data.view ?? null,
                  projectRoot:
                    args.data.projectRoot === undefined
                      ? 'absent'
                      : args.data.projectRoot === workspace
                        ? 'workspace'
                        : 'redacted',
                }
              : null,
            response:
              body === undefined
                ? null
                : {
                    digest: sha256(body),
                    body: approvedBody ?? null,
                    toolError: response?.isError === true,
                  },
          }
        : {}),
      ...(isWorkflow
        ? {
            tool: item.tool,
            arguments: workflowArgs ?? null,
            response:
              body === undefined
                ? null
                : {
                    digest: sha256(body),
                    toolError: response?.isError === true,
                  },
          }
        : {}),
    });
    if (type === 'item.completed' && (failed || response?.isError === true))
      noteFailure('tool.error', item, false, callId, row);
  }
  function noteFailure(
    event: string,
    item: z.infer<typeof fields>,
    fatal: boolean,
    knownCallId?: string,
    relatedOrdinal?: number,
  ) {
    const error = details.safeParse(item.error).data;
    const message =
      error?.message ??
      (typeof item.error === 'string'
        ? item.error
        : typeof item.message === 'string'
          ? item.message
          : '');
    const code = classifyCodexFailure([error?.code, message].join(' '));
    const output =
      item.type === 'command_execution'
        ? item.aggregated_output?.slice(-8192)
        : undefined;
    const commandDiagnostic =
      output && /(?:^|\n)\s*(?:AssertionError\b|not ok \d|[Xx] \S)/.test(output)
        ? 'test-failure'
        : output &&
            /(?:command not found|is not recognized as|\bCommandNotFoundException\b)/i.test(
              output,
            )
          ? 'command-unavailable'
          : output &&
              /(?:\bEACCES\b|\bEPERM\b|permission denied|access is denied)/i.test(
                output,
              )
            ? 'access-denied'
            : null;
    const kind =
      event === 'tool.error'
        ? 'tool'
        : code === 'network' ||
            /^(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE)$/i.test(
              String(error?.code ?? ''),
            )
          ? 'transport'
          : code === 'mcp-startup' ||
              code === 'mcp-tool' ||
              (typeof error?.code === 'number' &&
                (error.code === -32700 ||
                  (error.code >= -32603 && error.code <= -32600)))
            ? 'protocol'
            : 'execution';
    const callId =
      knownCallId ??
      identifier(
        item.item_id ??
          error?.item_id ??
          (event === 'item.error' ? item.id : undefined),
      );
    const incidentId = identifier(item.incident_id ?? error?.incident_id);
    const row = record(event, {
      callId,
      incidentId,
      kind,
      diagnostic: code ?? null,
      excerpt: publicMessage(message),
      relatedOrdinal,
      exitCode: item.exit_code ?? null,
      ...(item.type === 'command_execution'
        ? { toolType: 'command_execution', commandDiagnostic }
        : {}),
    });
    failure(row, kind, fatal || error?.fatal === true, callId, incidentId);
  }
  function finish(completed: boolean) {
    // Merge only explicit incident or call identities. Shared wording does not identify a failure.
    const index = new Map<string, Set<Failure>>();
    for (const entry of failures) {
      const group = new Set([entry]);
      for (const key of entry.keys)
        for (const prior of index.get(key) ?? []) group.add(prior);
      for (const prior of group)
        for (const key of prior.keys) index.set(key, group);
    }
    const groups = new Set(
      failures.map((entry) =>
        entry.keys.length ? index.get(entry.keys[0]!)! : new Set([entry]),
      ),
    );
    const incidents = Array.from(groups, (group) => {
      const ordered = [...group].sort((a, b) => a.ordinal - b.ordinal);
      const observations = ordered.map(({ ordinal }) => ordinal);
      return {
        id: 'incident-' + observations[0],
        observations,
        kinds: [...new Set(ordered.map(({ kind }) => kind))],
        severity: ordered.some(({ fatal }) => fatal)
          ? 'fatal'
          : completed
            ? 'recoverable'
            : 'unknown',
      };
    });
    return {
      rows,
      incidents,
      dropped,
      coverage,
    };
  }
  return {
    add,
    finish,
    protocolFailure,
    projectionFailure,
    transportFailure,
    discardInput,
  };
}
