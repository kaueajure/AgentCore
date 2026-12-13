import type { ContextCapture } from './capture.js';
import {
  explicitProgressStrategy,
  filterProgress,
  progressStrategy,
} from './progress.js';
import type { FilterResult, ProgressFormat } from './progress.js';

interface ContextStrategy {
  id: string;
  accepts: string;
  rejects: string;
  transforms: string;
  loss: string;
  recovery: 'original-view';
  reversibleFromOutput: boolean;
  run: (
    capture: ContextCapture,
    enabled: boolean,
    format?: ProgressFormat,
  ) => FilterResult;
}

export const approvedProgress: ContextStrategy = {
  id: progressStrategy,
  accepts:
    'Complete successful build-progress-v1 with exact allowlisted stdout and empty stderr',
  rejects:
    'Unknown formats and sources, failures, stderr, incomplete or oversized output',
  transforms:
    'Adjacent identical progress lines into a line and occurrence count',
  loss: 'Repeated lines are elided in the compact view',
  recovery: 'original-view',
  reversibleFromOutput: false,
  run: (capture, enabled, format = progressStrategy) =>
    filterProgress(
      capture.stdout,
      capture.complete &&
        capture.stderr === '' &&
        (capture.termination === undefined || capture.termination === 'exit')
        ? capture.exitCode
        : null,
      enabled && capture.source === 'build-progress-v1',
      'required',
      format,
    ),
};

export const explicitProgress: ContextStrategy = {
  ...approvedProgress,
  id: explicitProgressStrategy,
  transforms:
    'Adjacent identical progress lines into a stage and an explicit total',
  run: (capture, enabled) =>
    approvedProgress.run(capture, enabled, explicitProgressStrategy),
};
