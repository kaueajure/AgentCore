import { spawn } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import { z } from 'zod';
import { createCodexCapture } from '../adapters/codex.js';
import { installedExecutable } from '../installation/codex.js';
import { projectFor } from '../storage/project.js';
import { boundedLines } from './lines.js';
import { importSnapshot } from './observability.js';
import type { ProjectOptions } from './observability.js';

const agentMessage = z.object({
  type: z.literal('item.completed'),
  item: z.object({ type: z.literal('agent_message'), text: z.string() }),
});

export async function runCodex(
  prompt: string,
  options: ProjectOptions,
  print: (text: string) => void,
) {
  const executable = installedExecutable('codex');
  if (!executable) throw new Error('Codex unavailable');
  const project = projectFor(options.project, options.dataDir);
  const child = spawn(
    executable,
    ['exec', '--json', '--ephemeral', '--sandbox', 'workspace-write', '-'],
    {
      cwd: project.root,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  );
  const completion = new Promise<number>((resolve) => {
    child.once('error', () => resolve(1));
    child.once('close', (code) => resolve(code ?? 1));
  });
  child.stdin.on('error', () => {});
  child.stdin.end(prompt, 'utf8');
  const capture = createCodexCapture();
  let invalid = false;
  for await (const line of boundedLines(child.stdout)) {
    if (!line?.trim()) continue;
    try {
      const event: unknown = JSON.parse(line);
      capture.add(event);
      const message = agentMessage.safeParse(event);
      if (message.success)
        print(stripVTControlCharacters(message.data.item.text) + '\n');
    } catch {
      invalid = true;
    }
  }
  const exit = await completion;
  if (invalid) return { recorded: false, ok: false };
  try {
    const result = capture.finish();
    const status = await importSnapshot(result.snapshot, 'codex', options);
    return {
      recorded: status !== 'conflict',
      ok: exit === 0 && result.outcome === 'completed' && status !== 'conflict',
    };
  } catch {
    return { recorded: false, ok: false };
  }
}
