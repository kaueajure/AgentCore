import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

const stage = process.cwd();
const npmCli = join(stage, 'npm-tool', 'bin', 'npm-cli.js');
const cache = join(stage, 'temp', 'npm-cache');
const home = join(stage, 'temp');
const userconfig = join(home, 'user.npmrc');
const globalconfig = join(home, 'global.npmrc');
writeFileSync(userconfig, '');
writeFileSync(globalconfig, '');
const offline = [
  '--offline',
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
  '--cache',
  cache,
  '--userconfig',
  userconfig,
  '--globalconfig',
  globalconfig,
];
const env = { ...process.env, HOME: home, USERPROFILE: home };
const node = (args, cwd) =>
  spawnSync(process.execPath, args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 75_000,
    maxBuffer: 256 * 1024,
    windowsHide: true,
  });
const npm = (args, cwd) => node([npmCli, ...args, ...offline], cwd);
const tarballs = join(stage, 'packs');
const packageRoot = join(stage, 'package-source');
mkdirSync(tarballs);
mkdirSync(packageRoot);
for (const file of [
  'package.json',
  'dist',
  'scripts',
  'benchmarks',
  'README.md',
  'LICENSE',
  'CHANGELOG.md',
  'SECURITY.md',
])
  renameSync(join(stage, file), join(packageRoot, file));
const packed = npm(
  ['pack', '--json', '--pack-destination', tarballs],
  packageRoot,
);
process.stdout.write(packed.stdout || '');
process.stderr.write(
  packed.stderr ||
    (packed.error
      ? `npm pack could not run: ${packed.error.code ?? 'process-error'}\n`
      : ''),
);
if (packed.status !== 0) {
  process.exitCode = packed.status ?? 2;
} else {
  const [pack] = JSON.parse(packed.stdout);
  const manifest = JSON.parse(
    readFileSync(join(packageRoot, 'package.json'), 'utf8'),
  );
  const client = join(stage, 'consumer');
  mkdirSync(client);
  const dependencyNames = ['commander', 'smol-toml', 'zod'];
  const packages = Object.fromEntries(
    dependencyNames.map((name) => {
      const version = manifest.dependencies[name];
      if (!/^\d+\.\d+\.\d+$/.test(version))
        throw new Error('Expected a pinned dependency version.');
      const file = `dependency-packs/${name}-${version}.tgz`;
      const integrity =
        'sha512-' +
        createHash('sha512')
          .update(readFileSync(join(stage, file)))
          .digest('base64');
      return [
        `node_modules/${name}`,
        { version, resolved: 'file:../' + file, integrity },
      ];
    }),
  );
  const dependencies = {
    'agentcore-toolkit': 'file:../packs/' + pack.filename,
  };
  packages['node_modules/agentcore-toolkit'] = {
    version: pack.version,
    resolved: dependencies['agentcore-toolkit'],
    integrity: pack.integrity,
    dependencies: manifest.dependencies,
    bin: manifest.bin,
  };
  writeFileSync(
    join(client, 'package.json'),
    JSON.stringify({ private: true, type: 'module', dependencies }),
  );
  writeFileSync(
    join(client, 'package-lock.json'),
    JSON.stringify({
      lockfileVersion: 3,
      packages: { '': { dependencies }, ...packages },
    }),
  );
  const installed = npm(['ci', '--omit=dev', '--no-bin-links'], client);
  const version =
    installed.status === 0 &&
    node(
      [
        join(
          client,
          'node_modules',
          'agentcore-toolkit',
          'dist',
          'cli',
          'bin.js',
        ),
        '--version',
      ],
      client,
    );
  const consumer =
    installed.status === 0 &&
    node(
      [
        '--input-type=module',
        '-e',
        "import { eventEnvelopeSchema } from 'agentcore-toolkit'; if (eventEnvelopeSchema.safeParse({}).success) process.exitCode = 1;",
      ],
      client,
    );
  const smoke = {
    installed: installed.status === 0,
    cli: version?.status === 0 && version.stdout.trim() === pack.version,
    import: consumer?.status === 0,
  };
  writeFileSync(join(stage, 'package-smoke.json'), JSON.stringify(smoke));
  for (const command of [installed, version, consumer])
    if (command?.stderr) process.stderr.write(command.stderr);
  if (!smoke.installed || !smoke.cli || !smoke.import) {
    process.stderr.write(
      installed.error
        ? `Offline install could not complete: ${installed.error.code ?? 'process-error'}\n`
        : 'Installed package smoke failed.\n',
    );
    process.exitCode = 1;
  }
}
