import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { tasks } from '../benchmarks/native/tasks.mjs';
import {
  captureLimit,
  captureSchema,
  containsPath,
  sha256,
} from '../dist/context/capture.js';
import {
  protectNewPilotDirectory,
  sealNewPilotArtifacts,
} from '../dist/context/windows-acl.js';
import { readLocalFile } from '../dist/installation/files.js';

const [id, workspace, output, ...extra] = process.argv.slice(2);
const task = tasks.find((item) => item.id === id);
if (!task || !workspace || !output || extra.length)
  throw new Error(
    'Expected TASK UNCHANGED_TASK_WORKSPACE NEW_OUTPUT_DIRECTORY.',
  );
const project = realpathSync.native(workspace);
const candidate = join(project, 'solution.mjs');
const initial = readLocalFile(candidate, 65536);
if (!initial || sha256(initial.bytes) !== sha256(task.base))
  throw new Error(
    'The workflow capture requires the pinned initial task state.',
  );
const destination = resolve(output);
const directory = join(
  realpathSync.native(dirname(destination)),
  basename(destination),
);
if (containsPath(project, directory))
  throw new Error('Keep the workflow evidence outside the task workspace.');
mkdirSync(directory, { mode: 0o700 });
protectNewPilotDirectory(directory);
const file = join(directory, 'workflow.json');
const verifier = fileURLToPath(
  new URL('./check-native-pilot.mjs', import.meta.url),
);
const capture = fileURLToPath(
  new URL('./capture-context.mjs', import.meta.url),
);
const metadata = JSON.parse(
  execFileSync(
    process.execPath,
    [
      capture,
      project,
      file,
      'native-verifier-v1',
      '10000',
      '--',
      process.execPath,
      verifier,
      '--verify',
      id,
      candidate,
    ],
    { encoding: 'utf8', timeout: 15000, maxBuffer: 65536, windowsHide: true },
  ),
);
const artifact = readLocalFile(file, captureLimit);
const result = captureSchema.parse(JSON.parse(artifact.bytes.toString('utf8')));
const checked = JSON.parse(result.stdout);
if (
  checked.mode !== 'candidate-verification' ||
  checked.id !== id ||
  checked.sourceDigest !== sha256(initial.bytes) ||
  checked.passed !== false ||
  result.exitCode !== 1 ||
  !result.complete ||
  sha256(artifact.bytes) !== metadata.sha256 ||
  sha256(readLocalFile(candidate, 65536).bytes) !== checked.sourceDigest
)
  throw new Error(
    'The captured command did not verify the pinned failing task state.',
  );
const provenance = {
  modality: 'real-workflow',
  source: 'native-verifier-v1',
  task: id,
  captureDigest: metadata.sha256,
  initialDigest: checked.sourceDigest,
  verifierDigest: sha256(readLocalFile(verifier, 65536).bytes),
  taskSuiteDigest: sha256(
    readLocalFile(
      fileURLToPath(new URL('../benchmarks/native/tasks.mjs', import.meta.url)),
      65536,
    ).bytes,
  ),
  captureDecision: 'excluded-from-progress-v1',
  checks: checked.checks,
};
const provenanceFile = join(directory, 'provenance.json');
writeFileSync(provenanceFile, JSON.stringify(provenance, null, 2) + '\n', {
  flag: 'wx',
  mode: 0o600,
});
sealNewPilotArtifacts(directory, [file, provenanceFile]);
process.stdout.write(JSON.stringify(provenance) + '\n');
