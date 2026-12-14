import { expect, it } from 'vitest';
import type { ContextCapture } from '../../src/context/capture.js';
import {
  compactVitestDots,
  restoreVitestDots,
  vitestDot,
} from '../../src/context/vitest-dot.js';

const summary = '   Tests  20 passed (20)\r\n';
const run = vitestDot.repeat(20) + '\r\n';
const stdout = 'unknown diagnostic\r\n' + run + 'literal \u00b7\n' + summary;
const capture: ContextCapture = {
  schemaVersion: 1,
  source: 'vitest-dot-v5',
  complete: true,
  exitCode: 0,
  termination: 'exit',
  stdout,
  stderr: '',
};

it('compacts only the exact success row and recovers literal output and line endings', () => {
  const compact = compactVitestDots(capture);
  expect(compact).toEqual([
    'unknown diagnostic\r\n',
    { passedDotCount: 20, ending: '\r\n' },
    'literal \u00b7\n',
    summary,
  ]);
  if (typeof compact === 'string') throw new Error('Expected compact runs.');
  expect(restoreVitestDots(compact)).toBe(stdout);
});

it('preserves failures, unknown markers and inconsistent reporter summaries', () => {
  for (const change of [
    { exitCode: 1 },
    { stderr: 'warning' },
    { complete: false },
    { source: 'other' },
    { stdout: stdout.replace('20 passed', '19 passed') },
    { stdout: stdout.replace(run, '\u00b7'.repeat(20) + '\r\n') },
    { stdout: stdout + summary },
    { stdout: stdout.replace(run, 'prefix ' + run) },
  ]) {
    const input = { ...capture, ...change };
    expect(compactVitestDots(input)).toBe(input.stdout);
  }
  expect(() =>
    restoreVitestDots([{ passedDotCount: 500_000, ending: '' }]),
  ).toThrow();
});
