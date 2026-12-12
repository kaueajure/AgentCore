import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, extname, isAbsolute, join } from 'node:path';
import process from 'node:process';
import { InstallError } from './files.js';

export function installedExecutable(name: 'codex' | 'claude' | 'cursor') {
  const windows = process.platform === 'win32';
  const suffixes = windows ? ['.exe', '.cmd', '.bat'] : [''];
  const filenames = suffixes.map((suffix) => name + suffix);
  if (name === 'cursor') {
    filenames.push(...suffixes.map((suffix) => 'cursor-agent' + suffix));
    if (windows) filenames.push('cursor-agent.ps1');
  }
  for (const entry of (process.env.PATH ?? '').split(delimiter)) {
    const directory = windows ? entry.replace(/^"(.*)"$/, '$1') : entry;
    if (!isAbsolute(directory)) continue;
    for (const filename of filenames) {
      const path = join(directory, filename);
      try {
        if (!statSync(path).isFile()) continue;
        if (!windows) accessSync(path, constants.X_OK);
        return path;
      } catch {
        // Continue checking PATH.
      }
    }
  }
  return undefined;
}

const commands = {
  run: {
    args: [
      'exec',
      '--json',
      '--ephemeral',
      '--sandbox',
      'workspace-write',
      '-',
    ],
    shim: '""%AGENTCORE_CODEX_SHIM%" exec --json --ephemeral --sandbox workspace-write -"',
  },
  list: {
    args: ['mcp', 'list', '--json'],
    shim: '""%AGENTCORE_CODEX_SHIM%" mcp list --json"',
  },
  remove: {
    args: ['mcp', 'remove'],
    shim: '""%AGENTCORE_CODEX_SHIM%" mcp remove %AGENTCORE_CODEX_SERVER%"',
  },
};

export function codexInvocation(
  executable: string,
  operation: Exclude<keyof typeof commands, 'remove'>,
): ReturnType<typeof invocation>;
export function codexInvocation(
  executable: string,
  operation: 'remove',
  server: string,
): ReturnType<typeof invocation>;
export function codexInvocation(
  executable: string,
  operation: keyof typeof commands,
  server?: string,
) {
  return invocation(executable, operation, server);
}

function invocation(
  executable: string,
  operation: keyof typeof commands,
  server?: string,
) {
  if (
    operation === 'remove' &&
    (!server || !/^agentcore-[0-9a-f]{16}$/.test(server))
  ) {
    throw new InstallError('Invalid AgentCore MCP server name.');
  }
  const command = commands[operation];
  if (
    process.platform !== 'win32' ||
    !['.cmd', '.bat'].includes(extname(executable).toLowerCase())
  ) {
    return {
      file: executable,
      args: server ? [...command.args, server] : command.args,
      options: { windowsHide: true },
    };
  }
  const system = process.env.SystemRoot;
  if (
    !system ||
    !isAbsolute(system) ||
    !isAbsolute(executable) ||
    /["\r\n]/.test(executable)
  ) {
    throw new InstallError('Cannot launch the Codex Windows shim safely.');
  }
  // Only constant command templates reach cmd.exe. Prompts use stdin and paths use cwd.
  return {
    file: join(system, 'System32', 'cmd.exe'),
    args: ['/d', '/v:off', '/s', '/c', command.shim],
    options: {
      windowsHide: true,
      windowsVerbatimArguments: true,
      env: {
        ...process.env,
        AGENTCORE_CODEX_SHIM: executable,
        AGENTCORE_CODEX_SERVER: server ?? '',
      },
    },
  };
}
