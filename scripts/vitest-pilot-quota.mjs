import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { clearTimeout, setTimeout } from 'node:timers';
import { workflowEnvironment } from './workflow-lines.mjs';

export async function readCodexQuota(binary, cwd) {
  const server = spawn(
    binary,
    [
      'app-server',
      '--stdio',
      '-c',
      'forced_login_method="chatgpt"',
      '-c',
      'analytics.enabled=false',
    ],
    {
      cwd,
      env: workflowEnvironment(),
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    },
  );
  const closed = once(server, 'close');
  closed.catch(() => {});
  server.stdin.on('error', () => {});
  const output = createInterface({ input: server.stdout })[
    Symbol.asyncIterator
  ]();
  const timer = setTimeout(() => server.kill('SIGKILL'), 20_000);
  const send = (message) => server.stdin.write(JSON.stringify(message) + '\n');
  async function query(id, method, params) {
    send({ id, method, params });
    for (let rows = 0; rows < 64; rows++) {
      const { value, done } = await output.next();
      assert.ok(
        !done && value.length < 256 * 1024,
        'Codex account response unavailable.',
      );
      const response = JSON.parse(value);
      if (response.id === id) {
        assert.ok(
          response.result && !response.error,
          'Codex account metadata unavailable.',
        );
        return response.result;
      }
    }
    throw new Error('Codex account response limit reached.');
  }
  try {
    await query(1, 'initialize', {
      clientInfo: { name: 'agentcore-quota', version: '0.3.2' },
    });
    send({ method: 'initialized' });
    const account = await query(2, 'account/read', { refreshToken: false });
    const { rateLimits } = await query(3, 'account/rateLimits/read');
    const windows = [rateLimits?.primary, rateLimits?.secondary]
      .filter(Boolean)
      .map((window) => ({
        usedPercent:
          typeof window.usedPercent === 'number' &&
          window.usedPercent >= 0 &&
          window.usedPercent <= 100
            ? window.usedPercent
            : null,
        minutes: window.windowDurationMins ?? null,
        resetsAt: window.resetsAt ?? null,
      }));
    const credits = rateLimits?.credits;
    const noCredits =
      credits?.hasCredits === false && credits?.unlimited === false;
    return {
      chatgpt: account.account?.type === 'chatgpt',
      windows,
      noCredits,
      eligible:
        account.account?.type === 'chatgpt' &&
        noCredits &&
        windows.length > 0 &&
        windows.every(
          ({ usedPercent }) => usedPercent !== null && usedPercent < 100,
        ),
    };
  } finally {
    server.stdin.end();
    server.kill();
    await closed;
    clearTimeout(timer);
  }
}
