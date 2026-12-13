import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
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
import { createInterface } from 'node:readline';

const npmCli = process.env.npm_execpath;
assert(npmCli, 'Run this check with npm run test:package.');
const options = process.argv.slice(2);
assert(
  options.length === 0 || (options.length === 1 && options[0] === '--built'),
);

const repository = realpathSync(process.cwd());
const manifest = JSON.parse(
  readFileSync(join(repository, 'package.json'), 'utf8'),
);
const reuseBuild = options.length === 1;
if (reuseBuild) {
  assert.equal(
    manifest.scripts.prepack,
    'npm run build',
    'Review the reuse path if the prepack lifecycle changes.',
  );
  assert(
    existsSync(join(repository, manifest.bin.agentcore)),
    'Run npm run prepack before using --built.',
  );
}
const tempRoot = realpathSync(tmpdir());
const temporaryDirectory = realpathSync(
  mkdtempSync(join(tempRoot, 'AgentCore package ü ')),
);
assert.equal(dirname(temporaryDirectory), tempRoot);

function npm(args, cwd) {
  return execFileSync(process.execPath, [npmCli, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 120_000,
  });
}

try {
  const inventory = JSON.parse(
    npm(
      [
        'pack',
        '--json',
        '--pack-destination',
        temporaryDirectory,
        ...(reuseBuild ? ['--ignore-scripts'] : []),
      ],
      repository,
    ),
  );
  assert.equal(inventory.length, 1);
  const [packed] = inventory;
  const paths = packed.files.map(({ path }) => path);
  const experimentFiles = [
    'scripts/check-native-pilot.mjs',
    'benchmarks/native/tasks.mjs',
    'benchmarks/native/pilot-lock.json',
  ];
  for (const file of [
    manifest.bin.agentcore,
    'dist/index.js',
    'dist/index.d.ts',
    'README.md',
    'LICENSE',
    'CHANGELOG.md',
    'SECURITY.md',
    ...experimentFiles,
  ]) {
    assert(paths.includes(file), `Missing from tarball: ${file}`);
  }
  assert(
    paths.every(
      (path) =>
        path.startsWith('dist/') ||
        [
          'package.json',
          'README.md',
          'LICENSE',
          'CHANGELOG.md',
          'SECURITY.md',
          ...experimentFiles,
        ].includes(path),
    ),
  );

  const tarball = join(temporaryDirectory, packed.filename);
  writeFileSync(
    join(temporaryDirectory, 'package.json'),
    JSON.stringify({ private: true }),
  );
  npm(
    [
      'install',
      '--ignore-scripts',
      '--omit=dev',
      '--no-audit',
      '--no-fund',
      tarball,
    ],
    temporaryDirectory,
  );

  const shim = process.platform === 'win32' ? 'agentcore.cmd' : 'agentcore';
  assert(existsSync(join(temporaryDirectory, 'node_modules', '.bin', shim)));
  const version = npm(
    ['exec', '--offline', '--', 'agentcore', '--version'],
    temporaryDirectory,
  );
  assert.equal(version.trim(), manifest.version);
  const help = npm(
    ['exec', '--offline', '--', 'agentcore', '--help'],
    temporaryDirectory,
  );
  assert.match(help, /Usage: agentcore/);

  const consumer = `
    import assert from 'node:assert/strict';
    import { eventEnvelopeSchema, metricReadingSchema } from ${JSON.stringify(manifest.name)};
    assert.equal(eventEnvelopeSchema.safeParse({ schemaVersion: 2 }).success, false);
    assert.equal(metricReadingSchema.parse({
      schemaVersion: 1, kind: 'cost', unit: 'usd_micros', scope: 'session', subjectId: 'smoke-1',
      status: 'unavailable', reason: 'not-collected', coverage: 'unknown', source: 'smoke',
    }).status, 'unavailable');
  `;
  execFileSync(process.execPath, ['--input-type=module', '--eval', consumer], {
    cwd: temporaryDirectory,
    timeout: 15_000,
  });

  const settingsDirectory = join(temporaryDirectory, '.claude');
  mkdirSync(settingsDirectory);
  const entry = join(
    temporaryDirectory,
    'node_modules',
    manifest.name,
    manifest.bin.agentcore,
  );
  const dataDirectory = join(temporaryDirectory, 'private test storage');
  const scope = ['--project', temporaryDirectory, '--data-dir', dataDirectory];
  const packagedVerifier = join(
    temporaryDirectory,
    'node_modules',
    manifest.name,
    experimentFiles[0],
  );
  const calibration = JSON.parse(
    execFileSync(process.execPath, [packagedVerifier], {
      cwd: temporaryDirectory,
      encoding: 'utf8',
      timeout: 15_000,
    }),
  );
  assert.equal(calibration.mode, 'verifier-calibration');
  assert.equal(calibration.results.length, 2);
  const experimentList = JSON.parse(
    execFileSync(process.execPath, [entry, 'experiment', 'list', ...scope], {
      cwd: temporaryDirectory,
      encoding: 'utf8',
      timeout: 15_000,
    }),
  );
  assert.deepEqual(experimentList, []);
  const settingsPath = join(settingsDirectory, 'settings.local.json');
  const initial = '{\r\n  "hooks": {}\r\n}\r\n';
  writeFileSync(settingsPath, initial);
  const invoke = (args) =>
    execFileSync(process.execPath, [entry, ...args, '--json', ...scope], {
      cwd: temporaryDirectory,
      encoding: 'utf8',
      timeout: 15_000,
    });
  const concurrentInit = () =>
    new Promise((resolve, reject) => {
      execFile(
        process.execPath,
        [entry, 'init', '--json', ...scope],
        {
          cwd: temporaryDirectory,
          encoding: 'utf8',
          timeout: 15_000,
        },
        (error, stdout, stderr) => {
          if (error && error.code === 1 && /locked/.test(stderr))
            resolve('locked');
          else if (error) reject(error);
          else resolve(JSON.parse(stdout).result);
        },
      );
    });
  const installs = await Promise.all([concurrentInit(), concurrentInit()]);
  assert.equal(installs.filter((item) => item === 'installed').length, 1);
  assert(
    installs.every((item) =>
      ['installed', 'already-installed', 'locked'].includes(item),
    ),
  );
  assert.equal(JSON.parse(invoke(['init'])).result, 'already-installed');
  assert.equal(JSON.parse(invoke(['doctor'])).installation, 'installed');
  const configuredHooks = JSON.parse(readFileSync(settingsPath, 'utf8')).hooks;
  assert.equal(Object.keys(configuredHooks).length, 7);
  assert(Object.values(configuredHooks).every((groups) => groups.length === 1));
  const toolFields = { tool_use_id: 'tool-test', tool_name: 'Bash' };
  const deliveries = [
    'SessionStart',
    'PostToolUse',
    'PreToolUse',
    'PostToolUse',
  ].map((name) => {
    const command = configuredHooks[name][0].hooks[0];
    return new Promise((resolve, reject) => {
      const child = execFile(
        command.command,
        command.args,
        { cwd: temporaryDirectory, encoding: 'utf8', timeout: 15_000 },
        (error, stdout, stderr) =>
          error ? reject(error) : resolve({ stdout, stderr }),
      );
      child.stdin.on('error', reject);
      child.stdin.end(
        JSON.stringify({
          session_id: 'package-smoke',
          hook_event_name: name,
          ...toolFields,
        }),
      );
    });
  });
  for (const result of await Promise.all(deliveries)) {
    assert.deepEqual(result, { stdout: '', stderr: '' });
  }
  const report = JSON.parse(
    execFileSync(process.execPath, [entry, 'report', '--json', ...scope], {
      cwd: temporaryDirectory,
      encoding: 'utf8',
      timeout: 15_000,
    }),
  );
  assert.equal(report.sessions.length, 1);
  assert.equal(report.sessions[0].hooks.total, 3);
  assert.equal(report.sessions[0].tools.succeeded, 1);
  assert.deepEqual(report.sessions[0].tools.byCategory, [
    { category: 'Bash', observed: 1 },
  ]);
  const codexInput = [
    { type: 'thread.started', thread_id: 'package-codex' },
    { type: 'turn.started' },
    {
      type: 'turn.completed',
      usage: { input_tokens: 7, cached_input_tokens: 0, output_tokens: 2 },
    },
  ]
    .map((event) => JSON.stringify(event))
    .join('\n');
  const imported = JSON.parse(
    execFileSync(process.execPath, [entry, 'import-codex', ...scope], {
      cwd: temporaryDirectory,
      encoding: 'utf8',
      input: codexInput,
      timeout: 15_000,
    }),
  );
  const codexReport = JSON.parse(
    invoke(['report', '--session', imported.sessionId]),
  );
  assert.equal(codexReport.sessions[0].platform, 'codex');
  assert.equal(
    codexReport.sessions[0].usage.find((item) => item.kind === 'input_tokens')
      .value,
    7,
  );
  const fixture = join(repository, 'benchmarks', 'sample', 'manifest.json');
  const benchmark = (args) =>
    execFileSync(
      process.execPath,
      [entry, 'benchmark', ...args, '--json', ...scope],
      { cwd: temporaryDirectory, encoding: 'utf8', timeout: 15_000 },
    );
  const replay = benchmark(['run', fixture]);
  const evaluation = JSON.parse(replay);
  assert.equal(evaluation.mode, 'offline-replay');
  assert.equal(evaluation.summaries[0].completed, 1);
  assert(evaluation.comparisons[0].outputByteDelta < 0);
  assert.equal(benchmark(['show', evaluation.runId]), replay);
  const mcpRequests =
    [
      {
        jsonrpc: '2.0',
        id: 0,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25' },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'agentcore_summary',
          arguments: { projectRoot: temporaryDirectory },
        },
      },
    ]
      .map((request) => JSON.stringify(request))
      .join('\n') + '\n';
  const mcpOutput = execFileSync(process.execPath, [entry, 'mcp', ...scope], {
    cwd: temporaryDirectory,
    encoding: 'utf8',
    input: mcpRequests,
    timeout: 15000,
  })
    .trim()
    .split('\n')
    .map((reply) => JSON.parse(reply));
  assert.equal(mcpOutput[0].result.serverInfo.version, manifest.version);
  assert.equal(
    JSON.parse(mcpOutput[1].result.content[0].text).recentSessions[0].metrics
      .input_tokens,
    7,
  );
  const capture = {
    schemaVersion: 1,
    source: 'build-progress-v1',
    complete: true,
    exitCode: 0,
    stdout: '[progress] compile\n'.repeat(12),
    stderr: '',
  };
  writeFileSync(
    join(temporaryDirectory, 'build-capture.json'),
    JSON.stringify(capture),
  );
  const contextRequests =
    mcpRequests.split('\n').slice(0, 2).join('\n') +
    '\n' +
    ['default', 'original']
      .map((view, index) =>
        JSON.stringify({
          jsonrpc: '2.0',
          id: index + 1,
          method: 'tools/call',
          params: {
            name: 'agentcore_read_progress',
            arguments: { projectRoot: temporaryDirectory, view },
          },
        }),
      )
      .join('\n') +
    '\n';
  const contextOutput = execFileSync(
    process.execPath,
    [
      entry,
      'mcp',
      ...scope,
      '--context-result',
      'build-capture.json',
      '--context-mode',
      'progress',
    ],
    {
      cwd: temporaryDirectory,
      encoding: 'utf8',
      input: contextRequests,
      timeout: 15000,
    },
  );
  const [, transformed, originalContext] = contextOutput
    .trim()
    .split('\n')
    .map((reply) => JSON.parse(reply).result);
  assert.match(
    JSON.parse(transformed.content[0].text).stdout,
    /repeated 12 times/,
  );
  assert.deepEqual(JSON.parse(originalContext.content[0].text), capture);
  const dashboard = spawn(process.execPath, [entry, 'dashboard', ...scope], {
    cwd: temporaryDirectory,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 15000,
  });
  const stopped = new Promise((resolve) => dashboard.once('close', resolve));
  dashboard.stderr.resume();
  const lines = createInterface({ input: dashboard.stdout });
  try {
    const [message] = await once(lines, 'line', {
      signal: globalThis.AbortSignal.timeout(10000),
    });
    const url = /^Dashboard available at (http:\/\/127\.0\.0\.1:\d+)$/.exec(
      message,
    )?.[1];
    assert(url, 'Dashboard did not announce a loopback address');
    const response = await globalThis.fetch(url);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Histórico de replays/);
  } finally {
    lines.close();
    dashboard.kill();
    await stopped;
  }
  const progressFixture = join(repository, 'benchmarks', 'progress');
  const filtered = JSON.parse(
    benchmark([
      'run',
      join(progressFixture, 'manifest.json'),
      '--filter-progress',
      '--retain-originals',
    ]),
  );
  const retained = filtered.transformations.find(
    ({ decision }) => decision === 'filtered',
  );
  assert.equal(retained.reductionBytes, 119);
  const recovered = execFileSync(
    process.execPath,
    [entry, 'artifact', 'recover', retained.artifactId, ...scope],
    { cwd: temporaryDirectory, encoding: 'utf8', timeout: 15_000 },
  );
  const fixtureOutput = JSON.parse(
    readFileSync(join(progressFixture, 'trace.json'), 'utf8'),
  ).events[1].output;
  assert.equal(recovered, fixtureOutput);
  assert.equal(JSON.parse(invoke(['uninstall'])).result, 'removed');
  assert.equal(readFileSync(settingsPath, 'utf8'), initial);
  assert.equal(JSON.parse(invoke(['status'])).database, 'present');
  assert(JSON.parse(invoke(['purge', '--yes'])).rows > 0);
  process.stdout.write(
    'Tarball, reversible installation, concurrent hooks, Codex import, benchmarks, recovery and purge passed.\n',
  );
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
