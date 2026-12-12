import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import { projectFor } from '../storage/project.js';
import type { Project } from '../storage/project.js';
import { openStore } from '../storage/sqlite.js';
import { getBenchmark, listBenchmarks } from '../storage/benchmarks.js';
import { experiments } from '../storage/experiments.js';
import { readSessionReports } from '../storage/session-report.js';
import { economyPage, experimentsPage, layout, sessionsPage } from './view.js';
import { stylesheet } from './style.js';

const host = '127.0.0.1';
const pageSize = 12;
const runId = /^[a-f0-9-]{36}$/i;

function respond(
  response: ServerResponse,
  code: number,
  body: string,
  type = 'text/html',
) {
  response.writeHead(code, {
    'Content-Type': type + '; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

async function render(project: Project, request: URL) {
  const page = Math.min(
    10000,
    Math.max(1, Number(request.searchParams.get('page')) || 1),
  );
  const offset = (Math.floor(page) - 1) * pageSize;
  const active = request.pathname === '/sessions' ? 'sessions' : 'economy';
  const db = await openStore(project, 'read');
  try {
    if (active === 'sessions') {
      const rows = db
        ? readSessionReports(
            db,
            undefined,
            pageSize + 1,
            'claude-code.headless',
            offset,
          )
        : [];
      return layout(
        active,
        project.root,
        sessionsPage(
          rows.slice(0, pageSize),
          Math.floor(page),
          rows.length > pageSize,
        ),
      );
    }
    if (request.pathname === '/experiments') {
      const rows = db ? experiments(db, project, pageSize + 1, offset) : [];
      return layout(
        'experiments',
        project.root,
        experimentsPage(
          rows.slice(0, pageSize),
          Math.floor(page),
          rows.length > pageSize,
        ),
      );
    }
    const history = db ? listBenchmarks(db, pageSize + 1, offset) : [];
    const selected = request.searchParams.get('run');
    const id = selected ?? history[0]?.id;
    const run = db && id && runId.test(id) ? getBenchmark(db, id) : undefined;
    return layout(
      active,
      project.root,
      economyPage({
        run,
        history: history.slice(0, pageSize),
        strategy: request.searchParams.get('strategy'),
        missingRun: selected !== null && !run,
        page: Math.floor(page),
        next: history.length > pageSize,
      }),
    );
  } finally {
    db?.close();
  }
}

/** Listen only on IPv4 loopback and expose a read-only view of the selected project. */
export async function startDashboard(
  directory: string,
  dataDirectory?: string,
  port = 0,
) {
  const project = projectFor(directory, dataDirectory);
  const server = createServer(async (request, response) => {
    const address = server.address();
    if (
      !address ||
      typeof address === 'string' ||
      request.headers.host !== host + ':' + address.port ||
      (request.headers['sec-fetch-site'] === 'cross-site' &&
        request.headers['sec-fetch-mode'] !== 'navigate')
    ) {
      respond(response, 403, 'Acesso local necessário.', 'text/plain');
      return;
    }
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET');
      respond(response, 405, 'Método indisponível.', 'text/plain');
      return;
    }
    try {
      const url = new URL(request.url ?? '/', 'http://' + host);
      if (url.hostname !== host) {
        respond(response, 404, 'Página indisponível.', 'text/plain');
      } else if (url.pathname === '/dashboard.css') {
        respond(response, 200, stylesheet, 'text/css');
      } else if (
        url.pathname === '/' ||
        url.pathname === '/sessions' ||
        url.pathname === '/experiments'
      ) {
        respond(response, 200, await render(project, url));
      } else {
        respond(response, 404, 'Página indisponível.', 'text/plain');
      }
    } catch {
      respond(
        response,
        500,
        layout(
          'economy',
          project.root,
          '<div class="page-head"><h1>Dados indisponíveis</h1><p>Confira o diretório de dados do projeto e tente novamente.</p></div>',
        ),
      );
    }
  });
  server.requestTimeout = 10_000;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Dashboard address is unavailable');
  return { server, url: 'http://' + host + ':' + address.port };
}
