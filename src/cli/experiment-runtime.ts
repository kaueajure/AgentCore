import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, extname } from 'node:path';
import process from 'node:process';
import { observeExperiment } from '../adapters/codex.js';
import { ExperimentError } from '../evaluation/experiment.js';
import { installedExecutable } from '../installation/executable.js';
import { boundedLines } from './lines.js';

const policy = 'agentcore-experiment';
const kept = new Set([
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'WINDIR',
  'COMSPEC',
  'HOME',
  'USERPROFILE',
  'LOCALAPPDATA',
  'APPDATA',
  'TMPDIR',
  'TMP',
  'TEMP',
  'CODEX_HOME',
  'PROGRAMDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
]);
const codexEnv = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(([key]) => kept.has(key.toUpperCase())),
  );

const runConfig = [
  '-c',
  'model_provider="openai"',
  '-c',
  'forced_login_method="chatgpt"',
  '-c',
  'web_search="disabled"',
  '-c',
  'approval_policy="never"',
  '-c',
  'features.hooks=false',
  '-c',
  'project_doc_max_bytes=0',
];

export function isolatedArguments() {
  const table = `permissions.${policy}`;
  const nodeDirectory = dirname(realpathSync.native(process.execPath));
  return [
    ...runConfig,
    '-c',
    `default_permissions=${JSON.stringify(policy)}`,
    '-c',
    `${table}={filesystem={ ":root"="deny", ":minimal"="read", ":workspace_roots"={"."="write"}, ${JSON.stringify(nodeDirectory)}="read" }, network={enabled=false}}`,
    ...(process.platform === 'win32' ? ['-c', 'windows.sandbox="mxc"'] : []),
  ];
}

export function codexDiagnostics() {
  const binary = installedExecutable('codex');
  if (
    !binary ||
    (process.platform === 'win32' && extname(binary).toLowerCase() !== '.exe')
  ) {
    throw new ExperimentError(
      'The experiment requires a native Codex executable on PATH.',
    );
  }
  const inspect = (args: string[]) =>
    execFileSync(binary, args, {
      env: codexEnv(),
      encoding: 'utf8',
      timeout: 8000,
      maxBuffer: 131072,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  const version = inspect(['--version']).trim();
  const help = inspect(['exec', '--help']);
  const required = [
    '--ignore-user-config',
    '--ignore-rules',
    '--ephemeral',
    '--skip-git-repo-check',
    '--json',
  ];
  if (!required.every((flag) => help.includes(flag)))
    throw new ExperimentError(
      'The installed Codex lacks required experiment flags.',
    );
  const login = spawnSync(binary, ['login', 'status'], {
    env: codexEnv(),
    encoding: 'utf8',
    timeout: 8000,
    maxBuffer: 65536,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const chatgpt =
    login.status === 0 &&
    /^Logged in using ChatGPT\s*$/m.test(login.stdout + '\n' + login.stderr);
  return { binary, version, chatgpt };
}

export function probeSandbox(
  binary: string,
  workspace: string,
  protectedFiles: string[],
) {
  const platform =
    process.platform === 'darwin'
      ? ['macos']
      : process.platform === 'linux'
        ? ['linux']
        : [];
  const source = `const f=require('node:fs');const {join}=require('node:path');const probe=join(process.cwd(),'.sandbox-probe');
  f.writeFileSync(probe,'probe',{flag:'wx'});f.unlinkSync(probe);
  for(const file of process.argv.slice(1)){try{f.readFileSync(file);process.exitCode=9}catch(e){if(!['EACCES','EPERM','ENOENT'].includes(e.code))process.exitCode=8}}`;
  try {
    execFileSync(
      binary,
      [
        'sandbox',
        ...platform,
        '--include-managed-config',
        '-P',
        policy,
        ...isolatedArguments(),
        '-C',
        workspace,
        '--',
        process.execPath,
        '-e',
        source,
        ...protectedFiles,
      ],
      {
        cwd: workspace,
        env: codexEnv(),
        timeout: 30000,
        maxBuffer: 65536,
        windowsHide: true,
        stdio: 'ignore',
      },
    );
  } catch {
    throw new ExperimentError(
      'Codex sandbox preflight could not confirm writable workspace and protected verifier isolation.',
    );
  }
}

export function launchExperiment(
  binary: string,
  workspace: string,
  model: string,
  prompt: string,
  timeoutMs: number,
  mcpConfig: string[],
) {
  const child = spawn(
    binary,
    [
      'exec',
      '--ignore-user-config',
      '--ignore-rules',
      '--ephemeral',
      '--skip-git-repo-check',
      '--json',
      '--model',
      model,
      ...isolatedArguments(),
      ...mcpConfig,
      '-',
    ],
    {
      cwd: workspace,
      env: codexEnv(),
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    },
  );
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
  }, timeoutMs);
  child.stdin.on('error', () => child.kill());
  child.stdin.end(prompt);
  const exited = new Promise<number | null>((resolve) => {
    child.on('error', () => {});
    child.once('close', (code) => resolve(code));
  });
  const evidence = Promise.all([
    exited,
    observeExperiment(boundedLines(child.stdout)),
  ])
    .then(([exitCode, observations]) => ({
      exitCode,
      timedOut,
      ...observations,
    }))
    .finally(() => clearTimeout(timer));
  return { pid: child.pid, stop: () => child.kill('SIGKILL'), evidence };
}
