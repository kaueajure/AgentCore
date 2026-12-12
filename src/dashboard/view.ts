import { basename } from 'node:path';
import type { MetricReading } from '../core/contracts.js';
import type { Experiment } from '../evaluation/experiment.js';
import { benchmarkPairs, benchmarkReport } from '../evaluation/report.js';
import type { BenchmarkRun } from '../evaluation/run.js';
import type { SessionReport } from '../storage/session-report.js';

const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const currency = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 6,
});
const date = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'medium',
  timeStyle: 'short',
});
const formatDate = (value: string | null) =>
  value && Number.isFinite(Date.parse(value))
    ? date.format(new Date(value))
    : 'Sem data';
const format = (value: number) => number.format(value);

function escape(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function link(path: string, params: Record<string, string | number>) {
  return escape(
    path +
      '?' +
      new URLSearchParams(
        Object.entries(params).map(([key, value]) => [key, String(value)]),
      ),
  );
}

const label = (value: string) =>
  ({
    'offline-progress-filter': 'Replay de progresso',
    'tool-progress': 'Log de progresso',
    'tool-warnings': 'Avisos',
    'tool-failure': 'Comando com falha',
    'tool-json': 'Saída JSON',
    'tool-ansi': 'Saída ANSI',
    'tool-short': 'Saída curta',
    identity: 'Saída original',
    agentcore: 'AgentCore',
    codex: 'Codex',
    'claude-code': 'Claude Code',
  })[value] ?? value;

const reasons: Record<string, string> = {
  'adjacent-duplicates': 'Repetições adjacentes',
  'unsupported-format': 'Formato fora da lista de filtragem',
  'unverified-success': 'Sucesso do comando sem confirmação',
  'insufficient-reduction': 'Redução abaixo do mínimo',
  'recovery-unavailable': 'Retenção solicitada indisponível',
  disabled: 'Filtro desativado',
  'size-limit': 'Acima do limite de tamanho',
  'transform-error': 'Falha na transformação',
};

export function layout(
  active: 'economy' | 'sessions' | 'experiments',
  root: string,
  content: string,
) {
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${{ economy: 'Economia', sessions: 'Sessões', experiments: 'Experimentos' }[active]} · AgentCore</title>
  <link rel="stylesheet" href="/dashboard.css">
</head>
<body>
  <a class="skip" href="#principal">Ir ao conteúdo</a>
  <aside class="rail">
    <a class="brand" href="/" aria-label="AgentCore, economia"><span class="logo" aria-hidden="true"><i></i><i></i><i></i></span>AgentCore</a>
    <nav aria-label="Seções do painel">
      <a href="/" ${active === 'economy' ? 'aria-current="page"' : ''}><span aria-hidden="true">↘</span> Economia</a>
      <a href="/sessions" ${active === 'sessions' ? 'aria-current="page"' : ''}><span aria-hidden="true">≡</span> Sessões</a>
      <a href="/experiments" ${active === 'experiments' ? 'aria-current="page"' : ''}>Experimentos</a>
    </nav>
    <div class="rail-foot"><span></span> Painel local</div>
  </aside>
  <div class="shell">
    <header class="top"><span class="project"><span>Projeto</span><strong title="${escape(basename(root) || root)}">${escape(basename(root) || root)}</strong></span><span class="read-only">Somente leitura</span></header>
    <main id="principal" tabindex="-1">${content}</main>
  </div>
</body>
</html>`;
}

export function experimentsPage(
  rows: Experiment[],
  page: number,
  next: boolean,
) {
  const reading = (value: number | null | undefined, suffix = '') =>
    value == null ? 'Indisponível' : format(value) + suffix;
  const state = {
    running: 'Em execução',
    finished: 'Execução encerrada',
    interrupted: 'Interrompida',
    unavailable: 'Indisponível',
  };
  return `<div class="page-head"><h1>Experimentos</h1></div>
    <p>A comparação entre baseline e AgentCore está indisponível. A transformação contextual do Codex ainda precisa ser validada.</p>
    ${
      rows.length
        ? `<div class="session-list">${rows
            .map((run) => {
              const verified = run.verification
                ? run.verification.passed
                  ? 'Aprovada'
                  : 'Reprovada'
                : 'Sem veredito';
              const values = run.usage?.values;
              const regressions = run.verification?.checks.filter(
                (check) => check.kind === 'regression' && !check.passed,
              ).length;
              return `<details class="session panel"><summary><strong class="session-label">${escape(run.task)}</strong><span>${run.purpose === 'mcp-smoke' ? 'Teste de MCP' : run.arm === 'baseline' ? 'Baseline' : 'AgentCore'}</span><span>${verified}</span><time datetime="${escape(run.startedAt)}">${formatDate(run.startedAt)}</time></summary>
      <dl><dt>Tentativa</dt><dd><code>${escape(run.id)}</code></dd><dt>Estado</dt><dd>${state[run.state]}</dd><dt>Modelo solicitado</dt><dd>${escape(run.requestedModel)}</dd>
      <dt>Estratégia</dt><dd>${run.strategy === 'identity' ? 'Saída original' : 'Indisponível'}</dd><dt>Duração</dt><dd>${reading(run.elapsedMs, ' ms')}</dd>
      <dt>Tokens de entrada</dt><dd>${reading(values?.input_tokens)}</dd><dt>Tokens de saída</dt><dd>${reading(values?.output_tokens)}</dd><dt>Tokens de cache lidos</dt><dd>${reading(values?.cache_read_tokens)}</dd>
      <dt>Chamadas de comando</dt><dd>${reading(run.tools?.commands)}</dd><dt>Chamadas MCP</dt><dd>${reading(run.tools?.mcp)}</dd><dt>Erros observados</dt><dd>${reading(run.tools?.errors)}</dd><dt>Regressões</dt><dd>${reading(regressions)}</dd><dt>Custo faturado</dt><dd>Indisponível</dd></dl>
      ${run.errors.length ? `<p>Ocorrências: ${escape(run.errors.join(', '))}</p>` : ''}
      ${run.diagnostics?.reasons.map(({ message }) => `<p>${escape(message)}</p>`).join('') ?? ''}</details>`;
            })
            .join('')}</div>`
        : '<section class="panel empty"><p>Nenhuma tentativa registrada neste projeto.</p></section>'
    }
    ${pager('/experiments', page, next)}`;
}

function metric(title: string, value: string, detail: string, primary = false) {
  const content = `<h2>${title}</h2><strong>${value}</strong><p>${detail}</p>`;
  return primary
    ? `<a class="metric primary" href="#saidas">${content}</a>`
    : `<div class="metric">${content}</div>`;
}

function pager(path: string, page: number, next: boolean) {
  if (page === 1 && !next) return '';
  return `<nav class="pager" aria-label="Paginação">
    ${page > 1 ? `<a href="${link(path, { page: page - 1 })}">← Anterior</a>` : ''}
    <span>Página ${page}</span>
    ${next ? `<a href="${link(path, { page: page + 1 })}">Próxima →</a>` : ''}
  </nav>`;
}

interface EconomyView {
  run?: BenchmarkRun | undefined;
  history: { id: string; fixture: string; recorded: string }[];
  strategy: string | null;
  missingRun: boolean;
  page: number;
  next: boolean;
}

function comparison(run: BenchmarkRun, requested: string | null, page: number) {
  const report = benchmarkReport(run);
  const alternatives = benchmarkPairs(run);
  const selected =
    alternatives.find((item) => item.strategy === requested) ??
    alternatives.find(
      (item) => item.strategy === 'agentcore' && item.pairs.length > 0,
    ) ??
    alternatives.find((item) => item.pairs.length > 0) ??
    alternatives[0];
  const pairs = selected?.pairs ?? [];
  const before = pairs.reduce((sum, pair) => sum + pair.before.outputBytes, 0);
  const after = pairs.reduce((sum, pair) => sum + pair.after.outputBytes, 0);
  const saved = before - after;
  const percentage =
    before > 0 ? `${format((Math.abs(saved) / before) * 100)}%` : null;
  const transforms = run.transformations.filter(
    (item) => item.strategy === selected?.strategy,
  );
  const filteredTotal = transforms.filter(
    (item) => item.decision === 'filtered',
  ).length;
  const preservedTotal = transforms.length - filteredTotal;
  const summary = report.summaries.find(
    (item) => item.strategy === selected?.strategy,
  );
  const original = report.summaries.find(
    (item) =>
      item.strategy ===
      run.strategies.find((strategy) => strategy.mode === 'identity')?.id,
  );
  const baseCost = original?.cost;
  const newCost = summary?.cost;
  const comparable =
    baseCost?.status === 'available' &&
    newCost?.status === 'available' &&
    original?.available === pairs.length &&
    summary?.available === pairs.length &&
    baseCost.basis === newCost.basis &&
    baseCost.origin === newCost.origin &&
    baseCost.source === newCost.source;
  const costLabels = {
    'provider-estimated': 'Estimativa do provedor',
    'locally-estimated': 'Estimativa local',
    'billing-reported': 'Cobrança reportada',
  };
  const maximum = Math.max(before, after, 1);
  const passedBefore = pairs.filter(
    (pair) => pair.base.verdict === 'passed',
  ).length;
  const passedAfter = pairs.filter(
    (pair) => pair.trial.verdict === 'passed',
  ).length;
  const bothPassed = pairs.filter(
    (pair) => pair.base.verdict === 'passed' && pair.trial.verdict === 'passed',
  ).length;
  const strategyPicker =
    alternatives.length > 1
      ? `<nav class="choices" aria-label="Estratégias do replay">${alternatives
          .map(
            (item) =>
              `<a href="${link('/', { run: run.runId, strategy: item.strategy, page })}" ${item === selected ? 'aria-current="true"' : ''}>${escape(label(item.strategy))}</a>`,
          )
          .join('')}</nav>`
      : '';

  return `${strategyPicker}
  <div class="metrics">
    ${metric(
      'Economia de saída',
      pairs.length
        ? `${saved < 0 ? '+' : saved > 0 ? '−' : ''}${format(Math.abs(saved))} <small>B</small>`
        : 'Indisponível',
      pairs.length
        ? `${percentage && saved ? percentage + (saved < 0 ? ' a mais' : ' a menos') + ' · ' : ''}${format(pairs.length)} ${pairs.length === 1 ? 'comparação' : 'comparações'} no replay`
        : 'Nenhum resultado pareado.',
      true,
    )}
    ${metric('Tokens economizados', 'Indisponível', 'A comparação de tokens exige sessões equivalentes com e sem filtro.')}
    ${metric(
      'Economia por tarefa concluída',
      comparable
        ? escape(
            currency.format(
              (baseCost.usdMicrosPerVerifiedCompletion -
                newCost.usdMicrosPerVerifiedCompletion) /
                1_000_000,
            ),
          )
        : 'Indisponível',
      comparable
        ? `${costLabels[newCost.basis]}${newCost.origin === 'fixture' ? ' · Dados da fixture' : ''} · USD`
        : 'Requer custos comparáveis e tarefas aprovadas nas duas estratégias.',
    )}
  </div>
  <div class="comparison">
    <section class="panel chart" ${transforms.length ? '' : 'id="saidas"'} aria-labelledby="volumes">
      <div class="panel-head"><h2 id="volumes">Volume de saída</h2><span>Bytes no replay</span></div>
      ${
        pairs.length
          ? `
        <div class="bar"><label for="baseline">Saída original</label><strong>${format(before)} B</strong><meter id="baseline" min="0" max="${maximum}" value="${before}"></meter></div>
        <div class="bar filtered"><label for="result">${escape(label(selected!.strategy))}</label><strong>${format(after)} B</strong><meter id="result" min="0" max="${maximum}" value="${after}"></meter></div>
      `
          : '<p class="muted">A estratégia selecionada não tem resultados comparáveis nesta execução.</p>'
      }
    </section>
    <section class="panel verification">
      <div class="panel-head"><h2>Verificação</h2></div>
      ${
        pairs.length
          ? `<dl><div><dt>Saída original</dt><dd>${format(passedBefore)}/${format(pairs.length)}</dd></div><div><dt>${escape(label(selected!.strategy))}</dt><dd>${format(passedAfter)}/${format(pairs.length)}</dd></div></dl>
        <p>${format(bothPassed)} ${bothPassed === 1 ? 'repetição aprovada' : 'repetições aprovadas'} nas duas estratégias.</p>`
          : '<p class="muted">Nenhuma repetição pareada.</p>'
      }
    </section>
  </div>
  ${
    transforms.length
      ? `<section class="panel tools" id="saidas">
    <div class="panel-head"><h2>Saídas das ferramentas</h2><span>${format(filteredTotal)} ${filteredTotal === 1 ? 'filtrada' : 'filtradas'} · ${format(preservedTotal)} ${preservedTotal === 1 ? 'preservada' : 'preservadas'}</span></div>
    <div class="scroll" tabindex="0" aria-label="Tabela de saídas das ferramentas">
      <table><thead><tr><th scope="col">Ferramenta</th><th scope="col">Resultado</th><th scope="col" class="numeric">Original</th><th scope="col" class="numeric">Final</th><th scope="col" class="numeric">Redução</th></tr></thead>
      <tbody>${transforms
        .map(
          (item) => `<tr>
        <th scope="row">${escape(label(item.toolUseId))}<span class="sub">${escape(item.taskId)} · ${item.repetition}</span></th>
        <td><span class="tag ${item.decision === 'filtered' ? 'good' : ''}">${item.decision === 'filtered' ? 'Filtrada' : 'Preservada'}</span><span class="sub">${escape(reasons[item.reason] ?? item.reason)}${item.artifactId ? ' · Original retido na execução' : ''}</span></td>
        <td class="numeric">${format(item.originalBytes)} B</td><td class="numeric">${format(item.outputBytes)} B</td><td class="numeric">${format(item.reductionBytes)} B</td>
      </tr>`,
        )
        .join('')}</tbody></table>
    </div></section>`
      : ''
  }
  `;
}

export function economyPage({
  run,
  history,
  strategy,
  missingRun,
  page,
  next,
}: EconomyView) {
  return `<div class="page-head"><div><h1>Economia</h1><p>Compare a saída original com as estratégias testadas no projeto.</p></div><a class="button" href="${run ? link('/', { run: run.runId, ...(strategy ? { strategy } : {}), page }) : link('/', { page })}">Atualizar</a></div>
    ${
      run
        ? `<div class="run-context"><span class="tag">Replay offline</span><strong>${escape(label(run.fixtureId))}</strong><time>${escape(formatDate(run.recordedAt))}</time></div>
      ${comparison(run, strategy, page)}`
        : `<section class="panel empty"><h2>${missingRun ? 'Execução indisponível' : 'Nenhum replay neste projeto'}</h2><p>${missingRun ? 'Selecione uma execução do histórico ou volte à mais recente.' : 'Rode um benchmark com a CLI para comparar os resultados aqui.'}</p>${!missingRun && page === 1 ? '<code>agentcore benchmark run CAMINHO_DO_MANIFESTO --filter-progress</code>' : '<a href="/">Ver execução mais recente</a>'}</section>`
    }
    ${
      history.length || page > 1
        ? `<section class="panel history"><div class="panel-head"><h2>Histórico de replays</h2></div>
      <ul>${history.map((item) => `<li><a href="${link('/', { run: item.id, page })}" ${run?.runId === item.id ? 'aria-current="true"' : ''}><span><strong>${escape(label(item.fixture))}</strong><small>${escape(item.id)}</small></span><time>${escape(formatDate(item.recorded))}</time><span aria-hidden="true">→</span></a></li>`).join('')}</ul>${pager('/', page, next)}</section>`
        : ''
    }
  `;
}

function reading(value: MetricReading | undefined) {
  return value?.status === 'available' ? format(value.value) : 'Indisponível';
}

export function sessionsPage(
  sessions: SessionReport[],
  page: number,
  next: boolean,
) {
  return `<div class="page-head"><div><h1>Sessões</h1><p>Consumo reportado nas execuções coletadas ou importadas.</p></div><a class="button" href="${link('/sessions', { page })}">Atualizar</a></div>
    ${
      sessions.length
        ? `<div class="session-list">${sessions
            .map((session) => {
              const usage = (kind: MetricReading['kind']) =>
                session.usage.find((item) => item.kind === kind);
              const cost = usage('cost');
              return `<details class="panel session"><summary>
      <div class="session-label"><strong>${escape(label(session.platform))}</strong><span>${escape(session.sessionId)}</span></div>
      <div><small>Entrada</small><strong>${reading(usage('input_tokens'))}</strong></div>
      <div><small>Saída</small><strong>${reading(usage('output_tokens'))}</strong></div>
      <time>${escape(formatDate(session.lastObservedAt ?? session.usageImportedAt))}</time>
    </summary><dl>
      <div><dt>Entrada em cache</dt><dd>${reading(usage('cache_read_tokens'))}</dd></div>
      <div><dt>Tokens de raciocínio</dt><dd>${reading(usage('reasoning_output_tokens'))}</dd></div>
      <div><dt>Custo estimado</dt><dd>${cost?.status === 'available' ? escape(currency.format(cost.value / 1_000_000)) + ' USD' : 'Indisponível'}</dd></div>
      <div><dt>Custo faturado</dt><dd>${session.billedCost.status === 'available' ? escape(currency.format(session.billedCost.value / 1_000_000)) + ' USD' : 'Indisponível'}</dd></div>
    </dl><p class="muted">Fonte das métricas · ${escape(usage('input_tokens')?.source ?? 'Indisponível')}</p></details>`;
            })
            .join('')}</div>`
        : `<section class="panel empty"><h2>${page > 1 ? 'Nenhuma sessão nesta página' : 'Nenhuma sessão registrada'}</h2><p>Importe o JSONL de uma execução concluída para consultar o consumo do Codex.</p><code>agentcore import-codex</code></section>`
    }
    ${pager('/sessions', page, next)}`;
}
