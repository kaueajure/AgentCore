import { mkdtempSync, realpathSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { get } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { runCli } from '../../src/cli/index.js';
import { startDashboard } from '../../src/dashboard/server.js';
import { layout } from '../../src/dashboard/view.js';

it('serves the project replay and imported sessions over a read-only loopback connection', async () => {
  const parent = realpathSync(tmpdir());
  const project = realpathSync(
    mkdtempSync(join(parent, 'agentcore dashboard ')),
  );
  const data = join(project, 'data');
  let dashboard: Awaited<ReturnType<typeof startDashboard>> | undefined;
  async function invoke(args: string[], input = '') {
    let stdout = '';
    let stderr = '';
    const code = await runCli(
      [...args, '--project', project, '--data-dir', data],
      '0.2.0',
      {
        writeOut: (message) => {
          stdout += message;
        },
        writeErr: (message) => {
          stderr += message;
        },
      },
      () => Readable.from([Buffer.from(input)]),
    );
    expect(code).toBe(0);
    expect(stderr).toBe('');
    return stdout;
  }

  try {
    dashboard = await startDashboard(project, data);
    expect(new URL(dashboard.url).hostname).toBe('127.0.0.1');
    expect(await (await fetch(dashboard.url)).text()).toContain(
      'Nenhum replay neste projeto',
    );
    expect(await (await fetch(dashboard.url + '/sessions')).text()).toContain(
      'Nenhuma sessão registrada',
    );
    expect(readdirSync(project)).toEqual([]);

    const manifest = fileURLToPath(
      new URL('../../benchmarks/progress/manifest.json', import.meta.url),
    );
    const report = JSON.parse(
      await invoke([
        'benchmark',
        'run',
        manifest,
        '--filter-progress',
        '--json',
      ]),
    );
    const response = await fetch(dashboard.url);
    const economy = await response.text();
    expect(response.headers.get('content-security-policy')).toContain(
      "frame-ancestors 'none'",
    );
    for (const expected of [
      '529 B',
      '410 B',
      '119 B',
      '22,5%',
      'Tokens economizados',
      'Indisponível',
      'Repetições adjacentes',
      'Formato fora da lista',
    ]) {
      expect(economy).toContain(expected);
    }
    expect(economy).toContain(report.runId);
    expect(
      await (await fetch(dashboard.url + '/?run=missing')).text(),
    ).toContain('Execução indisponível');

    const stream = [
      { type: 'thread.started', thread_id: 'dashboard-thread' },
      { type: 'turn.started' },
      {
        type: 'turn.completed',
        usage: { input_tokens: 42, output_tokens: 11, cached_input_tokens: 22 },
      },
    ];
    await invoke(
      ['import-codex'],
      stream.map((event) => JSON.stringify(event)).join('\n'),
    );
    const sessions = await (await fetch(dashboard.url + '/sessions')).text();
    expect(sessions).toContain('codex-dashboard-thread');
    expect(sessions).toContain('>42<');
    expect(sessions).toContain('>11<');
    expect(sessions).toContain('>22<');
    expect(sessions).toContain('Custo faturado');

    expect(
      (await fetch(dashboard.url + '/sessions', { method: 'POST' })).status,
    ).toBe(405);
    expect((await fetch(dashboard.url + '/artifacts')).status).toBe(404);
    const statusFromAnotherSite = (mode: string) =>
      new Promise<number | undefined>((resolve, reject) => {
        get(
          dashboard!.url,
          {
            headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': mode },
          },
          (response) => {
            response.resume();
            resolve(response.statusCode);
          },
        ).on('error', reject);
      });
    expect(await statusFromAnotherSite('navigate')).toBe(200);
    expect(await statusFromAnotherSite('cors')).toBe(403);
    expect(
      (await fetch(dashboard.url + '/dashboard.css')).headers.get(
        'content-type',
      ),
    ).toContain('text/css');
  } finally {
    if (dashboard)
      await new Promise<void>((resolve) =>
        dashboard!.server.close(() => resolve()),
      );
    expect(dirname(project)).toBe(parent);
    rmSync(project, { recursive: true, force: true });
  }
});

it('escapes project names in the dashboard shell', () => {
  const page = layout('economy', '/projects/<script>&"', '');
  expect(page).toContain('&lt;script&gt;&amp;&quot;');
  expect(page).not.toContain('<script>');
});
