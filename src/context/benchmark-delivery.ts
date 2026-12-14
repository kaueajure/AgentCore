import { z } from 'zod';

const receipt = z.object({
  connectionId: z.uuid(),
  projectDigest: z.string(),
  source: z.literal('vitest-dot-v5'),
  mode: z.enum(['identity', 'compact']),
  sequence: z.int().positive(),
  operation: z.enum(['test', 'original']),
  runId: z.uuid(),
  candidateDigest: z.string(),
  exitCode: z.int(),
  strategy: z.enum(['identity', 'vitest-dot-v5']),
  outputContentDigest: z.string(),
  originalContentBytes: z.int().nonnegative(),
  outputContentBytes: z.int().nonnegative(),
  durationMs: z.number().nonnegative(),
});
const event = z.object({
  event: z.string(),
  observedAt: z.string().optional(),
  data: z.object({
    tool: z.string().optional(),
    callId: z.string().nullish(),
    phase: z.string().nullish(),
    arguments: z
      .object({
        operation: z.enum(['test', 'original']),
        runId: z.string().optional(),
      })
      .nullish(),
    response: z
      .object({ digest: z.string(), toolError: z.boolean() })
      .nullish(),
    answer: z.unknown().optional(),
  }),
});
const answer = z.strictObject({
  baselineFailed: z.int(),
  finalPassed: z.int(),
});
const delivery = z.object({ outputContentDigest: z.string() });

export function reconcileBenchmark(
  audit: unknown[],
  trace: unknown[],
  scope: {
    workspaceDigest: string;
    mode: 'identity' | 'compact';
    initialDigest: string;
    finalDigest: string | null;
  },
  facts: { baselineFailed: number; finalPassed: number } | null,
) {
  const records = z
    .array(receipt)
    .safeParse(audit.filter((row) => delivery.safeParse(row).success));
  const rows = trace.flatMap((row, index) => {
    const parsed = event.safeParse(row);
    return parsed.success ? [{ ...parsed.data, index }] : [];
  });
  const tool = rows.filter((row) => row.data.tool === 'agentcore_benchmark');
  const started = tool.filter((row) => row.event === 'item.started');
  const completed = tool.filter((row) => row.event === 'item.completed');
  const replies = completed.filter(
    (row) => row.data.response?.toolError === false,
  );
  const sent = records.data ?? [];
  const catalog = z.object({
    event: z.literal('catalog-served'),
    projectDigest: z.literal(scope.workspaceDigest),
    mode: z.literal(scope.mode),
    connectionId: z.uuid(),
  });
  const discovered = audit.some((row) => {
    const parsed = catalog.safeParse(row);
    return parsed.success && parsed.data.connectionId === sent[0]?.connectionId;
  });
  const delivered =
    discovered &&
    replies.length > 0 &&
    records.success &&
    replies.length === sent.length &&
    sent.every((row, index) => {
      const reply = replies[index];
      return (
        row.projectDigest === scope.workspaceDigest &&
        row.mode === scope.mode &&
        row.connectionId === sent[0]?.connectionId &&
        row.sequence > (sent[index - 1]?.sequence ?? 0) &&
        reply?.data.callId != null &&
        started.some(
          (call) =>
            call.index < reply.index && call.data.callId === reply.data.callId,
        ) &&
        row.outputContentDigest === reply.data.response?.digest &&
        row.operation === reply.data.arguments?.operation &&
        (row.operation !== 'original' ||
          row.runId === reply.data.arguments.runId)
      );
    });
  const tests = sent.filter((row) => row.operation === 'test');
  const final = tests.at(-1);
  const report = rows.findLast(
    (row) =>
      row.event === 'agent.public-message' && row.data.phase !== 'commentary',
  );
  const interpreted = answer.safeParse(report?.data.answer);
  const originalBytes = sent.reduce(
    (sum, row) => sum + row.originalContentBytes,
    0,
  );
  const deliveredBytes = sent.reduce(
    (sum, row) => sum + row.outputContentBytes,
    0,
  );
  const toolLatencyMs = replies.map((reply) => {
    const start = started.find(
      (call) =>
        call.index < reply.index && call.data.callId === reply.data.callId,
    );
    const elapsed =
      Date.parse(reply.observedAt ?? '') - Date.parse(start?.observedAt ?? '');
    return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null;
  });

  return {
    discovered,
    delivered,
    calls: started.length,
    completed: completed.length,
    recoveryCalls: started.filter(
      (row) => row.data.arguments?.operation === 'original',
    ).length,
    compactDelivered: delivered && final?.strategy === 'vitest-dot-v5',
    taskSequence:
      delivered &&
      tests.length >= 2 &&
      tests[0]?.candidateDigest === scope.initialDigest &&
      tests[0].exitCode === 1 &&
      final?.exitCode === 0 &&
      final.candidateDigest === scope.finalDigest &&
      final.strategy ===
        (scope.mode === 'compact' ? 'vitest-dot-v5' : 'identity'),
    interpretation:
      delivered &&
      interpreted.success &&
      facts !== null &&
      (report?.index ?? -1) > (replies.at(-1)?.index ?? -1) &&
      interpreted.data.baselineFailed === facts.baselineFailed &&
      interpreted.data.finalPassed === facts.finalPassed,
    originalBytes: delivered ? originalBytes : null,
    deliveredBytes: delivered ? deliveredBytes : null,
    reductionPercent:
      delivered && originalBytes > 0
        ? 100 * (1 - deliveredBytes / originalBytes)
        : null,
    testDurationMs: delivered ? tests.map((row) => row.durationMs) : null,
    toolLatencyMs: delivered ? toolLatencyMs : null,
  };
}
