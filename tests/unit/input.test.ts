import { PassThrough, Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { readJson } from '../../src/cli/input.js';

describe('JSON input boundary', () => {
  it('rejects invalid UTF-8 rather than substituting characters', async () => {
    const input = Readable.from([Buffer.from([34, 255, 34])]);
    await expect(readJson(input, 500)).rejects.toBeInstanceOf(TypeError);
  });

  it('cancels incomplete input at its deadline', async () => {
    const input = new PassThrough();
    input.write('{');
    // Keep the worker awake while the unref'ed abort timer expires.
    await Promise.all([
      expect(readJson(input, 25)).rejects.toMatchObject({ name: 'AbortError' }),
      delay(40),
    ]);
    expect(input.destroyed).toBe(true);
  });
});
