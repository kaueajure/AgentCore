import { expect, it } from 'vitest';
import { compactNodeTestDots } from '../../src/context/node-test-dot.js';
import { sha256 } from '../../src/context/capture.js';

const success = {
  complete: true,
  termination: 'exit',
  exitCode: 0,
  stderr: '',
};
const row = '.'.repeat(20);

it.each(['\n', '\r\n'])('keeps order and exact framing with %j', (end) => {
  const stdout = [row, '.', '.'.repeat(16), ''].join(end);
  const compact = compactNodeTestDots({ ...success, stdout });
  expect(compact).toBe(['[20 passed]', '.', '[16 passed]', ''].join(end));
  expect(
    sha256(
      compact.replace(/\[(\d+) passed\]/g, (_, n) => '.'.repeat(Number(n))),
    ),
  ).toBe(sha256(stdout));
});

it('leaves incomplete, mixed, unknown, nonbeneficial and oversized reports untouched', () => {
  for (const stdout of [
    '',
    row,
    row + '\r',
    row + '\r\n.\n',
    row + '\n\n',
    row + '\nX\n',
    row + '\n[20 passed]\n',
    '..\n',
    '.'.repeat(65536) + '\n',
  ]) {
    expect(compactNodeTestDots({ ...success, stdout })).toBe(stdout);
  }
});

it('passes through diagnostics, failures and interruptions', () => {
  const stdout = row + '\n';
  for (const override of [
    { stderr: 'diagnostic\r\n' },
    { exitCode: 1 },
    { exitCode: null },
    { complete: false },
    { termination: 'timeout' },
    { termination: 'signal' },
  ]) {
    expect(compactNodeTestDots({ ...success, ...override, stdout })).toBe(
      stdout,
    );
  }
});
