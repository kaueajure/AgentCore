import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, extname } from 'node:path';
import process from 'node:process';
import { z } from 'zod';
import { observeExperiment } from '../adapters/codex.js';
import {
  classifyCodexFailure,
  isModelIdentifier,
} from '../adapters/codex-diagnostics.js';
import type { CodexDiagnosticCode } from '../adapters/codex-diagnostics.js';
import { ExperimentError } from '../evaluation/experiment.js';
import type { ExperimentDiagnostics } from '../evaluation/experiment.js';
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

export function codexDiagnostics(binary = nativeCodex()) {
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

function nativeCodex() {
  const binary = installedExecutable('codex');
  if (
    !binary ||
    (process.platform === 'win32' && extname(binary).toLowerCase() !== '.exe')
  ) {
    throw new ExperimentError(
      'The experiment requires a native Codex executable on PATH.',
    );
  }
  return binary;
}

export function codexModels(binary = nativeCodex()) {
  try {
    const output = execFileSync(
      binary,
      ['debug', 'models', '-c', 'model_provider="openai"'],
      {
        env: codexEnv(),
        encoding: 'utf8',
        timeout: 15_000,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );
    const { models } = z
      .object({
        models: z
          .array(z.object({ slug: z.string(), visibility: z.string() }))
          .max(1000),
      })
      .parse(JSON.parse(output));
    return [
      ...new Set(
        models
          .filter(
            (entry) =>
              entry.visibility === 'list' && isModelIdentifier(entry.slug),
          )
          .map((entry) => entry.slug),
      ),
    ];
  } catch {
    throw new ExperimentError(
      'Could not read the Codex model catalog. Check the local CLI and sign-in.',
    );
  }
}

export function requireAvailableModel(model: string, models: string[]) {
  if (!models.includes(model))
    throw new ExperimentError(
      'Model unavailable in the Codex catalog. Run agentcore experiment models to see available identifiers.',
    );
}

export function probeSandbox(
  binary: string,
  workspace: string,
  protectedFiles: string[],
  protectedDirectories: string[] = [],
) {
  const source = `const f=require('node:fs');const {join}=require('node:path');const probe=join(process.cwd(),'.sandbox-probe');
  f.writeFileSync(probe,'probe',{flag:'wx'});f.unlinkSync(probe);
  const denied=(run)=>{try{run();process.exitCode=9}catch(e){if(!['EACCES','EPERM','ENOENT'].includes(e.code)&&process.exitCode!==9)process.exitCode=8}};
  const [files,dirs]=JSON.parse(process.argv[1]);
  for(const file of files){denied(()=>f.readFileSync(file));denied(()=>{const fd=f.openSync(file,'r+');process.exitCode=9;f.closeSync(fd)})}
  for(const dir of dirs){
    denied(()=>f.readdirSync(dir));
    const canary=join(dir,'.sandbox-probe-'+require('node:crypto').randomUUID());
    denied(()=>{f.writeFileSync(canary,'probe',{flag:'wx'});process.exitCode=9;f.unlinkSync(canary)});
  }`;
  try {
    execFileSync(
      binary,
      sandboxCommand(workspace, [
        '-e',
        source,
        JSON.stringify([protectedFiles, protectedDirectories]),
      ]),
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
      'Codex sandbox preflight could not confirm workspace writes and denial of protected paths.',
    );
  }
}

export function sandboxCommand(workspace: string, args: string[]) {
  return [
    'sandbox',
    ...(process.platform === 'darwin'
      ? ['macos']
      : process.platform === 'linux'
        ? ['linux']
        : []),
    '--include-managed-config',
    '-P',
    policy,
    ...isolatedArguments(),
    '-C',
    workspace,
    '--',
    process.execPath,
    ...args,
  ];
}

function codexExecArgs(model: string, config: string[]) {
  return [
    'exec',
    '--ignore-user-config',
    '--ignore-rules',
    '--ephemeral',
    '--skip-git-repo-check',
    '--json',
    '--model',
    model,
    ...isolatedArguments(),
    ...config,
    '-',
  ];
}

export function probeCodexExecArguments(
  binary: string,
  workspace: string,
  model: string,
  config: string[],
) {
  // Empty stdin cannot start a turn. A directory also fails schema loading
  // if a malformed argument were interpreted as a positional prompt.
  const result = spawnSync(
    binary,
    codexExecArgs(model, [...config, '--output-schema', workspace]),
    {
      cwd: workspace,
      env: codexEnv(),
      input: '',
      encoding: 'utf8',
      timeout: 20_000,
      maxBuffer: 8192,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  if (
    result.error ||
    result.signal ||
    result.status !== 1 ||
    result.stdout !== '' ||
    !/^No prompt provided via stdin\.\r?$/m.test(result.stderr)
  )
    throw new ExperimentError(
      'Codex rejected the experiment command before the empty prompt check.',
    );
}

export function launchExperiment(
  binary: string,
  workspace: string,
  model: string,
  prompt: string,
  timeoutMs: number,
  mcpConfig: string[],
  observeProgress = false,
  recordChild?: (pid: number) => void,
  forensics = false,
) {
  return observeCodexProcess(
    binary,
    codexExecArgs(model, mcpConfig),
    workspace,
    prompt,
    timeoutMs,
    observeProgress,
    recordChild,
    forensics,
  );
}

async function readStderr(stream: import('node:stream').Readable) {
  const reasons = new Set<CodexDiagnosticCode>();
  let present = false;
  let truncated = false;
  try {
    for await (const line of boundedLines(stream, 16 * 1024)) {
      present = true;
      if (line === null) {
        truncated = true;
        continue;
      }
      const reason = classifyCodexFailure(line);
      if (reason) reasons.add(reason);
    }
  } catch {
    truncated = true;
  }
  return { stderr: { present, truncated }, stderrReasons: [...reasons] };
}

export function observeCodexProcess(
  binary: string,
  args: string[],
  workspace: string,
  prompt: string,
  timeoutMs: number,
  observeProgress = false,
  recordChild?: (pid: number) => void,
  forensics = false,
) {
  const child = spawn(binary, args, {
    cwd: workspace,
    env: codexEnv(),
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
  }, timeoutMs);
  let started = false;
  let spawnError: string | null = null;
  let stdinError = false;
  child.once('spawn', () => {
    started = true;
  });
  child.on('error', (error: NodeJS.ErrnoException) => {
    if (!started)
      spawnError = [
        'ENOENT',
        'EACCES',
        'EPERM',
        'EINVAL',
        'ENOEXEC',
        'EMFILE',
        'ENFILE',
        'ENOMEM',
        'EAGAIN',
      ].includes(error.code ?? '')
        ? error.code!
        : 'UNKNOWN';
  });
  child.stdin.on('error', () => {
    stdinError = true;
  });
  const exited = new Promise<{
    exitCode: number | null;
    signal: NodeJS.Signals | null;
  }>((resolve) => {
    child.once('close', (exitCode, signal) => resolve({ exitCode, signal }));
  });
  let journalFailed = false;
  try {
    if (child.pid) recordChild?.(child.pid);
    child.stdin.end(prompt);
  } catch {
    journalFailed = true;
    child.stdin.destroy();
    child.kill('SIGKILL');
  }
  const evidence = Promise.all([
    exited,
    observeExperiment(
      boundedLines(child.stdout),
      observeProgress,
      forensics ? workspace : undefined,
    ).catch(() =>
      observeExperiment(
        [null],
        observeProgress,
        forensics ? workspace : undefined,
      ),
    ),
    readStderr(child.stderr),
  ])
    .then(([{ exitCode, signal }, observations, stderr]) => {
      if (journalFailed)
        throw new ExperimentError(
          'Could not record the Codex process before supplying the prompt.',
        );
      return {
        exitCode: started ? exitCode : null,
        timedOut,
        process: {
          started,
          signal,
          spawnError,
          termination: (spawnError
            ? 'spawn-error'
            : timedOut
              ? 'timeout'
              : stdinError && exitCode === null
                ? 'stdin-error'
                : signal
                  ? 'signal'
                  : 'exit') as ExperimentDiagnostics['process']['termination'],
        },
        ...stderr,
        ...observations,
      };
    })
    .finally(() => clearTimeout(timer));
  return {
    pid: child.pid,
    stop: () => child.kill('SIGKILL'),
    evidence,
    closed: exited,
  };
}
