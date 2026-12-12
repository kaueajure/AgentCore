import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { z } from 'zod';
import { createCodexCapture } from '../adapters/codex.js';
import {
  codexInvocation,
  installedExecutable,
} from '../installation/executable.js';
import { projectFor } from '../storage/project.js';
import { boundedLines } from './lines.js';
import { importSnapshot } from './observability.js';
import type { ProjectOptions } from './observability.js';

const agentMessage = z.object({
  type: z.literal('item.completed'),
  item: z.object({ type: z.literal('agent_message'), text: z.unknown() }),
});

export async function readCodexOutput(
  input: Readable,
  print: (text: string) => void,
  limit?: number,
) {
  const capture = createCodexCapture({ countCommands: false });
  let invalid = false;
  for await (const line of boundedLines(input, limit)) {
    if (line === null) {
      invalid = true;
      continue;
    }
    if (!line.trim()) continue;
    let event: unknown;
    try {
      event = JSON.parse(line);
      capture.add(event);
    } catch {
      invalid = true;
      continue;
    }
    const message = agentMessage.safeParse(event);
    if (message.success) {
      if (typeof message.data.item.text !== 'string') {
        invalid = true;
        continue;
      }
      print(stripVTControlCharacters(message.data.item.text) + '\n');
    }
  }
  return invalid ? undefined : capture.finish();
}

export async function runCodex(
  prompt: string,
  options: ProjectOptions,
  print: (text: string) => void,
) {
  const executable = installedExecutable('codex');
  if (!executable) throw new Error('Codex unavailable');
  const project = projectFor(options.project, options.dataDir);
  const command = codexInvocation(executable, 'run');
  const child = spawn(command.file, command.args, {
    ...command.options,
    cwd: project.root,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  let processFailed = false;
  const completion = new Promise<number>((resolve) => {
    child.once('error', () => {
      processFailed = true;
    });
    child.once('close', (code) => resolve(code ?? 1));
  });
  child.stdin.on('error', () => {
    processFailed = true;
  });
  child.stdin.end(prompt, 'utf8');
  let result;
  try {
    result = await readCodexOutput(child.stdout, print);
  } catch {
    if (!child.stdout.readableEnded) child.kill();
  }
  const exit = await completion;
  if (processFailed)
    return { recorded: false, ok: false, invalidOutput: false };
  if (!result) return { recorded: false, ok: false, invalidOutput: true };
  try {
    const status = await importSnapshot(result.snapshot, 'codex', options);
    return {
      recorded: status !== 'conflict',
      ok: exit === 0 && result.outcome === 'completed' && status !== 'conflict',
      invalidOutput: false,
    };
  } catch {
    return { recorded: false, ok: false, invalidOutput: false };
  }
}
