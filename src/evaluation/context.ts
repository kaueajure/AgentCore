import { randomUUID } from 'node:crypto';
import { filterProgress, progressStrategy } from '../context/progress.js';
import type { FilterResult, RecoveryPolicy } from '../context/progress.js';
import type { ReplayTrace } from './replay.js';

export interface ContextOptions {
  enabled: boolean;
  recovery: RecoveryPolicy;
}

export interface Transformation extends Omit<FilterResult, 'output'> {
  taskId: string;
  repetition: number;
  strategy: string;
  version: typeof progressStrategy;
  toolUseId: string;
  loss: 'none' | 'lossy';
  reductionBytes: number;
  artifactId: string | null;
}

export interface RetainedOriginal {
  id: string;
  output: string;
}

export function transformTrace(
  trace: ReplayTrace,
  approvedTools: string[],
  scope: Pick<Transformation, 'taskId' | 'repetition' | 'strategy'>,
  options: ContextOptions,
  transformations: Transformation[],
  originals: RetainedOriginal[],
): ReplayTrace {
  const pending = new Set(approvedTools);
  const events = trace.events.map((event) => {
    if (event.type !== 'tool.result' || !pending.delete(event.toolUseId))
      return event;
    const { output, ...record } = filterProgress(
      event.output,
      event.exitCode,
      options.enabled,
      options.recovery,
    );
    const filtered = record.decision === 'filtered';
    const artifactId =
      filtered && options.recovery === 'required' ? randomUUID() : null;
    if (artifactId) originals.push({ id: artifactId, output: event.output });
    transformations.push({
      ...scope,
      ...record,
      version: progressStrategy,
      toolUseId: event.toolUseId,
      loss: filtered ? 'lossy' : 'none',
      artifactId,
      reductionBytes: record.originalBytes - record.outputBytes,
    });
    return filtered ? { ...event, output } : event;
  });
  if (pending.size)
    throw new Error('Progress approval references an unknown tool result');
  return { ...trace, events };
}
