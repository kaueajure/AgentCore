import {
  mkdtempSync,
  mkdirSync,
  existsSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { runCli } from '../../src/cli/index.js';
import { configureCodex } from '../../src/installation/codex.js';
import {
  configureCursor,
  configureCursorPlugin,
} from '../../src/installation/cursor.js';
import { projectFor } from '../../src/storage/project.js';

async function temporary<T>(verify: (root: string) => Promise<T> | T) {
  const parent = realpathSync(tmpdir());
  const root = realpathSync(mkdtempSync(join(parent, 'agentcore setup ')));
  try {
    return await verify(root);
  } finally {
    expect(dirname(root)).toBe(parent);
    rmSync(root, { recursive: true, force: true });
  }
}

it('registers once, preserves other entries and removes only the matching entry', () =>
  temporary((root) => {
    // The installed Node executable invokes this disposable local shim in place of Codex.
    writeFileSync(
      join(root, 'mcp'),
      `
    const fs = require('node:fs');
    const entries = JSON.parse(fs.readFileSync('entries.json', 'utf8'));
    const [verb, name, dash, command, ...args] = process.argv.slice(2);
    if (verb === 'list') console.log(JSON.stringify(entries));
    else {
      const items = entries.filter((entry) => entry.name !== name);
      if (verb === 'add') {
        if (dash !== '--') process.exit(2);
        items.push({ name, enabled: true, transport: { type: 'stdio', command, args } });
      }
      fs.writeFileSync('entries.json', JSON.stringify(items));
    }
  `,
    );
    const list = join(root, 'entries.json');
    const thirdParty = { name: 'other', transport: { type: 'http' } };
    writeFileSync(list, JSON.stringify([thirdParty]));
    const project = projectFor(root, join(root, 'data'));
    const runtime = { node: process.execPath, entry: join(root, 'bin.js') };
    const agents = join(root, 'AGENTS.override.md');
    const original = '\ufeff# Existing rule\r\n\r\nPreserve this.\r\n';
    writeFileSync(agents, original);
    const created = configureCodex(
      project,
      runtime,
      process.execPath,
      false,
      root,
    );
    const configured = readFileSync(agents, 'utf8');
    expect(configured).toContain('At the start of every new session');
    expect(configured.startsWith('\ufeff')).toBe(true);
    expect(configured.endsWith(original.slice(1))).toBe(true);
    expect(existsSync(join(root, 'AGENTS.md'))).toBe(false);
    expect(created.state).toBe('installed');
    expect(
      configureCodex(project, runtime, process.execPath, false, root).state,
    ).toBe('already-installed');
    expect(readFileSync(agents, 'utf8')).toBe(configured);
    expect(() =>
      configureCodex(
        project,
        { ...runtime, entry: join(root, 'foreign.js') },
        process.execPath,
        false,
        root,
      ),
    ).toThrow(/preserved/);
    expect(
      configureCodex(project, runtime, process.execPath, true, root).state,
    ).toBe('removed');
    expect(readFileSync(agents, 'utf8')).toBe(original);
    expect(JSON.parse(readFileSync(list, 'utf8'))).toEqual([thirdParty]);
  }));

it('merges the Cursor project configuration without replacing existing tools', () =>
  temporary((root) => {
    const project = projectFor(root, join(root, 'data'));
    const runtime = { node: process.execPath, entry: join(root, 'entry.js') };
    expect(configureCursor(project, runtime)).toBe('installed');
    const path = join(root, '.cursor', 'mcp.json');
    const rule = join(root, '.cursor', 'rules', 'agentcore-session.mdc');
    expect(readFileSync(rule, 'utf8')).toContain('alwaysApply: true');
    const document = JSON.parse(readFileSync(path, 'utf8'));
    document.mcpServers.other = { command: 'other' };
    writeFileSync(path, JSON.stringify(document));
    expect(configureCursor(project, runtime)).toBe('already-installed');
    expect(configureCursor(project, runtime, true)).toBe('removed');
    expect(existsSync(rule)).toBe(false);
    expect(JSON.parse(readFileSync(path, 'utf8')).mcpServers).toEqual({
      other: { command: 'other' },
    });
  }));

it('installs the Cursor local user plugin and removes only its exact files', () =>
  temporary((root) => {
    const workspace = join(root, 'workspace');
    mkdirSync(workspace);
    const project = projectFor(workspace, join(root, 'data'));
    const runtime = { node: process.execPath, entry: join(root, 'entry.js') };
    const name = `agentcore-${project.id.slice(0, 16)}`;
    const plugin = join(root, '.cursor', 'plugins', 'local', name);
    const path = join(plugin, '.cursor-plugin', 'plugin.json');
    const rule = join(plugin, 'rules', 'session.mdc');
    expect(configureCursorPlugin(project, runtime, false, root)).toBe(
      'installed',
    );
    expect(configureCursorPlugin(project, runtime, false, root)).toBe(
      'already-installed',
    );
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ name });
    expect(
      JSON.parse(readFileSync(join(plugin, 'mcp.json'), 'utf8')),
    ).toMatchObject({
      mcpServers: {
        agentcore: {
          command: runtime.node,
          args: [
            runtime.entry,
            'mcp',
            '--project',
            project.root,
            '--data-dir',
            project.dataRoot,
          ],
        },
      },
    });
    const original = readFileSync(rule, 'utf8');
    expect(original).toContain('alwaysApply: true');
    writeFileSync(rule, 'External configuration');
    expect(() => configureCursorPlugin(project, runtime, true, root)).toThrow(
      /local changes/,
    );
    expect(existsSync(path)).toBe(true);
    writeFileSync(rule, original);
    expect(configureCursorPlugin(project, runtime, true, root)).toBe('removed');
    expect(existsSync(path)).toBe(false);
    expect(existsSync(rule)).toBe(false);
  }));

it('negotiates MCP and exposes only allowlisted project metrics', () =>
  temporary(async (root) => {
    const data = join(root, 'data');
    async function execute(command: string, input: string) {
      let stdout = '';
      let stderr = '';
      const code = await runCli(
        [command, '--project', root, '--data-dir', data],
        '0.3.0',
        {
          writeOut: (message) => {
            stdout += message;
          },
          writeErr: (message) => {
            stderr += message;
          },
        },
        () => Readable.from([Buffer.from(input)]),
      );
      expect(code).toBe(0);
      expect(stderr).toBe('');
      return stdout;
    }
    await execute(
      'import-codex',
      [
        { type: 'thread.started', thread_id: 'private-thread-name' },
        { type: 'turn.started' },
        {
          type: 'item.completed',
          item: { id: 'item_1', type: 'agent_message', text: 'private-prompt' },
        },
        {
          type: 'turn.completed',
          usage: { input_tokens: 143, output_tokens: 22 },
        },
      ]
        .map((line) => JSON.stringify(line))
        .join('\n'),
    );
    const input =
      [
        {
          jsonrpc: '2.0',
          id: 0,
          method: 'initialize',
          params: { protocolVersion: '2025-06-18' },
        },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'agentcore_summary' },
        },
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'agentcore_summary',
            arguments: { project: '../other' },
          },
        },
      ]
        .map((line) => JSON.stringify(line))
        .join('\n') + '\n';
    const stdout = await execute('mcp', input);
    const messages = stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(messages).toHaveLength(4);
    expect(messages[0].result.protocolVersion).toBe('2025-06-18');
    expect(messages[0].result.instructions).toContain('agentcore_summary');
    expect(messages[1].result.tools[0].name).toBe('agentcore_summary');
    expect(JSON.parse(messages[2].result.content[0].text)).toMatchObject({
      tokenSavings: null,
      billedCostSavings: null,
      recentSessions: [
        {
          platform: 'codex',
          metrics: { input_tokens: 143, output_tokens: 22 },
        },
      ],
    });
    expect(messages[3].error.code).toBe(-32602);
    expect(stdout).not.toContain('private-thread-name');
    expect(stdout).not.toContain('private-prompt');
  }));
