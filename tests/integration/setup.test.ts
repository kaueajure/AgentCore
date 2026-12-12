import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { Readable } from 'node:stream';
import { parse } from 'smol-toml';
import { expect, it } from 'vitest';
import { runCli } from '../../src/cli/index.js';
import {
  configureCodex,
  removeLegacyCodex,
} from '../../src/installation/codex.js';
import { removeLegacyCursorPlugin } from '../../src/installation/cursor.js';
import { legacySessionInstruction } from '../../src/installation/session-instructions.js';
import { setupProjectAgents } from '../../src/installation/setup.js';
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

async function cli(args: string[], input: unknown[]) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(
    args,
    '0.3.1',
    {
      writeOut: (text) => {
        stdout += text;
      },
      writeErr: (text) => {
        stderr += text;
      },
    },
    () => Readable.from(input.map((event) => JSON.stringify(event) + '\n')),
  );
  expect(stderr).toBe('');
  expect(code).toBe(0);
  return stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
}

it('keeps real SQLite metrics and configurations isolated across two projects', () =>
  temporary(async (root) => {
    const data = join(root, 'shared-data');
    const home = join(root, 'fake-home');
    mkdirSync(home);
    const homes = { codex: join(home, '.codex'), cursor: home };
    const runtime = { node: process.execPath, entry: join(root, 'bin.js') };
    const projects = ['first', 'second'].map((name) => {
      const path = join(root, name);
      mkdirSync(path);
      return projectFor(path, data);
    });
    const [first, second] = projects as [
      (typeof projects)[number],
      (typeof projects)[number],
    ];
    const firstAgents = join(first.root, 'AGENTS.md');
    const original = '\ufeff# Existing instructions\r\n\r\nPreserve this.\r\n';
    writeFileSync(firstAgents, original);
    const override = join(first.root, 'AGENTS.override.md');
    writeFileSync(override, '# Existing override\n');
    const originalToml =
      '# Existing settings\r\nmodel = "test"\r\n\r\n[mcp_servers.third_party]\r\ncommand = "keep"\r\n';
    const toml = join(first.root, '.codex', 'config.toml');
    mkdirSync(dirname(toml));
    writeFileSync(toml, originalToml);
    const cursorJson = join(first.root, '.cursor', 'mcp.json');
    mkdirSync(dirname(cursorJson));
    writeFileSync(
      cursorJson,
      JSON.stringify({ mcpServers: { other: { command: 'keep' } } }),
    );
    const setup = { codex: process.execPath, cursor: 'present' };
    for (const [index, project] of projects.entries()) {
      expect(setupProjectAgents(project, runtime, setup, homes)).toEqual({
        codex: 'installed',
        cursor: 'installed',
      });
      expect(setupProjectAgents(project, runtime, setup, homes)).toEqual({
        codex: 'already-installed',
        cursor: 'already-installed',
      });
      const instructions = readFileSync(
        join(project.root, 'AGENTS.md'),
        'utf8',
      );
      expect(instructions.match(/agentcore:session:start/g)).toHaveLength(1);
      expect(instructions).toContain('projectRoot');

      await cli(
        ['import-codex', '--project', project.root, '--data-dir', data],
        [
          { type: 'thread.started', thread_id: 'same-id-on-purpose' },
          { type: 'turn.started' },
          {
            type: 'turn.completed',
            usage: { input_tokens: 101 + index, output_tokens: 2 },
          },
        ],
      );
    }
    expect(readFileSync(override, 'utf8')).toContain('projectRoot');
    expect(existsSync(join(home, '.cursor'))).toBe(false);
    expect(existsSync(homes.codex)).toBe(false);
    expect(parse(readFileSync(toml, 'utf8'))).toMatchObject({
      model: 'test',
      mcp_servers: { third_party: { command: 'keep' } },
    });

    const initialize = {
      jsonrpc: '2.0',
      method: 'initialize',
      id: 1,
      params: { protocolVersion: '2025-11-25' },
    };
    const call = (id: number, projectRoot?: string) => ({
      jsonrpc: '2.0',
      method: 'tools/call',
      id,
      params: { name: 'agentcore_summary', arguments: { projectRoot } },
    });
    for (const [index, project] of projects.entries()) {
      const codex = parse(
        readFileSync(join(project.root, '.codex', 'config.toml'), 'utf8'),
      ) as unknown as { mcp_servers: { agentcore: { args: string[] } } };
      const cursor = JSON.parse(
        readFileSync(join(project.root, '.cursor', 'mcp.json'), 'utf8'),
      );
      const commands = [
        codex.mcp_servers.agentcore.args,
        cursor.mcpServers.agentcore.args as string[],
      ];
      for (const args of commands) {
        const [initialized, listed, own, other, missing] = await cli(
          args.slice(1),
          [
            initialize,
            { jsonrpc: '2.0', id: 2, method: 'tools/list' },
            call(3, project.root),
            call(4, projects[1 - index]!.root),
            call(5),
          ],
        );
        expect(initialized.result.protocolVersion).toBe('2025-11-25');
        expect(listed.result.tools[0].inputSchema.required).toEqual([
          'projectRoot',
        ]);
        expect(JSON.parse(own.result.content[0].text)).toMatchObject({
          tokenSavings: null,
          billedCostSavings: null,
          recentSessions: [
            {
              platform: 'codex',
              metrics: { input_tokens: 101 + index, output_tokens: 2 },
            },
          ],
        });
        expect(JSON.stringify(own)).not.toContain('same-id-on-purpose');
        expect(other.error.code).toBe(-32602);
        expect(missing.error.code).toBe(-32602);
        if (process.platform === 'win32') {
          const [, alias] = await cli(args.slice(1), [
            initialize,
            call(2, project.root.toUpperCase()),
          ]);
          expect(alias.result.content).toEqual(own.result.content);
        }
      }
    }
    expect(
      setupProjectAgents(first, runtime, { removeCursor: true }, homes).cursor,
    ).toBe('removed');
    expect(readFileSync(firstAgents, 'utf8')).toContain('projectRoot');
    expect(
      setupProjectAgents(first, runtime, { removeCodex: true }, homes).codex,
    ).toBe('removed');
    expect(readFileSync(firstAgents, 'utf8')).toBe(original);
    expect(readFileSync(override, 'utf8')).toBe('# Existing override\n');
    expect(readFileSync(toml, 'utf8')).toBe(originalToml);
    expect(JSON.parse(readFileSync(cursorJson, 'utf8')).mcpServers).toEqual({
      other: { command: 'keep' },
    });
    expect(readFileSync(join(second.root, 'AGENTS.md'), 'utf8')).toContain(
      'projectRoot',
    );
  }));

it('preserves a conflicting Codex MCP entry and edited managed TOML', () =>
  temporary((root) => {
    const project = projectFor(root);
    const runtime = { node: process.execPath, entry: join(root, 'bin.js') };
    const path = join(root, '.codex', 'config.toml');
    mkdirSync(dirname(path));
    const conflict = '[mcp_servers."agentcore"]\ncommand = "keep"\n';
    writeFileSync(path, conflict);
    expect(() => configureCodex(project, runtime)).toThrow(
      /already configured/,
    );
    expect(readFileSync(path, 'utf8')).toBe(conflict);
    writeFileSync(path, '');
    configureCodex(project, runtime);
    const edited = readFileSync(path, 'utf8').replace(
      'command = ',
      'enabled = false\ncommand = ',
    );
    writeFileSync(path, edited);
    expect(() => configureCodex(project, runtime, true)).toThrow(
      /local changes/,
    );
    expect(readFileSync(path, 'utf8')).toBe(edited);
  }));

it('cleans owned legacy global entries and preserves unrelated settings', () =>
  temporary((root) => {
    const project = projectFor(root, join(root, 'data'));
    const runtime = { node: process.execPath, entry: join(root, 'bin.js') };
    const name = `agentcore-${project.id.slice(0, 16)}`;
    const entry = {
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
    const thirdParty = { name: 'other', transport: { type: 'http' } };
    const entries = join(root, 'entries.json');
    writeFileSync(
      entries,
      JSON.stringify([thirdParty, { name, transport: entry }]),
    );
    // Real subprocess exercises the Codex CLI argument contract without a user account.
    writeFileSync(
      join(root, 'mcp'),
      `const fs = require('node:fs');
    const items = JSON.parse(fs.readFileSync('entries.json', 'utf8'));
    if (process.argv[2] === 'list') console.log(JSON.stringify(items));
    else fs.writeFileSync('entries.json', JSON.stringify(items.filter(item => item.name !== process.argv[3])));`,
    );
    const agents = join(root, 'AGENTS.md');
    writeFileSync(
      agents,
      `<!-- agentcore:session:start -->\n## AgentCore\n\n${legacySessionInstruction}\n<!-- agentcore:session:end -->\n\n# Keep\n`,
    );
    removeLegacyCodex(project, runtime, process.execPath, root);
    expect(JSON.parse(readFileSync(entries, 'utf8'))).toEqual([thirdParty]);
    expect(readFileSync(agents, 'utf8')).toBe('# Keep\n');

    const plugin = join(root, '.cursor', 'plugins', 'local', name);
    const manifest = join(plugin, '.cursor-plugin', 'plugin.json');
    const rule = join(plugin, 'rules', 'session.mdc');
    mkdirSync(dirname(manifest), { recursive: true });
    mkdirSync(dirname(rule));
    writeFileSync(
      manifest,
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
    writeFileSync(
      join(plugin, 'mcp.json'),
      JSON.stringify({ mcpServers: { agentcore: entry } }, null, 2) + '\n',
    );
    writeFileSync(rule, 'Custom rule');
    expect(() => removeLegacyCursorPlugin(project, runtime, root)).toThrow(
      /local changes/,
    );
    expect(existsSync(manifest)).toBe(true);
    writeFileSync(
      rule,
      `---\ndescription: Consult AgentCore at session start\nalwaysApply: true\n---\n\n${legacySessionInstruction}\n`,
    );
    expect(removeLegacyCursorPlugin(project, runtime, root)).toBe('removed');
    expect(existsSync(manifest)).toBe(false);
    expect(existsSync(rule)).toBe(false);
  }));
