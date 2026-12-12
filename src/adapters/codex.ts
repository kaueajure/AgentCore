import { z } from 'zod';
import type { UsageSnapshot } from '../metrics/usage.js';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,115}$/);
const count = z.int().nonnegative();
const thread = z.object({ thread_id: id });
const totals = z.object({
  input_tokens: count,
  cached_input_tokens: count.optional(),
  output_tokens: count,
  reasoning_output_tokens: count.optional(),
});
const message = z.object({ type: z.string() });

export interface CodexCapture {
  snapshot: UsageSnapshot;
  commands: number;
  outcome: 'completed' | 'failed';
}

/** Extract allowlisted metadata from one fresh Codex exec turn. */
export function createCodexCapture({ countCommands = true } = {}) {
  let sessionId: string | undefined;
  let outcome: CodexCapture['outcome'] | undefined;
  let usage: z.infer<typeof totals> | undefined;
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
      if (outcome === 'completed')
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
