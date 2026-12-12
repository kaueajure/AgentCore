#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { runCli } from './index.js';

try {
  const metadataUrl = new URL('../../package.json', import.meta.url);
  const metadata: unknown = JSON.parse(readFileSync(metadataUrl, 'utf8'));
  const { version } = z.object({ version: z.string().min(1) }).parse(metadata);

  process.exitCode = await runCli(
    process.argv.slice(2),
    version,
    {
      writeOut: (message) => process.stdout.write(message),
      writeErr: (message) => process.stderr.write(message),
    },
    undefined,
    { node: process.execPath, entry: fileURLToPath(import.meta.url) },
  );
} catch {
  process.stderr.write(
    'AgentCore could not start. Verify the package installation.\n',
  );
  process.exitCode = 1;
}
