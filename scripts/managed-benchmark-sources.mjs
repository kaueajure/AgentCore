import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { realpathSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { captureLimit } from '../dist/context/capture.js';
import {
  compactEmittedFiles,
  restoreEmittedFiles,
  compactPackageInventory,
  restorePackageInventory,
  packagePath,
} from '../dist/context/benchmark-output.js';
import {
  compactVitestDots,
  restoreVitestDots,
} from '../dist/context/vitest-dot.js';
import { readLocalFile } from '../dist/installation/files.js';

function stagedFile(stage, suffix, limit) {
  const path = join(stage, suffix);
  assert.equal(realpathSync.native(path), path);
  const file = readLocalFile(path, limit);
  assert.ok(file);
  return file;
}

export const sources = {
  'vitest-dot-v5': {
    candidate: 'src/cli/lines.ts',
    baseline: (_original, repo) =>
      readFileSync(join(repo, 'benchmarks', 'managed', 'lines.baseline.txt')),
    independent: [
      '--input-type=module',
      '-e',
      String.raw`import { Readable } from 'node:stream';
        import { readFileSync } from 'node:fs';
        import { stripTypeScriptTypes } from 'node:module';
        const source = stripTypeScriptTypes(readFileSync('src/cli/lines.ts', 'utf8'));
        const { boundedLines } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
        const collect = async (parts, limit) => {
          const lines = [];
          for await (const line of boundedLines(Readable.from(parts), limit)) lines.push(line);
          return JSON.stringify(lines);
        };
        const boundary = await collect(['abc\r', '\nlong\r\nok\r'], 3);
        const control = await collect(['abcd\n', 'a\n', 'last'], 3);
        process.exitCode = control !== '[null,"a",null]' ? 2 :
          boundary === JSON.stringify(['abc',null,'ok\r']) ? 0 : 1;
        if (process.exitCode < 2) console.log(process.exitCode === 0 ? 'verified:pass' : 'verified:fail');`,
    ],
    accept(result, artifacts) {
      const tests = artifacts['test-status'];
      const regression = tests.filter(({ fullName }) =>
        fullName.includes('applies the byte limit to the payload'),
      );
      assert.equal(regression.length, 1);
      assert.ok(tests.filter(({ status }) => status === 'passed').length >= 15);
      if (result.exitCode === 0) {
        assert.ok(tests.every(({ status }) => status === 'passed'));
        return true;
      }
      assert.equal(regression[0].status, 'failed');
      assert.match(
        result.stdout + result.stderr,
        /applies the byte limit to the payload/,
      );
      return false;
    },
    description:
      'Run the pinned Vitest tests. A passedDotCount represents that many consecutive passing tests. Use original with this connection’s runId for exact output.',
    command: (stage) => [
      '-e',
      "delete process.env.NO_COLOR; process.env.FORCE_COLOR='1'; process.argv.splice(1,0,'vitest'); import(" +
        JSON.stringify(
          pathToFileURL(join(stage, 'node_modules', 'vitest', 'vitest.mjs'))
            .href,
        ) +
        ')',
      '--',
      'run',
      'tests/unit/lines.test.ts',
      'tests/unit/input.test.ts',
      'tests/unit/progress.test.ts',
      '--maxWorkers=1',
      '--reporter=dot',
      '--reporter=json',
      '--outputFile.json=vitest-report.json',
    ],
    inspect(stage, result) {
      const report = stagedFile(stage, 'vitest-report.json', captureLimit);
      const parsed = JSON.parse(report.bytes);
      assert.equal(parsed.success, result.exitCode === 0);
      assert.ok(parsed.numTotalTests >= 16);
      const tests = parsed.testResults.flatMap(
        (suite) => suite.assertionResults,
      );
      assert.equal(tests.length, parsed.numTotalTests);
      assert.ok(
        tests.every(
          ({ fullName, status }) =>
            typeof fullName === 'string' &&
            ['passed', 'failed', 'skipped', 'pending', 'todo'].includes(status),
        ),
      );
      // Retain the individual names and outcomes without reporter paths or failure stacks.
      return {
        'test-status': JSON.stringify(
          tests.map(({ fullName, status }) => ({ fullName, status })),
        ),
      };
    },
    view(result, _stage, mode) {
      const stdout =
        mode === 'compact' ? compactVitestDots(result) : result.stdout;
      if (typeof stdout !== 'string')
        assert.equal(restoreVitestDots(stdout), result.stdout);
      return {
        text: JSON.stringify({ ...result, stdout }),
        strategy: typeof stdout === 'string' ? 'identity' : result.source,
      };
    },
    verify(_raw, delivered) {
      const stdout = Array.isArray(delivered.stdout)
        ? restoreVitestDots(delivered.stdout)
        : delivered.stdout;
      return { ...delivered, stdout };
    },
  },
  'typescript-emits-v1': {
    candidate: 'tsconfig.build.json',
    description:
      'Run the pinned TypeScript build. Compact results list emitted paths in order under @emit/. The private original is recoverable by the operator.',
    privateOriginal: true,
    compactBaseline: true,
    baseline(bytes) {
      const config = JSON.parse(bytes);
      assert.equal(config.compilerOptions.declaration, true);
      config.compilerOptions.declaration = false;
      return JSON.stringify(config);
    },
    command: (stage) => [
      join(stage, 'node_modules', 'typescript', 'bin', 'tsc'),
      '-p',
      'tsconfig.build.json',
      '--outDir',
      'emitted',
      '--listEmittedFiles',
      '--pretty',
      'false',
    ],
    inspect(stage, result) {
      const prefix =
        'TSFILE: ' + join(stage, 'emitted').replaceAll('\\', '/') + '/';
      const output = compactEmittedFiles(result.stdout, prefix);
      assert.ok(output);
      for (const suffix of output.emittedFiles) {
        stagedFile(stage, join('emitted', suffix), 1024 * 1024);
      }
      const cli = output.emittedFiles.includes('cli/bin.js');
      const declaration =
        output.emittedFiles.includes('index.d.ts') &&
        /export \{ eventEnvelopeSchema, metricReadingSchema \}/.test(
          stagedFile(
            stage,
            join('emitted', 'index.d.ts'),
            64 * 1024,
          ).bytes.toString('utf8'),
        );
      return { 'emit-check': JSON.stringify({ prefix, cli, declaration }) };
    },
    view(result, stage, mode) {
      const personal = stage.replaceAll('\\', '/');
      const prefix = 'TSFILE: ' + personal + '/emitted/';
      const mask = (text) =>
        text
          .replaceAll(prefix, 'TSFILE: @emit/')
          .replaceAll(personal, '@workspace')
          .replaceAll(stage, '@workspace');
      const masked = {
        ...result,
        stdout: mask(result.stdout),
        stderr: mask(result.stderr),
      };
      const emitted =
        mode === 'compact' &&
        result.exitCode === 0 &&
        result.stderr === '' &&
        compactEmittedFiles(result.stdout, prefix);
      const originalView = JSON.stringify(masked);
      const text = emitted && JSON.stringify({ ...masked, stdout: emitted });
      if (text && Buffer.byteLength(text) < Buffer.byteLength(originalView)) {
        assert.equal(restoreEmittedFiles(emitted, prefix), result.stdout);
        return {
          text,
          strategy: result.source,
          identityViewBytes: Buffer.byteLength(originalView),
        };
      }
      return {
        text: originalView,
        strategy: 'identity',
        identityViewBytes: Buffer.byteLength(originalView),
      };
    },
    verify(raw, delivered, artifacts) {
      const { prefix } = artifacts['emit-check'];
      assert.ok(
        !JSON.stringify(delivered).includes(prefix.slice('TSFILE: '.length)),
      );
      assert.equal(delivered.stderr, raw.stderr);
      const stdout =
        typeof delivered.stdout === 'string'
          ? delivered.stdout.replaceAll('TSFILE: @emit/', prefix)
          : restoreEmittedFiles(delivered.stdout, prefix);
      return { ...delivered, stdout, stderr: raw.stderr };
    },
    accept(result, artifacts) {
      assert.equal(result.exitCode, 0);
      assert.equal(result.stderr, '');
      assert.equal(artifacts['emit-check'].cli, true);
      return artifacts['emit-check'].declaration;
    },
  },
  'npm-pack-inventory-v1': {
    candidate: 'package.json',
    timeout: 210_000,
    description:
      'Run npm pack and an offline installed-package smoke. Compact inventories declare a shared pathPrefix. Use original with this connection’s runId to recover exact JSON.',
    baseline(bytes) {
      const manifest = JSON.parse(bytes);
      assert.ok(manifest.files.includes('dist'));
      manifest.files = manifest.files.map((path) =>
        path === 'dist' ? 'dist/cli' : path,
      );
      return JSON.stringify(manifest);
    },
    command: (stage) => [join(stage, 'managed-npm-smoke.mjs')],
    inspect(stage, result) {
      const inventory = JSON.parse(result.stdout);
      assert.equal(inventory.length, 1);
      const [pack] = inventory;
      assert.ok(/^[\w.-]+\.tgz$/.test(pack.filename));
      assert.equal(pack.entryCount, pack.files.length);
      assert.ok(
        pack.files.every(
          ({ path, size, mode }) =>
            packagePath(path) &&
            Number.isSafeInteger(size) &&
            size >= 0 &&
            Number.isSafeInteger(mode),
        ),
      );
      const paths = pack.files.map(({ path }) => path);
      assert.equal(new Set(paths).size, paths.length);
      const tarball = stagedFile(
        stage,
        join('packs', pack.filename),
        8 * 1024 * 1024,
      );
      assert.equal(pack.size, tarball.bytes.length);
      assert.equal(
        pack.integrity,
        'sha512-' + createHash('sha512').update(tarball.bytes).digest('base64'),
      );
      const rawSmoke = stagedFile(stage, 'package-smoke.json', 1024);
      return {
        'package-check': JSON.stringify({
          integrity: pack.integrity,
          entries: paths.length,
          smoke: JSON.parse(rawSmoke.bytes),
        }),
        tarball: JSON.stringify(tarball.bytes.toString('base64')),
      };
    },
    view(result, _stage, mode) {
      if (mode === 'compact' && result.exitCode === 0 && result.stderr === '') {
        const [pack] = JSON.parse(result.stdout);
        const stdout = compactPackageInventory(
          result.stdout,
          pack.files.map(({ path }) => path),
        );
        if (stdout) {
          assert.equal(restorePackageInventory(stdout), result.stdout);
          return {
            text: JSON.stringify({ ...result, stdout }),
            strategy: result.source,
          };
        }
      }
      return { text: JSON.stringify(result), strategy: 'identity' };
    },
    verify(_raw, delivered) {
      const stdout =
        typeof delivered.stdout === 'string'
          ? delivered.stdout
          : restorePackageInventory(delivered.stdout);
      return { ...delivered, stdout };
    },
    accept(result, artifacts) {
      const [pack] = JSON.parse(result.stdout);
      const check = artifacts['package-check'];
      assert.equal(check.integrity, pack.integrity);
      const tarball = Buffer.from(artifacts.tarball, 'base64');
      assert.equal(tarball.length, pack.size);
      assert.equal(
        pack.integrity,
        'sha512-' + createHash('sha512').update(tarball).digest('base64'),
      );
      assert.equal(check.entries, pack.files.length);
      assert.equal(check.smoke.installed, true);
      const passed = check.smoke.cli && check.smoke.import;
      assert.equal(result.exitCode, passed ? 0 : 1);
      return passed;
    },
  },
};
