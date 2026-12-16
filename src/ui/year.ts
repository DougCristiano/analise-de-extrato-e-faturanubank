// Tela "Visão do ano": envie vários extratos e faturas e veja o ano mês a mês, por área ou categoria.
import type { AppData } from '../core/types.ts';
import { parseRules } from '../core/categories.ts';
import { brl, monthLabel, pct, plural } from '../core/format.ts';
import { MONTHS_PT } from '../core/text.ts';
import { yearsWithData, yearView, type YearCell, type YearRow } from '../core/year.ts';
import { esc } from './dom.ts';
import { areaColor, stackedColumns } from './charts.ts';
import { houseOf } from '../core/house.ts';

export interface YearHost {
  data(): AppData;
  month(): string | undefined;
  setMonth(p: string): void;
  rerender(): void;
  go(tab: string): void;
}

const svg = (d: string) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const YEAR_ICON = svg('<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4M7 13h2M11 13h2M15 13h2M7 17h2M11 17h2"/>');

const ui = { year: '', group: 'areas' as 'areas' | 'categorias', mode: 'rs' as 'rs' | 'pct' };

const short = (p: string) => MONTHS_PT[+p.slice(5, 7) - 1].charAt(0) + MONTHS_PT[+p.slice(5, 7) - 1].slice(1).toLowerCase();

function rate(r: number | undefined): string {
  return r === undefined ? '—' : `${(Math.round(r * 1000) / 10).toLocaleString('pt-BR')}%`;
}

function cellHtml(c: YearCell): string {
  if (c.value === undefined) return '<td class="right muted small" title="Sem documentos neste mês">·</td>';
  if (c.mark === 'antes') return '<td class="right muted small" title="Ainda não existia este gasto">—</td>';
  if (c.mark === 'parcial') return `<td class="num right muted" data-tip="${esc(`${monthLabel(c.period)}: ${brl(c.value)}\nmês sem fatura: fica fora da média e das setas`)}">${ui.mode === 'pct' ? rate(c.ofIncome) : brl(c.value)}*</td>`;
  const txt = ui.mode === 'pct' ? rate(c.ofIncome) : brl(c.value);
  const cls = c.mark === 'alto' ? ' lvl-text lvl-over' : c.mark === 'baixo' ? ' lvl-text lvl-ok' : '';
  const tip = `${monthLabel(c.period)}: ${brl(c.value)}${c.ofIncome !== undefined ? ` · ${rate(c.ofIncome)} da renda` : ''}${c.mark === 'alto' ? '\nbem acima da média' : c.mark === 'baixo' ? '\nbem abaixo da média' : ''}`;
  return `<td class="num right${cls}" data-tip="${esc(tip)}">${txt}${c.mark === 'alto' ? ' ▲' : c.mark === 'baixo' ? ' ▼' : ''}</td>`;
}

function rowHtml(r: YearRow, hasPrev: boolean): string {
  const trend = r.trend !== undefined && Math.abs(r.trend) >= 0.2 ? ` <span class="small ${r.trend > 0 ? 'lvl-text lvl-over' : 'muted'}">${r.trend > 0 ? '↗' : '↘'}</span>` : '';
  const since = r.since && r.cells.some((c) => c.mark === 'antes') ? `<div class="muted small">desde ${monthLabel(r.since)}</div>` : '';
  const prev = hasPrev ? `<td class="num right muted">${r.prevAvg === undefined ? (r.total ? 'novo' : '—') : brl(r.prevAvg)}</td>` : '';
  return `<tr><td><b>${esc(r.name)}</b>${trend}${since}</td>${r.cells.map(cellHtml).join('')}
    <td class="num right"><b>${brl(r.total)}</b></td><td class="num right">${r.months ? brl(r.avg) : '—'}</td><td class="num right">${rate(r.ofIncome)}</td>${prev}</tr>`;
}

function lineRow(label: string, vals: (number | undefined)[], income: (number | undefined)[], total: number, avg: number | undefined, ofIncome: number | undefined, hasPrev: boolean, bold = false, partial: boolean[] = [], pending: number[] = []): string {
  const cells = vals
    .map((v, i) => {
      if (v === undefined) return '<td class="right muted small">·</td>';
      const inc = income[i];
      if (label === 'Renda' && !v) return '<td class="right muted small" title="Sem renda neste mês (sem extrato e sem renda cadastrada)">—</td>';
      if (label === 'Renda' && pending[i]) return `<td class="num right muted" title="${pending[i] >= v ? 'Só o previsto: a renda cadastrada ainda não apareceu no extrato nem foi digitada' : `Inclui ${brl(pending[i])} só previsto (não achado no extrato nem digitado)`}">${brl(v)}†</td>`;
      const p = partial[i] && label !== 'Renda';
      return `<td class="num right${p ? ' muted' : ''}">${ui.mode === 'pct' && label !== 'Renda' ? (inc ? pct(v, inc, 1) : '—') : brl(v)}${p ? '*' : ''}</td>`;
    })
    .join('');
  const b = (s: string) => (bold ? `<b>${s}</b>` : s);
  return `<tr><td>${b(label)}</td>${cells}<td class="num right">${b(brl(total))}</td><td class="num right">${avg ? brl(Math.round(avg)) : '—'}</td><td class="num right">${label === 'Renda' ? '' : rate(ofIncome)}</td>${hasPrev ? '<td></td>' : ''}</tr>`;
}

export function renderYear(host: YearHost): string {
  const data = host.data();
  const years = yearsWithData(data);
  if (!years.includes(ui.year)) ui.year = host.month()?.slice(0, 4) ?? years[0] ?? String(new Date().getFullYear());
  if (!years.includes(ui.year) && years.length) ui.year = years[0];
  const yearSel = years.length
    ? `<div class="month-picker"><select data-action="year-select" aria-label="Ano">${years.map((y) => `<option value="${y}"${y === ui.year ? ' selected' : ''}>${y}</option>`).join('')}</select></div>`
    : '';
  const head = `<div class="page-head"><div><h1>Visão do ano</h1><div class="meta">Envie os extratos e faturas do ano todo de uma vez: cada mês lado a lado, para ver o padrão.</div></div>${yearSel}</div>`;
  const importCard = `<section class="card"><header><h2>Enviar vários arquivos</h2></header>
    <p>Selecione ou arraste de uma vez todos os extratos e faturas (PDF, OFX, CSV ou planilha) dos meses que quiser. Arquivo repetido não conta duas vezes: o mesmo mês em PDF e em CSV vira um documento só.</p>
    <button class="btn primary" data-action="import">Escolher arquivos</button></section>`;
  if (!years.length) return `${head}<div class="stack">${importCard}</div>`;

  const y = yearView(data, ui.year, parseRules(data.rulesText).rules, monthLabel);
  const hasPrev = !!y.prev;
  const t = y.totals;
  const partial = y.partial;

  const coverage = `<div class="table-wrap"><table class="data year-coverage"><thead><tr><th></th>${y.periods.map((p) => `<th class="center"><button class="btn small" data-action="year-month" data-value="${p}" ${y.coverage.find((c) => c.period === p)!.faturas + y.coverage.find((c) => c.period === p)!.extratos + y.coverage.find((c) => c.period === p)!.manual ? '' : 'disabled'} title="Abrir o painel de ${monthLabel(p)}">${short(p)}</button></th>`).join('')}</tr></thead><tbody>
    <tr><td>Fatura <span class="muted small" title="A fatura entra no mês das compras; ela vence no mês seguinte">(mês das compras)</span></td>${y.coverage.map((c) => `<td class="center">${c.faturas ? '✓' : '<span class="muted">—</span>'}</td>`).join('')}</tr>
    <tr><td>Extrato</td>${y.coverage.map((c) => `<td class="center">${c.extratos ? (c.extratos > 1 ? `✓×${c.extratos}` : '✓') : '<span class="muted">—</span>'}</td>`).join('')}</tr>
    <tr><td>Anotados</td>${y.coverage.map((c) => `<td class="center">${c.manual ? c.manual : '<span class="muted">—</span>'}</td>`).join('')}</tr>
    </tbody></table></div>`;

  const kpis = `<div class="grid kpis">
    <div class="card kpi"><div class="kpi-label">Renda em ${y.year}</div><div class="kpi-value num">${brl(t.income)}</div><div class="kpi-sub">${t.incomeMonths ? `${plural(t.incomeMonths, 'mês com renda', 'meses com renda')} · média ${brl(Math.round(t.income / t.incomeMonths))}` : 'nenhum mês com renda: cadastre em Renda'}${y.incomePending.some(Boolean) ? `<br><span class="lvl-text lvl-warn">inclui ${brl(y.incomePending.reduce((a, b) => a + b, 0))} só previsto (†): renda cadastrada que não apareceu no extrato</span>` : ''}</div></div>
    <div class="card kpi"><div class="kpi-label">Gasto em ${y.year}</div><div class="kpi-value num">${brl(t.spend)}</div><div class="kpi-sub">média ${t.avgSpend ? brl(Math.round(t.avgSpend)) : '—'}/mês${t.avgIncome ? ` · ${rate(t.avgSpend / t.avgIncome)} da renda média` : ''}${partial.some(Boolean) ? ' (sem os meses sem fatura)' : ''}</div>
      ${y.prev?.totals.months ? `<div class="kpi-sub">em ${y.prev.year}: média ${brl(Math.round(y.prev.totals.spend / y.prev.totals.months))}/mês</div>` : ''}</div>
    <div class="card kpi"><div class="kpi-label">Guardado em ${y.year}</div><div class="kpi-value num">${brl(t.saved)}</div><div class="kpi-sub">${t.income ? `${pct(t.savedWithIncome, t.income, 1)} da renda` : ''}</div></div>
    <div class="card kpi"><div class="kpi-label">Fixo × variável</div><div class="kpi-value num">${t.spend ? pct(t.fixed, t.spend) : '—'}</div><div class="kpi-sub">do gasto é fixo (${brl(t.fixed)})</div></div>
  </div>`;

  const rows = ui.group === 'areas' ? y.areas : y.categories;
  const toggles = `<div class="row-actions">
    <button class="btn small${ui.group === 'areas' ? ' primary' : ''}" data-action="year-group" data-value="areas">Áreas</button>
    <button class="btn small${ui.group === 'categorias' ? ' primary' : ''}" data-action="year-group" data-value="categorias">Categorias</button>
    <button class="btn small${ui.mode === 'rs' ? ' primary' : ''}" data-action="year-mode" data-value="rs">R$</button>
    <button class="btn small${ui.mode === 'pct' ? ' primary' : ''}" data-action="year-mode" data-value="pct">% da renda</button></div>`;
  const table = `<section class="card"><header><h2>${y.year} mês a mês</h2>${toggles}</header>
    <div class="table-wrap"><table class="data year-table"><thead><tr><th>${ui.group === 'areas' ? 'Área' : 'Categoria'}</th>${y.periods.map((p) => `<th class="right">${short(p)}</th>`).join('')}<th class="right">Total</th><th class="right">Média/mês</th><th class="right">% da renda</th>${hasPrev ? `<th class="right">Média ${y.prev!.year}</th>` : ''}</tr></thead>
    <tbody>${rows.filter((r) => ui.group === 'areas' || r.total).map((r) => rowHtml(r, hasPrev)).join('')}</tbody>
    <tfoot>
      ${lineRow('Gasto', y.spend, y.income, t.spend, t.avgSpend, t.avgIncome ? t.avgSpend / t.avgIncome : undefined, hasPrev, true, partial)}
      ${lineRow('Renda', y.income, y.income, t.income, t.avgIncome, undefined, hasPrev, false, [], y.incomePending)}
      ${lineRow('Guardado', y.saved, y.income, t.saved, t.avgSaved, t.avgIncome ? t.avgSaved / t.avgIncome : undefined, hasPrev, false, partial)}
    </tfoot></table></div>
    <p class="note">% da renda = média do gasto por mês ÷ média da renda por mês (dos meses com renda: extrato importado ou renda cadastrada)${t.incomeMonths < t.months ? `; só ${plural(t.incomeMonths, 'mês tem', 'meses têm')} renda, então é uma estimativa` : ''}. ${y.incomePending.some(Boolean) ? '† = renda ainda prevista (não apareceu no extrato nem foi digitada em Renda). ' : ''}* = mês sem fatura: aparece, mas fica fora da média e das setas. · = mês sem documentos (não conta na média). — = o gasto ainda não existia: a média de uma área que começou no meio do ano (ex.: Crianças) conta só a partir do primeiro mês dela, por isso a soma das médias das áreas pode passar da média do Gasto. ▲▼ = mês bem acima ou abaixo da média da linha; ↗↘ = tendência dos últimos 3 meses.</p></section>`;

  const insights = y.insights.length ? `<details class="card how-card"><summary><b>Padrões do ano</b> <span class="muted small">${plural(y.insights.length, 'observação', 'observações')}</span></summary><ul class="bullets">${y.insights.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></details>` : '';

  // gasto de cada mês, empilhado por área, nas cores fixas das áreas
  const areasDef = houseOf(data).areas;
  const withData = y.periods.map((_, i) => y.areas.some((r) => (r.cells[i]?.value ?? 0) > 0));
  const areaChart = withData.filter(Boolean).length
    ? `<section class="card"><header><h2>Gasto por área, mês a mês</h2><span class="sub">toque ou passe o mouse numa coluna</span></header>${stackedColumns(
        y.periods.map((p, i) => {
          const parts = y.areas.map((r) => ({ value: Math.max(0, r.cells[i]?.value ?? 0), name: r.name, cls: 's1' as const, color: areaColor(areasDef, r.id) }));
          const tot = parts.reduce((a, b) => a + b.value, 0);
          return { label: monthLabel(p), parts, tip: `${monthLabel(p)}${withData[i] ? '' : ' (sem documentos)'}\n${parts.filter((x) => x.value > 0).map((x) => `${x.name}: ${brl(x.value)}`).join('\n')}\nTotal: ${brl(tot)}` };
        }),
        { height: 200, ...(t.avgIncome ? { line: { value: Math.round(t.avgIncome), name: 'Renda média' } } : {}) },
      )}</section>`
    : '';

  return `${head}<div class="stack">
    ${kpis}
    ${areaChart}
    <section class="card"><header><h2>Documentos de ${y.year}</h2><button class="btn small primary" data-action="import">Enviar vários arquivos</button></header>${coverage}
      <p class="note">Clique no mês para abrir o painel dele. Faltou um mês? É só enviar o arquivo; o mesmo período em PDF, OFX ou CSV vira um documento só.</p></section>
    ${table}
    ${insights}
  </div>`;
}

export function yearAction(action: string, el: HTMLElement, host: YearHost): boolean {
  switch (action) {
    case 'year-group':
      ui.group = el.dataset.value === 'categorias' ? 'categorias' : 'areas';
      host.rerender();
      return true;
    case 'year-mode':
      ui.mode = el.dataset.value === 'pct' ? 'pct' : 'rs';
      host.rerender();
      return true;
    case 'year-month':
      host.setMonth(el.dataset.value!);
      host.go('plano');
      return true;
  }
  return false;
}

export function yearChange(action: string, el: HTMLInputElement | HTMLSelectElement, host: YearHost): boolean {
  if (action !== 'year-select') return false;
  ui.year = el.value;
  host.rerender();
  return true;
}
