import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { lstatSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { TextDecoder } from 'node:util';
import {
  captureLimit,
  captureSchema,
  captureSource,
  sha256,
} from '../dist/context/capture.js';
import { separatedDirectory } from '../dist/context/vault.js';

async function capture() {
  const [project, output, source, timeout, separator, executable, ...args] =
    process.argv.slice(2);
  const timeoutMs = Number(timeout);
  if (
    !project ||
    !output ||
    !captureSource.safeParse(source).success ||
    !/^\d+$/.test(timeout ?? '') ||
    timeoutMs < 1 ||
    timeoutMs > 300_000 ||
    separator !== '--' ||
    !executable ||
    !isAbsolute(executable) ||
    (process.platform === 'win32' && !/\.exe$/i.test(executable))
  )
    throw new Error(
      'Expected PROJECT NEW_CAPTURE SOURCE TIMEOUT_MS -- ABSOLUTE_EXECUTABLE [ARGS].',
    );
  const root = realpathSync.native(project);
  if (!statSync(root).isDirectory())
    throw new Error('Expected a project directory.');
  if (!/^[a-z0-9][a-z0-9-]{0,63}\.json$/i.test(basename(output)))
    throw new Error('Expected a plain JSON capture filename.');
  const directory = separatedDirectory(root, dirname(resolve(output)));
  const destination = join(directory, basename(output));
  if (lstatSync(destination, { throwIfNoEntry: false }))
    throw new Error('The capture destination already exists.');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(PATH|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR|LANG|LC_ALL)$/i.test(
        key,
      ),
    ),
  );
  const started = performance.now();
  const child = spawn(executable, args, {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
    windowsHide: true,
  });
  const stdout = [];
  const stderr = [];
  let bytes = 0;
  let failure;
  let forced;
  function stop(reason) {
    forced ??= reason;
    child.kill('SIGKILL');
    child.stdout.destroy();
    child.stderr.destroy();
  }
  const timer = setTimeout(() => stop('timeout'), timeoutMs);
  function collect(stream, chunks) {
    stream.on('data', (chunk) => {
      if (forced) return;
      bytes += chunk.length;
      if (bytes > captureLimit) {
        failure = 'Command output exceeded the capture limit.';
        stop('stream-error');
      } else {
        chunks.push(chunk);
      }
    });
    stream.on('error', () => stop('stream-error'));
  }
  collect(child.stdout, stdout);
  collect(child.stderr, stderr);
  child.on('error', () => {
    failure = 'The capture command could not be started or controlled.';
  });
  const [exitCode, signal] = await new Promise((done) =>
    child.once('close', (code, reason) => done([code, reason])),
  );
  clearTimeout(timer);
  if (failure) throw new Error(failure);
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let payload;
  try {
    payload = captureSchema.parse({
      schemaVersion: 1,
      source,
      complete: !forced && !signal && exitCode !== null,
      exitCode,
      stdout: decoder.decode(Buffer.concat(stdout)),
      stderr: decoder.decode(Buffer.concat(stderr)),
      durationMs: performance.now() - started,
      termination: forced ?? (signal ? 'signal' : 'exit'),
    });
  } catch {
    throw new Error('The command did not produce a valid UTF-8 capture.');
  }
  const artifact = Buffer.from(JSON.stringify(payload) + '\n');
  if (artifact.length > captureLimit)
    throw new Error('The serialized capture exceeded the size limit.');
  try {
    writeFileSync(destination, artifact, { flag: 'wx', mode: 0o600 });
  } catch {
    throw new Error(
      'Could not create the capture. Use a new file in the private output directory.',
    );
  }
  process.stdout.write(
    JSON.stringify({
      sha256: sha256(artifact),
      complete: payload.complete,
      exitCode,
      durationMs: payload.durationMs,
      termination: payload.termination,
      stdoutBytes: Buffer.byteLength(payload.stdout),
      stderrBytes: Buffer.byteLength(payload.stderr),
      approval: 'review-required',
    }) + '\n',
  );
}

try {
  await capture();
} catch (error) {
  const safeMessage = error?.code
    ? 'Could not open the configured capture paths.'
    : error?.message;
  process.stderr.write((safeMessage ?? 'Command capture failed.') + '\n');
  process.exitCode = 1;
}
