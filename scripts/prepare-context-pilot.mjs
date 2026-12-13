import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { createProgressReader } from '../dist/context/mcp-progress.js';
import { semanticFacts } from '../dist/context/semantic.js';
import {
  captureLimit,
  captureSchema,
  containsPath,
  sha256 as hash,
} from '../dist/context/capture.js';
import { isModelIdentifier } from '../dist/adapters/codex-diagnostics.js';
import { readLocalFile } from '../dist/installation/files.js';
import {
  protectNewPilotDirectory,
  sealNewPilotArtifacts,
} from '../dist/context/windows-acl.js';

const cli = process.argv.slice(2);
const modeFlag = cli[0]?.startsWith('--') ? cli.shift() : '--semantic';
const [task, requested, input, digest, model, repetitions, seed, ...extra] =
  cli;
if (
  ![
    '--semantic',
    '--semantic-v2',
    '--semantic-v2-default',
    '--real-workflow',
  ].includes(modeFlag) ||
  !task ||
  !requested ||
  !input ||
  !/^[a-f0-9]{64}$/.test(digest ?? '') ||
  !isModelIdentifier(model ?? '') ||
  !/^[246]$/.test(repetitions ?? '') ||
  !/^[A-Za-z0-9-]{1,64}$/.test(seed ?? '') ||
  extra.length
) {
  throw new Error(
    'Expected --semantic, --semantic-v2, --semantic-v2-default or --real-workflow followed by TASK NEW_DIRECTORY REVIEWED_CAPTURE SHA256 MODEL EVEN_REPETITIONS SEED. Use 2, 4 or 6 pairs.',
  );
}
const snapshot = readLocalFile(resolve(input), captureLimit);
if (!snapshot) throw new Error('The approved capture does not exist.');
if (hash(snapshot.bytes) !== digest)
  throw new Error('The capture changed after approval.');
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
if (modeFlag === '--real-workflow') {
  const capture = captureSchema.parse(
    JSON.parse(snapshot.bytes.toString('utf8')),
  );
  const diagnostic =
    capture.source === 'native-verifier-v1'
      ? 'The native verifier reports acceptance and regression diagnostics that progress-v1 must preserve.'
      : 'This capture does not have an approved task-linked workflow strategy.';
  throw new Error('Real Workflow Pilot unavailable. ' + diagnostic);
}
const captureDigest = digest;
const defaultViewFirst = modeFlag === '--semantic-v2-default';
const semanticV2 = modeFlag === '--semantic-v2' || defaultViewFirst;
if (
  semanticV2 &&
  !semanticFacts(
    captureSchema.parse(JSON.parse(snapshot.bytes.toString('utf8'))).stdout,
  )
)
  throw new Error(
    'The fixture exceeds the semantic v2 stage grammar or bounds.',
  );
const approved = realpathSync.native(resolve(input));
const check = createProgressReader(
  dirname(approved),
  approved,
  'progress',
  captureDigest,
  undefined,
  undefined,
  semanticV2 ? 'progress-v2' : undefined,
)({ projectRoot: dirname(approved) });
if (check._meta?.['agentcore/context'].decision !== 'filtered')
  throw new Error('The capture does not qualify for progress filtering.');
const destination = resolve(requested);
const directory = join(
  realpathSync.native(dirname(destination)),
  basename(destination),
);
const repository = realpathSync.native(
  fileURLToPath(new URL('..', import.meta.url)),
);
if (containsPath(repository, directory))
  throw new Error('Create the pilot directory outside the AgentCore checkout.');
mkdirSync(directory, { mode: 0o700 });
const root = realpathSync.native(directory);
protectNewPilotDirectory(root);
const vaultRoot = join(root, 'vault');
mkdirSync(vaultRoot, { mode: 0o700 });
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
    const instructions =
      'Use agentcore_read_progress with the absolute current workspace root before editing. ' +
      (defaultViewFirst
        ? 'Use the default response for the requested summary if it contains enough information. Request view=original only if the default response is missing information required to answer. '
        : 'Use view=original if needed. ') +
      'Then complete the task by editing solution.mjs. ' +
      (semanticV2
        ? 'In your final response return only a JSON object. The integer keys prepare, compile, bundle and finalize give the occurrence totals for each phase (zero if absent). A plain line contributes one occurrence and a line with | total=N contributes N occurrences in total. The order key is an array of phase names in run order. List each consecutive run once, including any later revisit to a phase. The mostFrequent key is the phase with the highest count (the first in run order on ties). The integer total key is the sum of all occurrences.\n\n'
        : 'In your final response return only a JSON object with the keys prepare, compile, bundle and finalize, counting occurrences of each progress phase in the build output (zero for absent phases).\n\n') +
      prepared.prompt;
    if (
      inputDigest !== undefined &&
      (inputDigest !== prepared.inputDigest || prompt !== instructions)
    )
      throw new Error('Task state or instructions differ across workspaces.');
    inputDigest = prepared.inputDigest;
    prompt = instructions;
    const vault = join(vaultRoot, `${block}-${mode}`);
    mkdirSync(vault, { mode: 0o700 });
    writeFileSync(join(vault, 'project.sha256'), hash(workspace), {
      flag: 'wx',
      mode: 0o600,
    });
    const capture = join(vault, 'build-capture.json');
    writeFileSync(capture, snapshot.bytes, { flag: 'wx', mode: 0o600 });
    attempts.push({
      block,
      mode,
      workspace,
      vault,
      capture,
      server: {
        command: process.execPath,
        args: [
          entry,
          'mcp',
          '--project',
          workspace,
          '--context-result',
          'build-capture.json',
          '--context-vault',
          vault,
          '--context-pilot-root',
          root,
          '--context-sha256',
          captureDigest,
          '--context-mode',
          mode,
          ...(semanticV2 ? ['--context-format-v2'] : []),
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
      schemaVersion: 3,
      modality: 'mcp-semantic',
      ...(semanticV2 ? { semanticContract: 'progress-v2' } : {}),
      ...(defaultViewFirst ? { promptVariant: 'default-first-v1' } : {}),
      captureProvenance: 'operator-approved-semantic-fixture',
      efficiencyScope: 'unavailable',
      state: 'awaiting-real-model-delivery',
      task,
      model,
      seed,
      inputDigest,
      captureDigest,
      approvedSource: approved,
      promptDigest: hash(Buffer.from(prompt)),
      timeoutMs: 180000,
      verifier,
      attempts,
    },
    null,
    2,
  ) + '\n',
  { flag: 'wx', mode: 0o600 },
);
sealNewPilotArtifacts(
  root,
  [
    vaultRoot,
    join(root, 'plan.json'),
    join(root, 'prompt.txt'),
    ...attempts.flatMap(({ vault, capture, workspace }) => [
      vault,
      capture,
      join(vault, 'project.sha256'),
      workspace,
      join(workspace, 'solution.mjs'),
    ]),
  ],
  true,
);
process.stdout.write(
  'Prepared disposable workspaces and a counterbalanced plan. No models were called.\n',
);
