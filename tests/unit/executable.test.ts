import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import process from 'node:process';
import { expect, it, vi } from 'vitest';
import {
  codexInvocation,
  installedExecutable,
} from '../../src/installation/executable.js';

function temporary(run: (root: string) => void) {
  const parent = realpathSync(tmpdir());
  const root = mkdtempSync(join(parent, 'agentcore windows & %PATH% ! '));
  try {
    run(root);
  } finally {
    vi.unstubAllEnvs();
    expect(dirname(root)).toBe(parent);
    rmSync(root, { recursive: true, force: true });
  }
}

it.runIf(process.platform === 'win32')(
  'finds each Windows agent installation form in PATH order',
  () =>
    temporary((root) => {
      for (const name of ['claude', 'codex', 'cursor'] as const) {
        for (const suffix of ['exe', 'cmd', 'bat']) {
          const directory = join(root, `${name}-${suffix}`);
          mkdirSync(directory);
          const candidate = join(directory, `${name}.${suffix}`);
          writeFileSync(candidate, 'fixture');
          vi.stubEnv('PATH', ['relative', `"${directory}"`].join(delimiter));
          expect(installedExecutable(name)).toBe(candidate);
        }
        vi.stubEnv(
          'PATH',
          [join(root, `${name}-cmd`), join(root, `${name}-exe`)].join(
            delimiter,
          ),
        );
        expect(installedExecutable(name)).toBe(
          join(root, `${name}-cmd`, `${name}.cmd`),
        );
      }
      const terminal = join(root, 'cursor-agent.ps1');
      writeFileSync(terminal, '# official CLI launcher fixture');
      vi.stubEnv('PATH', root);
      expect(installedExecutable('cursor')).toBe(terminal);
    }),
);

it.runIf(process.platform === 'win32')(
  'executes real batch shims with a metacharacter path and keeps prompts on stdin',
  () =>
    temporary((root) => {
      vi.stubEnv('AGENTCORE_TEST_NODE', process.execPath);
      const runner = join(root, 'runner.cjs');
      writeFileSync(
        runner,
        `const fs = require('node:fs');
    console.log(JSON.stringify({ argv: process.argv.slice(2), input: fs.readFileSync(0, 'utf8') }));`,
      );
      for (const suffix of ['cmd', 'bat']) {
        const shim = join(root, `codex.${suffix}`);
        writeFileSync(
          shim,
          '@echo off\r\n"%AGENTCORE_TEST_NODE%" "%~dp0runner.cjs" %*\r\n',
        );
        const command = codexInvocation(shim, 'run');
        const prompt = 'Keep & | %PATH% ! " exactly';
        const output = execFileSync(command.file, command.args, {
          ...command.options,
          input: prompt,
          encoding: 'utf8',
          cwd: root,
        });
        expect(JSON.parse(output)).toEqual({
          argv: [
            'exec',
            '--json',
            '--ephemeral',
            '--sandbox',
            'workspace-write',
            '-',
          ],
          input: prompt,
        });
        const removal = codexInvocation(
          shim,
          'remove',
          'agentcore-0123456789abcdef',
        );
        expect(
          JSON.parse(
            execFileSync(removal.file, removal.args, {
              ...removal.options,
              input: '',
              encoding: 'utf8',
              cwd: root,
            }),
          ).argv,
        ).toEqual(['mcp', 'remove', 'agentcore-0123456789abcdef']);
        expect(() => codexInvocation(shim, 'remove', 'x& echo bad')).toThrow(
          /Invalid/,
        );
      }
    }),
);

it.skipIf(process.platform === 'win32')(
  'requires execute permissions for each agent on Unix',
  () =>
    temporary((root) => {
      vi.stubEnv('PATH', root);
      for (const name of ['claude', 'codex', 'cursor'] as const) {
        const path = join(root, name);
        writeFileSync(path, 'fixture', { mode: 0o600 });
        expect(installedExecutable(name)).toBeUndefined();
        chmodSync(path, 0o700);
        expect(installedExecutable(name)).toBe(path);
      }
    }),
);
