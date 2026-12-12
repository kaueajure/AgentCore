import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  configDirectory,
  InstallError,
  readLocalFile,
  replaceLocalFile,
  withSettingsLock,
} from './files.js';
import { parseConfigObject, settingsLimit } from './settings.js';
import type { RuntimePaths } from './settings.js';
import type { Project } from '../storage/project.js';
import { legacySessionInstruction } from './session-instructions.js';
import { mcpArgs } from './codex.js';

const rule = Buffer.from(
  `---\ndescription: Consult AgentCore at session start\nalwaysApply: true\n---\n\n${legacySessionInstruction}\n`,
);

function mcpEntry(project: Project, runtime: RuntimePaths) {
  return {
    type: 'stdio',
    command: runtime.node,
    args: mcpArgs(project, runtime),
  };
}

export function removeLegacyCursorPlugin(
  project: Project,
  runtime: RuntimePaths,
  home = homedir(),
) {
  const name = `agentcore-${project.id.slice(0, 16)}` as const;
  const cursor = configDirectory(home, '.cursor', false);
  const plugins = configDirectory(cursor, 'plugins', false);
  const local = configDirectory(plugins, 'local', false);
  const directory = configDirectory(local, name, false);
  if (!existsSync(directory)) return 'not-installed';

  return withSettingsLock(directory, () => {
    const manifestDirectory = configDirectory(
      directory,
      '.cursor-plugin',
      false,
    );
    const rules = configDirectory(directory, 'rules', false);
    const manifest = Buffer.from(
      JSON.stringify(
        {
          name,
          description:
            'AgentCore session instruction and project efficiency metrics',
        },
        null,
        2,
      ) + '\n',
    );
    const mcp = Buffer.from(
      JSON.stringify(
        { mcpServers: { agentcore: mcpEntry(project, runtime) } },
        null,
        2,
      ) + '\n',
    );
    const files = [
      { path: join(manifestDirectory, 'plugin.json'), expected: manifest },
      { path: join(directory, 'mcp.json'), expected: mcp },
      { path: join(rules, 'session.mdc'), expected: rule },
    ].map((file) => {
      const previous = readLocalFile(file.path, settingsLimit);
      if (previous && !previous.bytes.equals(file.expected)) {
        throw new InstallError(
          'The Cursor AgentCore plugin has local changes or belongs to a different installation. Review the local plugin before retrying.',
        );
      }
      return { ...file, previous };
    });
    for (const file of files) {
      if (file.previous)
        replaceLocalFile(file.path, file.previous, null, settingsLimit);
    }
    return files.some((file) => file.previous) ? 'removed' : 'not-installed';
  });
}

function cursorSettings(bytes?: Buffer) {
  let document: Record<string, unknown>;
  try {
    document = parseConfigObject(bytes);
  } catch {
    throw new InstallError('Expected valid, unambiguous Cursor MCP JSON.');
  }
  const raw = Object.hasOwn(document, 'mcpServers') ? document.mcpServers : {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new InstallError('Expected a Cursor mcpServers object.');
  }
  return { document, servers: { ...raw } as Record<string, unknown> };
}

export function hasCursorRegistration(project: Project): boolean {
  const directory = configDirectory(project.root, '.cursor', false);
  const file = readLocalFile(join(directory, 'mcp.json'), settingsLimit);
  if (!file) return false;
  const entry = cursorSettings(file.bytes).servers.agentcore;
  if (
    !entry ||
    typeof entry !== 'object' ||
    !('args' in entry) ||
    !Array.isArray(entry.args)
  )
    return false;
  return isDeepStrictEqual(entry.args.slice(1), [
    'mcp',
    '--project',
    project.root,
    '--data-dir',
    project.dataRoot,
  ]);
}

export function configureCursor(
  project: Project,
  runtime: RuntimePaths,
  remove = false,
) {
  const directory = configDirectory(project.root, '.cursor', !remove);
  if (!existsSync(directory)) return 'not-installed';
  return withSettingsLock(directory, () => {
    const path = join(directory, 'mcp.json');
    const previous = readLocalFile(path, settingsLimit);
    const { document, servers } = cursorSettings(previous?.bytes);
    const entry = mcpEntry(project, runtime);
    const rules = configDirectory(directory, 'rules', false);
    const rulePath = join(rules, 'agentcore-session.mdc');
    const existingRule = existsSync(rules)
      ? readLocalFile(rulePath, settingsLimit)
      : null;
    if (existingRule && !existingRule.bytes.equals(rule)) {
      throw new InstallError(
        'The Cursor AgentCore session rule has local changes. Review the rule before retrying.',
      );
    }
    const removeRule = () => {
      if (existingRule)
        replaceLocalFile(rulePath, existingRule, null, settingsLimit);
    };
    if (Object.hasOwn(servers, 'agentcore')) {
      if (!isDeepStrictEqual(servers.agentcore, entry)) {
        throw new InstallError(
          'The Cursor agentcore entry belongs to a different command. Its configuration was preserved.',
        );
      }
      if (!remove) {
        removeRule();
        return 'already-installed';
      }
      delete servers.agentcore;
    } else {
      if (remove) {
        removeRule();
        return 'not-installed';
      }
      servers.agentcore = entry;
    }
    const next = Buffer.from(
      JSON.stringify({ ...document, mcpServers: servers }, null, 2) + '\n',
    );
    replaceLocalFile(path, previous, next, settingsLimit);
    removeRule();
    return remove ? 'removed' : 'installed';
  });
}
