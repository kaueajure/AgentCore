import { z } from 'zod';

export const stages = ['prepare', 'compile', 'bundle', 'finalize'] as const;
const stage = z.enum(stages);
const count = z.int().min(0).max(65536);
const counts = {
  prepare: count,
  compile: count,
  bundle: count,
  finalize: count,
};
export const legacyAnswer = z.strictObject(counts);
export const semanticAnswer = z.strictObject({
  ...counts,
  order: z.array(stage).min(1).max(4096),
  mostFrequent: stage,
  total: count,
});

/** Accept raw progress or the versioned compact form, preserving run order. */
export function semanticFacts(stdout: string) {
  if (Buffer.byteLength(stdout) > 65536) return;
  const lines = stdout.replace(/\r?\n$/, '').split(/\r?\n/);
  if (lines.length > 4096) return;
  const totals = { prepare: 0, compile: 0, bundle: 0, finalize: 0 };
  const order: (typeof stages)[number][] = [];
  let total = 0;
  for (const line of lines) {
    const match =
      /^\[progress\] ([a-z]+)(?: \| total=([1-9][0-9]{0,4}))?$/.exec(line);
    const parsed = stage.safeParse(match?.[1]);
    if (!match || !parsed.success) return;
    const amount = Number(match[2] ?? 1);
    total += amount;
    if (total > 65536) return;
    totals[parsed.data] += amount;
    if (order.at(-1) !== parsed.data) order.push(parsed.data);
  }
  const mostFrequent = order.find(
    (name) => totals[name] === Math.max(...Object.values(totals)),
  );
  return { ...totals, order, mostFrequent, total };
}
