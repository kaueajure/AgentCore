import { execFileSync } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { RuntimePaths } from './settings.js';
import type { Project } from '../storage/project.js';
import { codexHome, configureCodexRule } from './codex-rule.js';
import { InstallError, withSettingsLock } from './files.js';

export function installedExecutable(
  name: 'codex' | 'claude' | 'cursor',
): string | undefined {
  const filename =
    process.platform === 'win32'
      ? name + (name === 'cursor' ? '.cmd' : '.exe')
      : name;
  for (const directory of (process.env.PATH ?? '')
    .split(delimiter)
    .filter(isAbsolute)) {
    const path = join(directory, filename);
    try {
      if (!statSync(path).isFile()) continue;
      if (process.platform !== 'win32') accessSync(path, constants.X_OK);
      return path;
    } catch {
      // Continue checking the remaining PATH entries.
    }
  }
  return undefined;
}

const entrySchema = z.object({
  name: z.string(),
  enabled: z.boolean().optional(),
  transport: z.unknown(),
});
const stdioSchema = z.object({
  type: z.literal('stdio'),
  command: z.string(),
  args: z.array(z.string()),
});

function invoke(executable: string, args: string[], cwd: string): string {
  try {
    return execFileSync(executable, args, {
      cwd,
      encoding: 'utf8',
      timeout: 10_000,
      maxBuffer: 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    throw new InstallError(
      'The Codex MCP command failed. Check the local Codex configuration and policies.',
    );
  }
}

export function configureCodex(
  project: Project,
  runtime: RuntimePaths,
  executable: string,
  remove = false,
  home = codexHome(),
) {
  const name = 'agentcore-' + project.id.slice(0, 16);
  const args = [
    runtime.entry,
    'mcp',
    '--project',
    project.root,
    '--data-dir',
    project.dataRoot,
  ];
  // Codex owns its account configuration. Use public commands for MCP changes.
  const list = () =>
    z
      .array(entrySchema)
      .parse(
        JSON.parse(invoke(executable, ['mcp', 'list', '--json'], project.root)),
      );
  return withSettingsLock(home, () => {
    const entries = list();
    const existing = entries.find((entry) => entry.name === name);
    if (existing) {
      const transport = stdioSchema.safeParse(existing.transport);
      if (
        !transport.success ||
        !isDeepStrictEqual(transport.data, {
          type: 'stdio',
          command: runtime.node,
          args,
        })
      ) {
        throw new InstallError(
          'The project MCP name is already in use by a different command. Its configuration was preserved.',
        );
      }
      if (remove) {
        const last = !entries.some(
          (entry) => entry.name !== name && isAgentCoreEntry(entry),
        );
        if (last) configureCodexRule(home, true);
        invoke(executable, ['mcp', 'remove', name], project.root);
        if (list().some((entry) => entry.name === name))
          throw new InstallError('Codex still reports the project MCP server.');
        return { name, state: 'removed' } as const;
      }
      if (existing.enabled === false)
        throw new InstallError(
          'The matching Codex MCP entry is disabled in Codex settings.',
        );
      configureCodexRule(home, false);
      return { name, state: 'already-installed' } as const;
    }
    if (remove) {
      if (!entries.some(isAgentCoreEntry)) configureCodexRule(home, true);
      return { name, state: 'not-installed' } as const;
    }

    invoke(
      executable,
      ['mcp', 'add', name, '--', runtime.node, ...args],
      project.root,
    );
    const added = list().find((entry) => entry.name === name);
    const transport = stdioSchema.safeParse(added?.transport);
    if (
      !transport.success ||
      added?.enabled === false ||
      !isDeepStrictEqual(transport.data, {
        type: 'stdio',
        command: runtime.node,
        args,
      })
    ) {
      throw new InstallError(
        'Codex did not confirm the AgentCore MCP registration.',
      );
    }
    configureCodexRule(home, false);
    return { name, state: 'installed' } as const;
  });
}

function isAgentCoreEntry(entry: z.infer<typeof entrySchema>): boolean {
  const transport = stdioSchema.safeParse(entry.transport);
  return (
    /^agentcore-[0-9a-f]{16}$/.test(entry.name) &&
    transport.success &&
    transport.data.args[1] === 'mcp' &&
    transport.data.args[2] === '--project' &&
    transport.data.args[4] === '--data-dir'
  );
}
