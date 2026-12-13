import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { createProgressReader } from '../dist/context/mcp-progress.js';
import { isModelIdentifier } from '../dist/adapters/codex-diagnostics.js';
import { readLocalFile } from '../dist/installation/files.js';

const [task, requested, input, model, repetitions, seed, ...extra] =
  process.argv.slice(2);
if (
  !task ||
  !requested ||
  !input ||
  !isModelIdentifier(model ?? '') ||
  !/^[246]$/.test(repetitions ?? '') ||
  !/^[A-Za-z0-9-]{1,64}$/.test(seed ?? '') ||
  extra.length
) {
  throw new Error(
    'Expected TASK NEW_DIRECTORY APPROVED_CAPTURE MODEL EVEN_REPETITIONS SEED. Use 2, 4 or 6 repetitions.',
  );
}
const snapshot = readLocalFile(resolve(input), 256 * 1024);
if (!snapshot) throw new Error('The approved capture does not exist.');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const verifier = fileURLToPath(
  new URL('./check-native-pilot.mjs', import.meta.url),
);
const entry = fileURLToPath(new URL('../dist/cli/bin.js', import.meta.url));
const calibrate = (args) =>
  JSON.parse(
    execFileSync(process.execPath, [verifier, ...args], {
      encoding: 'utf8',
      maxBuffer: 131072,
      timeout: 10000,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  );
const calibration = calibrate([]);
if (!calibration.results.some(({ id }) => id === task))
  throw new Error('Select a task from the pinned native suite.');
const captureDigest = hash(snapshot.bytes);
const approved = realpathSync.native(resolve(input));
const check = createProgressReader(
  dirname(approved),
  approved,
  'progress',
  captureDigest,
)({ projectRoot: dirname(approved) });
if (check._meta?.['agentcore/context'].decision !== 'filtered')
  throw new Error('The capture does not qualify for progress filtering.');
const directory = resolve(requested);
mkdirSync(directory, { mode: 0o700 });
const root = realpathSync.native(directory);
const attempts = [];
const firstIdentity = Number.parseInt(hash(seed).slice(0, 2), 16) % 2 === 0;
let prompt;
let inputDigest;
for (let block = 1; block <= Number(repetitions); block++) {
  const modes =
    firstIdentity === (block % 2 === 1)
      ? ['identity', 'progress']
      : ['progress', 'identity'];
  for (const mode of modes) {
    const workspace = join(root, `${block}-${mode}`);
    mkdirSync(workspace, { mode: 0o700 });
    const prepared = calibrate(['--prepare', task, workspace]);
    inputDigest = prepared.inputDigest;
    prompt =
      'Use agentcore_read_progress with the absolute current workspace root before editing. Use view=original if needed. Then complete the task by editing solution.mjs.\n\n' +
      prepared.prompt;
    const capture = join(workspace, 'build-capture.json');
    writeFileSync(capture, snapshot.bytes, { flag: 'wx', mode: 0o600 });
    attempts.push({
      block,
      mode,
      workspace,
      server: {
        command: process.execPath,
        args: [
          entry,
          'mcp',
          '--project',
          workspace,
          '--context-result',
          'build-capture.json',
          '--context-sha256',
          captureDigest,
          '--context-mode',
          mode,
        ],
      },
    });
  }
}
writeFileSync(join(root, 'prompt.txt'), prompt, { flag: 'wx', mode: 0o600 });
writeFileSync(
  join(root, 'plan.json'),
  JSON.stringify(
    {
      schemaVersion: 1,
      state: 'awaiting-real-model-delivery',
      task,
      model,
      seed,
      inputDigest,
      captureDigest,
      promptDigest: hash(Buffer.from(prompt)),
      attempts,
    },
    null,
    2,
  ) + '\n',
  { flag: 'wx', mode: 0o600 },
);
process.stdout.write(
  'Prepared disposable workspaces and a counterbalanced plan. No models were called.\n',
);
