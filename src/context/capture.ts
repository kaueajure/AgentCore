import { createHash } from 'node:crypto';
import { isAbsolute, relative, sep } from 'node:path';
import { z } from 'zod';

export const captureLimit = 256 * 1024;
export const captureSource = z.string().regex(/^[a-z0-9-]{1,64}$/);
export const captureSchema = z.strictObject({
  schemaVersion: z.literal(1),
  source: captureSource,
  complete: z.boolean(),
  exitCode: z.int().nullable(),
  stdout: z.string(),
  stderr: z.string(),
  durationMs: z.number().finite().nonnegative().optional(),
  termination: z.enum(['exit', 'timeout', 'signal', 'stream-error']).optional(),
});
export type ContextCapture = z.infer<typeof captureSchema>;

export function sha256(value: string | Buffer) {
  return createHash('sha256').update(value).digest('hex');
}

export function containsPath(parent: string, child: string) {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
}
