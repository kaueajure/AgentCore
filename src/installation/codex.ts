import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parse } from 'smol-toml';
import { z } from 'zod';
import type { Project } from '../storage/project.js';
import { codexHome, configureSessionRules } from './codex-rule.js';
import { codexInvocation } from './executable.js';
import {
  configDirectory,
  InstallError,
  readLocalFile,
  replaceLocalFile,
  withSettingsLock,
} from './files.js';
import { settingsLimit } from './settings.js';
import type { RuntimePaths } from './settings.js';

const start = '# AgentCore MCP configuration start';
const end = '# AgentCore MCP configuration end';
const createdFile = '# AgentCore created this file\n';
const serverName = 'agentcore';

export function mcpArgs(project: Project, runtime: RuntimePaths) {
  return [
    runtime.entry,
    'mcp',
    '--project',
    project.root,
    '--data-dir',
    project.dataRoot,
  ];
}

function parseConfig(content: Buffer) {
  try {
    return parse(new TextDecoder('utf-8', { fatal: true }).decode(content));
  } catch {
    throw new InstallError(
      'Expected valid Codex project TOML with a separate MCP server table.',
    );
  }
}

function projectConfigPath(project: Project, create = false) {
  return join(configDirectory(project.root, '.codex', create), 'config.toml');
}

export function hasCodexRegistration(project: Project) {
  return (
    readLocalFile(projectConfigPath(project), settingsLimit)?.bytes.includes(
      start,
    ) ?? false
  );
}

/** Caller serializes project settings edits. */
export function configureCodex(
  project: Project,
  runtime: RuntimePaths,
  remove = false,
) {
  const path = projectConfigPath(project, !remove);
  const previous = readLocalFile(path, settingsLimit);
  const content = previous?.bytes ?? Buffer.alloc(0);
  const transport = { command: runtime.node, args: mcpArgs(project, runtime) };
  const text = `\n\n${start}\n[mcp_servers.${serverName}]\ncommand = ${JSON.stringify(transport.command)}\nargs = ${JSON.stringify(transport.args)}\n${end}\n`;
  const lineEnding = content.includes('\r\n') ? '\r\n' : '\n';
  const block = (created: boolean, ending: string) =>
    Buffer.from((created ? createdFile + text : text).replaceAll('\n', ending));
  const candidates = [true, false].flatMap((created) =>
    ['\n', '\r\n'].map((ending) => ({
      created,
      bytes: block(created, ending),
    })),
  );
  const match = candidates.find(({ bytes }) => content.includes(bytes));
  const index = match ? content.indexOf(match.bytes) : -1;
  if (index === -1 && (content.includes(start) || content.includes(end))) {
    throw new InstallError(
      'The managed Codex MCP configuration has local changes or uses a different installation.',
    );
  }
  if (remove && index === -1) return 'not-installed';
  const existing = parseConfig(content);
  const servers = existing.mcp_servers;
  if (match) {
    const remainder = Buffer.concat([
      content.subarray(0, index),
      content.subarray(index + match.bytes.length),
    ]);
    const original = parseConfig(remainder);
    if (
      !isDeepStrictEqual(
        existing,
        {
          ...original,
          mcp_servers: {
            ...(original.mcp_servers as object),
            [serverName]: transport,
          },
        },
        { skipPrototype: true },
      )
    ) {
      throw new InstallError(
        'Codex MCP configuration extends the managed server. Review it before retrying.',
      );
    }
    if (!remove) return 'already-installed';
    replaceLocalFile(
      path,
      previous,
      match.created && remainder.length === 0 ? null : remainder,
      settingsLimit,
    );
    return 'removed';
  }
  if (typeof servers === 'object' && Object.hasOwn(servers, serverName)) {
    throw new InstallError(
      'The Codex agentcore server is already configured. Its configuration was preserved.',
    );
  }
  const next = Buffer.concat([content, block(!previous, lineEnding)]);
  if (
    !isDeepStrictEqual(
      parseConfig(next),
      {
        ...existing,
        mcp_servers: { ...(servers as object), [serverName]: transport },
      },
      { skipPrototype: true },
    )
  ) {
    throw new InstallError(
      'Adding the managed Codex MCP table would change other settings.',
    );
  }
  replaceLocalFile(path, previous, next, settingsLimit);
  return 'installed';
}

const entryList = z.array(
  z.object({ name: z.string(), transport: z.unknown() }),
);

/** Remove only the known project registration from older AgentCore versions. */
export function removeLegacyCodex(
  project: Project,
  runtime: RuntimePaths,
  executable: string,
  home = codexHome(),
) {
  if (!home || !existsSync(home)) return;
  const name = 'agentcore-' + project.id.slice(0, 16);
  withSettingsLock(home, () => {
    const invoke = (operation: ReturnType<typeof codexInvocation>) => {
      try {
        return execFileSync(operation.file, operation.args, {
          ...operation.options,
          cwd: home,
          encoding: 'utf8',
          timeout: 10_000,
          maxBuffer: 1024 * 1024,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch {
        throw new InstallError('Could not check legacy Codex MCP settings.');
      }
    };
    const list = () =>
      entryList.parse(JSON.parse(invoke(codexInvocation(executable, 'list'))));
    const entry = list().find((item) => item.name === name);
    if (entry) {
      const transport = z
        .object({
          type: z.literal('stdio'),
          command: z.string(),
          args: z.array(z.string()),
        })
        .safeParse(entry.transport);
      if (
        !transport.success ||
        !isDeepStrictEqual(transport.data, {
          type: 'stdio',
          command: runtime.node,
          args: mcpArgs(project, runtime),
        })
      ) {
        throw new InstallError(
          'The legacy Codex server differs from this installation. Its settings were preserved.',
        );
      }
      invoke(codexInvocation(executable, 'remove', name));
      if (list().some((item) => item.name === name))
        throw new InstallError('Codex still reports the legacy server.');
    }
    // The previous global instruction would prompt for data outside the active workspace.
    configureSessionRules(home, true, true);
  });
}
