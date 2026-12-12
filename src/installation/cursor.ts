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
import { sessionInstruction } from './session-instructions.js';

const rule = Buffer.from(
  `---\ndescription: Consult AgentCore at session start\nalwaysApply: true\n---\n\n${sessionInstruction}\n`,
);

function mcpEntry(project: Project, runtime: RuntimePaths) {
  return {
    type: 'stdio',
    command: runtime.node,
    args: [
      runtime.entry,
      'mcp',
      '--project',
      project.root,
      '--data-dir',
      project.dataRoot,
    ],
  };
}

export function configureCursorPlugin(
  project: Project,
  runtime: RuntimePaths,
  remove = false,
  home = homedir(),
) {
  const name = `agentcore-${project.id.slice(0, 16)}` as const;
  const cursor = configDirectory(home, '.cursor', !remove);
  const plugins = configDirectory(cursor, 'plugins', !remove);
  const local = configDirectory(plugins, 'local', !remove);
  const directory = configDirectory(local, name, !remove);
  if (!existsSync(directory)) return 'not-installed';

  return withSettingsLock(directory, () => {
    const manifestDirectory = configDirectory(
      directory,
      '.cursor-plugin',
      !remove,
    );
    const rules = configDirectory(directory, 'rules', !remove);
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
    if (remove) {
      for (const file of files) {
        if (file.previous)
          replaceLocalFile(file.path, file.previous, null, settingsLimit);
      }
      return files.some((file) => file.previous) ? 'removed' : 'not-installed';
    }
    // Publish the manifest last so Cursor only discovers a complete plugin.
    for (const file of files.toReversed()) {
      if (!file.previous)
        replaceLocalFile(file.path, null, file.expected, settingsLimit);
    }
    return files.every((file) => file.previous)
      ? 'already-installed'
      : 'installed';
  });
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
    let document: Record<string, unknown>;
    try {
      document = parseConfigObject(previous?.bytes);
    } catch {
      throw new InstallError('Expected valid, unambiguous Cursor MCP JSON.');
    }
    const raw = Object.hasOwn(document, 'mcpServers')
      ? document.mcpServers
      : {};
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new InstallError('Expected a Cursor mcpServers object.');
    }
    const servers = { ...raw } as Record<string, unknown>;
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
    const updateRule = () => {
      if (remove && existingRule)
        replaceLocalFile(rulePath, existingRule, null, settingsLimit);
      if (!remove && !existingRule) {
        configDirectory(directory, 'rules', true);
        replaceLocalFile(rulePath, null, rule, settingsLimit);
      }
    };
    if (Object.hasOwn(servers, 'agentcore')) {
      if (!isDeepStrictEqual(servers.agentcore, entry)) {
        throw new InstallError(
          'The Cursor agentcore entry belongs to a different command. Its configuration was preserved.',
        );
      }
      if (!remove) {
        updateRule();
        return 'already-installed';
      }
      delete servers.agentcore;
    } else {
      if (remove) {
        updateRule();
        return 'not-installed';
      }
      servers.agentcore = entry;
    }
    const next = Buffer.from(
      JSON.stringify({ ...document, mcpServers: servers }, null, 2) + '\n',
    );
    replaceLocalFile(path, previous, next, settingsLimit);
    updateRule();
    return remove ? 'removed' : 'installed';
  });
}
