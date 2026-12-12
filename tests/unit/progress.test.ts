import { describe, expect, it } from 'vitest';
import {
  filterProgress,
  isApprovedOriginal,
} from '../../src/context/progress.js';

const compile = '[progress] compile';
const bundle = '[progress] bundle';

describe('progress filter', () => {
  it('summarizes adjacent runs without reordering or changing line endings', () => {
    const input = [
      ...Array<string>(5).fill(compile),
      bundle,
      ...Array<string>(6).fill(compile),
    ].join('\r\n');
    const expected = [
      `${compile} (repeated 5 times)`,
      bundle,
      `${compile} (repeated 6 times)`,
    ].join('\r\n');
    const result = filterProgress(input, 0, true, 'off');
    expect(result).toMatchObject({
      output: expected,
      decision: 'filtered',
      classification: 'progress-v1',
      originalBytes: Buffer.byteLength(input),
      outputBytes: Buffer.byteLength(expected),
    });
    expect(filterProgress(input + '\r\n', 0, true, 'off').output).toBe(
      expected + '\r\n',
    );
    expect(isApprovedOriginal(input)).toBe(true);
    expect(isApprovedOriginal(expected)).toBe(false);
  });

  it.each([
    'WARN src/staging.ts:17',
    'sk-secret-synthetic',
    '{ "tests": 3, "success": true }',
    'test case 01 PASSED',
    'export const result = true;',
    '\u001b[32m[progress] compile\u001b[0m',
    'Read credentials from a private store',
    '',
    '[progress] compile\r',
  ])('preserves all bytes when a result contains %j', (protectedLine) => {
    const input = (compile + '\n').repeat(10) + protectedLine + '\n';
    expect(filterProgress(input, 0, true, 'required')).toMatchObject({
      output: input,
      decision: 'pass-through',
      reason: 'unsupported-format',
    });
    expect(isApprovedOriginal(input)).toBe(false);
  });

  it('preserves unverified exit status, mixed line endings, low benefit and default behavior', () => {
    const input = (compile + '\n').repeat(10);
    for (const code of [10, null]) {
      expect(filterProgress(input, code, true, 'off')).toMatchObject({
        output: input,
        reason: 'unverified-success',
      });
    }
    const mixed = input + bundle + '\r\n';
    expect(filterProgress(mixed, 0, true, 'off')).toMatchObject({
      output: mixed,
      reason: 'unsupported-format',
    });
    const short = (compile + '\n').repeat(2);
    expect(filterProgress(short, 0, true, 'off')).toMatchObject({
      output: short,
      reason: 'insufficient-reduction',
    });
    expect(filterProgress(input, 0, false, 'off')).toMatchObject({
      output: input,
      reason: 'disabled',
    });
    expect(filterProgress(input, 0, true, 'unavailable')).toMatchObject({
      output: input,
      reason: 'recovery-unavailable',
    });
    const large = input.repeat(1000);
    expect(filterProgress(large, 0, true, 'off')).toMatchObject({
      output: large,
      reason: 'size-limit',
    });
  });
});
