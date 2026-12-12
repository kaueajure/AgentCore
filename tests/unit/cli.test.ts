import { describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/index.js';

async function invoke(args: string[]) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(args, '0.1.0', {
    writeOut: (message) => {
      stdout += message;
    },
    writeErr: (message) => {
      stderr += message;
    },
  });

  return { code, stdout, stderr };
}

describe('CLI', () => {
  it.each([{ args: [] }, { args: ['--help'] }])(
    'shows help for $args',
    async ({ args }) => {
      const result = await invoke(args);

      expect(result.code).toBe(0);
      expect(result.stdout).toContain('Usage: agentcore');
      expect(result.stderr).toBe('');
    },
  );

  it('prints the package version', async () => {
    expect(await invoke(['--version'])).toEqual({
      code: 0,
      stdout: '0.1.0\n',
      stderr: '',
    });
  });

  it.each(['--invalid', 'unknown-command'])(
    'rejects an invalid invocation %s',
    async (argument) => {
      const result = await invoke([argument]);

      expect(result.code).toBe(2);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('error:');
    },
  );

  it('rejects invalid report filters before opening the local store', async () => {
    expect((await invoke(['report', '--session', '../invalid'])).code).toBe(2);
    expect((await invoke(['report', '--limit', '501'])).code).toBe(2);
  });
});
