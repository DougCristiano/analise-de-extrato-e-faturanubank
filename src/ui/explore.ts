// Tela "Explorar gastos": período livre + filtros combináveis sobre todos os documentos, com relatório, CSV e impressão.
import type { AppData } from '../core/types.ts';
import type { Bar } from '../core/analysis.ts';
import { parseRules } from '../core/categories.ts';
import { brl, dateBR, decimalBR, monthLabel, plural } from '../core/format.ts';
import { allSpendRows, cleanFilter, explore, parseFilter, PRESETS, presetRange, type ExploreFilter, type ExploreRow } from '../core/explore.ts';
import { houseOf } from '../core/house.ts';
import { hasPeriod, monthPeriods } from '../core/month.ts';
import { addMonths } from '../core/text.ts';
import { columns, hbars } from './charts.ts';
import { esc, toast } from './dom.ts';
import { saveTextFile } from './save.ts';

export interface ExploreHost {
  data(): AppData;
  categories(): string[];
  rerender(): void;
  persist(): void;
  setMonth(p: string): void;
  go(tab: string): void;
}

const svg = (d: string) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const EXPLORE_ICON = svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6M11 8v6"/>');

const ui: { f: ExploreFilter; preset: string; limit: number; group: 'categorias' | 'areas' | 'lojas' | 'pessoas' } = {
  f: {},
  preset: '3-meses',
  limit: 50,
  group: 'categorias',
};
let started = false;

const SOURCE_LABEL = { cartao: 'Cartão', conta: 'Conta', manual: 'Anotado' } as const;

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function applyPreset(p: string): void {
  ui.preset = p;
  const r = presetRange(p, todayIso());
  delete ui.f.from;
  delete ui.f.to;
  Object.assign(ui.f, r);
}

const reais = (cents?: number) => (cents === undefined ? '' : (cents / 100).toFixed(2).replace(/\.00$/, '').replace('.', ','));
function toCents(v: string): number | undefined {
  const s = v.trim().replace(/\s|R\$/g, '');
  if (!s) return undefined;
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : undefined;
}

function describe(f: ExploreFilter, data: AppData): string {
  const house = houseOf(data);
  const parts: string[] = [];
  if (f.from || f.to) parts.push(f.from && f.to ? `${dateBR(f.from)} a ${dateBR(f.to)}` : f.from ? `desde ${dateBR(f.from)}` : `até ${dateBR(f.to!)}`);
  else parts.push('todo o período');
  if (f.q) parts.push(`“${f.q}”`);
  if (f.area) parts.push(`área ${house.areas.find((a) => a.id === f.area)?.name ?? f.area}`);
  if (f.category) parts.push(f.category);
  if (f.person) parts.push(f.person === '-' ? 'sem pessoa' : (data.people ?? []).find((p) => p.id === f.person)?.name ?? '');
  if (f.item) parts.push(f.item === '-' ? 'sem item' : (house.items ?? []).find((i) => i.id === f.item)?.name ?? '');
  if (f.fixed) parts.push(f.fixed === 'fixo' ? 'só fixos' : 'só variáveis');
  if (f.inst) parts.push(f.inst === 'parcelado' ? 'só parcelados' : 'só à vista');
  if (f.source) parts.push(`só ${SOURCE_LABEL[f.source].toLowerCase()}`);
  if (f.key) parts.push(`loja ${f.key}`);
  if (f.min !== undefined) parts.push(`a partir de ${brl(f.min)}`);
  if (f.max !== undefined) parts.push(`até ${brl(f.max)}`);
  return parts.filter(Boolean).join(' · ');
}

function sel(action: string, value: string | undefined, opts: [string, string][], label: string): string {
  return `<label class="field"><span>${label}</span><select data-action="${action}" aria-label="${label}">${opts.map(([v, l]) => `<option value="${esc(v)}"${v === (value ?? '') ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
}

function rowHtml(r: ExploreRow, cats: string[], data: AppData, areaName: Map<string, string>): string {
  const t = r.tx;
  const badges: string[] = [`<span class="badge muted">${SOURCE_LABEL[r.source]}</span>`, `<span class="badge muted">${esc(areaName.get(r.area) ?? r.area)}</span>`];
  if (t.inst) badges.push(`<span class="badge info">parcela ${t.inst.n}/${t.inst.total}</span>`);
  if (r.fixed) badges.push('<span class="badge muted">fixo</span>');
  if (t.person && data.people?.length) badges.push(`<span class="badge person">${esc(data.people.find((p) => p.id === t.person)?.name ?? '')}</span>`);
  if (r.item) badges.push(`<span class="badge muted">${esc((houseOf(data).items ?? []).find((i) => i.id === r.item)?.name ?? '')}</span>`);
  for (const tag of t.note?.tags ?? []) badges.push(`<span class="badge muted">#${esc(tag)}</span>`);
  if (r.value !== t.amount) badges.push(`<span class="badge muted" title="Total ${brl(t.amount)}; aqui conta só a sua parte">dividido</span>`);
  const catSel = `<select data-action="exp-cat" data-key="${esc(t.key)}" data-name="${esc(t.subName ?? t.desc)}" title="Vale para todas as compras desta loja, em todos os meses"${t.note?.category ? ` data-id="${esc(t.id)}"` : ''} aria-label="Categoria de ${esc(t.desc)}">${[...new Set([...cats, t.category])]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'))
    .map((c) => `<option${c === t.category ? ' selected' : ''}>${esc(c)}</option>`)
    .join('')}</select>`;
  return `<tr><td class="date">${dateBR(t.date)}</td>
    <td><div class="desc" title="${esc(t.raw)}">${esc(t.desc)}</div><div class="tags">${badges.join('')}</div>${t.note?.note ? `<div class="muted small">${esc(t.note.note)}</div>` : ''}</td>
    <td><span class="print-only">${esc(t.category)}</span><span class="no-print">${catSel}</span></td>
    <td class="num">${brl(r.value)}</td></tr>`;
}

export function renderExplore(host: ExploreHost): string {
  const data = host.data();
  if (!started) {
    started = true;
    applyPreset(ui.preset);
  }
  const head = `<div class="page-head"><div><h1>Explorar gastos</h1><div class="meta">Escolha o período e combine filtros para ver qualquer recorte dos gastos, de todos os documentos importados.</div></div>
    <div class="row-actions no-print"><button class="btn" data-action="exp-csv">Exportar CSV</button><button class="btn" data-action="exp-print">Imprimir / PDF</button></div></div>`;
  if (!data.statements.length && !(data.manual ?? []).length)
    return `${head}<div class="stack"><section class="card"><p>Importe faturas e extratos para começar.</p><button class="btn primary" data-action="import">Escolher arquivos</button></section></div>`;

  const house = houseOf(data);
  const areaName = new Map(house.areas.map((a) => [a.id, a.name]));
  const rules = parseRules(data.rulesText).rules;
  const all = allSpendRows(data, rules);
  const res = explore(data, ui.f, all);
  const f = ui.f;
  const cats = [...new Set(all.map((r) => r.tx.category))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const items = house.items ?? [];

  const presets = `<div class="chips">${PRESETS.map(([k, l]) => `<button class="btn small${ui.preset === k ? ' primary' : ''}" data-action="exp-preset" data-value="${k}">${l}</button>`).join('')}</div>`;
  const form = `<section class="card no-print"><header><h2>Filtros</h2>${Object.keys(cleanFilter({ ...f, from: undefined, to: undefined })).length ? '<button class="btn small" data-action="exp-clear">Limpar filtros</button>' : ''}</header>
    ${presets}
    <div class="filters exp-filters">
      <label class="field"><span>De</span><input type="date" data-action="exp-from" value="${esc(f.from ?? '')}"></label>
      <label class="field"><span>Até</span><input type="date" data-action="exp-to" value="${esc(f.to ?? '')}"></label>
      <label class="field grow"><span>Buscar</span><input type="search" data-action="exp-q" placeholder="loja, descrição, nota, #etiqueta…" value="${esc(f.q ?? '')}"></label>
      ${sel('exp-area', f.area, [['', 'Todas'], ...house.areas.map((a): [string, string] => [a.id, a.name])], 'Área')}
      ${sel('exp-category', f.category, [['', 'Todas'], ...cats.map((c): [string, string] => [c, c])], 'Categoria')}
      ${data.people?.length ? sel('exp-person', f.person, [['', 'Todas'], ...data.people.map((p): [string, string] => [p.id, p.name]), ['-', 'Sem pessoa definida']], 'Pessoa') : ''}
      ${items.length ? sel('exp-item', f.item, [['', 'Todos'], ...items.map((i): [string, string] => [i.id, `${i.name} (${areaName.get(i.area) ?? i.area})`]), ['-', 'Sem item']], 'Item') : ''}
      ${sel('exp-fixed', f.fixed, [['', 'Fixo e variável'], ['fixo', 'Só fixos'], ['variavel', 'Só variáveis']], 'Tipo')}
      ${sel('exp-inst', f.inst, [['', 'Parcelado e à vista'], ['parcelado', 'Só parcelados'], ['avista', 'Só à vista']], 'Parcelas')}
      ${sel('exp-source', f.source, [['', 'Cartão e conta'], ['cartao', 'Só cartão'], ['conta', 'Só conta'], ['manual', 'Só anotados']], 'Origem')}
      <label class="field small-field"><span>Valor mín. (R$)</span><input type="text" inputmode="decimal" data-action="exp-min" value="${reais(f.min)}"></label>
      <label class="field small-field"><span>Valor máx. (R$)</span><input type="text" inputmode="decimal" data-action="exp-max" value="${reais(f.max)}"></label>
    </div>
    ${f.key ? `<p class="note">Só a loja <b>${esc(f.key)}</b>. <button class="btn small" data-action="exp-unkey">Ver todas as lojas</button></p>` : ''}
    ${savedHtml(data)}
  </section>`;

  // meses do período sem nenhum documento: avisar, para zero não parecer “não gastei”
  const noDocs: string[] = [];
  const known = monthPeriods(data);
  if (known.length) {
    const lo = (f.from ?? '').slice(0, 7) || known[known.length - 1];
    const hi = [(f.to ?? '').slice(0, 7) || known[0], new Date().toISOString().slice(0, 7)].sort()[0];
    for (let p = lo; p <= hi && noDocs.length < 24; p = addMonths(p, 1)) if (!hasPeriod(data, p)) noDocs.push(p);
  }
  const summary = `<p class="print-only"><b>Raio-X da Fatura — relatório de gastos</b><br>${esc(describe(f, data))}</p>${
    noDocs.length ? `<div class="callout warn"><span class="ico">●</span><span>Sem fatura nem extrato importado de ${noDocs.map(monthLabel).join(', ')}: o gasto ${noDocs.length === 1 ? 'desse mês' : 'desses meses'} não aparece aqui (não quer dizer que foi zero).</span></div>` : ''
  }`;
  const kpis = `<div class="grid kpis">
    <div class="card kpi"><div class="kpi-label">Total no período</div><div class="kpi-value num">${res.months.length || res.count ? brl(res.total) : '—'}</div><div class="kpi-sub">${res.months.length || res.count ? plural(res.count, 'lançamento') : 'sem documentos no período'}</div></div>
    <div class="card kpi"><div class="kpi-label">Média por mês</div><div class="kpi-value num">${res.perMonth !== undefined ? brl(res.perMonth) : '—'}</div><div class="kpi-sub">${!res.months.length ? 'sem documentos no período' : res.perMonth === undefined ? `<b class="lvl-text lvl-warn">sem média: falta a fatura do cartão de ${res.partial.map(monthLabel).join(', ')}; o total acima está incompleto</b>` : res.partial.length && res.months.length > res.partial.length ? `${plural(res.months.length - res.partial.length, 'mês completo', 'meses completos')}; fora da média: ${res.partial.map(monthLabel).join(', ')} (falta a fatura do cartão desse mês)` : res.partial.length ? `<b class="lvl-text lvl-warn">incompleto: falta a fatura do cartão de ${res.partial.map(monthLabel).join(', ')}</b>` : plural(res.months.length, 'mês com dados', 'meses com dados')}</div></div>
    <div class="card kpi"><div class="kpi-label">Ticket médio</div><div class="kpi-value num">${res.count ? brl(Math.round(res.total / res.count)) : '—'}</div><div class="kpi-sub">por lançamento</div></div>
    <div class="card kpi"><div class="kpi-label">Maior gasto</div><div class="kpi-value num">${res.biggest ? brl(res.biggest.value) : '—'}</div><div class="kpi-sub">${res.biggest ? `${esc(res.biggest.tx.subName ?? res.biggest.tx.desc.split(' - ').slice(0, 2).join(' - ').slice(0, 60))} · ${dateBR(res.biggest.tx.date)}` : ''}</div></div>
  </div>`;

  const groups: [typeof ui.group, string][] = [
    ['categorias', 'Categorias'],
    ['areas', 'Áreas'],
    ['lojas', 'Lojas'],
    ...(res.byPerson.length ? [['pessoas', 'Pessoas'] as [typeof ui.group, string]] : []),
  ];
  if (!groups.some(([g]) => g === ui.group)) ui.group = 'categorias';
  const names = new Map<string, string>();
  const toBars = (list: Bar[]) =>
    (list as (Bar & { key: string })[]).map((b) => {
      names.set(b.key, b.label);
      return { ...b, label: b.key };
    });
  const nameOf = (b: Bar) => names.get(b.label) ?? b.label;
  const breakdown =
    ui.group === 'categorias'
      ? hbars(res.byCategory, { action: 'exp-pick-cat', active: f.category, total: res.total, max: 15 })
      : ui.group === 'areas'
        ? hbars(toBars(res.byArea), { action: 'exp-pick-area', active: f.area, total: res.total, labelFn: nameOf, max: 15 })
        : ui.group === 'lojas'
          ? hbars(toBars(res.byMerchant), { action: 'exp-pick-key', active: f.key, total: res.total, labelFn: nameOf, max: 15 })
          : hbars(toBars(res.byPerson), { action: 'exp-pick-person', active: f.person, total: res.total, labelFn: nameOf, max: 15 });
  const by = `<section class="card"><header><h2>Onde foi o dinheiro</h2><div class="row-actions no-print">${groups.map(([g, l]) => `<button class="btn small${ui.group === g ? ' primary' : ''}" data-action="exp-group" data-value="${g}">${l}</button>`).join('')}</div></header>
    ${breakdown}
    <p class="note no-print">Clique numa barra para filtrar por ela.</p></section>`;
  const byMonth =
    res.byMonth.length > 1
      ? `<section class="card"><header><h2>Mês a mês</h2></header>${columns(res.byMonth, { labelFn: (b) => monthLabel(b.label), tipFn: (b) => `${monthLabel(b.label)}\n${brl(b.value)} · ${plural(b.count, 'lançamento')}`, mean: true })}</section>`
      : '';

  const shown = res.rows.slice(0, ui.limit);
  const catOpts = host.categories();
  const table = `<section class="card"><header><h2>Lançamentos</h2><span class="muted small">${plural(res.count, 'lançamento')} · ${brl(res.total)}</span></header>
    <div class="table-wrap"><table class="data tx"><thead><tr><th>Data</th><th>Descrição</th><th>Categoria <span class="muted small no-print">(vale para a loja toda)</span></th><th class="num">Valor</th></tr></thead>
    <tbody>${shown.length ? shown.map((r) => rowHtml(r, catOpts, data, areaName)).join('') : '<tr><td colspan="4" class="muted">Nenhum gasto com esses filtros.</td></tr>'}</tbody>
    <tfoot><tr><td colspan="3">${res.count > shown.length ? `mostrando ${shown.length} de ${res.count}` : plural(res.count, 'lançamento')}</td><td class="num">${brl(res.total)}</td></tr></tfoot></table></div>
    ${res.count > shown.length ? `<div class="row-actions no-print"><button class="btn" data-action="exp-more">Mostrar mais ${Math.min(100, res.count - shown.length)}</button><button class="btn" data-action="exp-all">Mostrar todos</button></div>` : ''}
    <p class="note no-print">Valores são a sua parte (gastos divididos com alguém contam só o que é seu). Pagamentos de fatura, investimentos e Pix entre vocês ficam de fora. Trocar a categoria vale para todas as compras da mesma loja.</p></section>`;

  return `${head}<div class="stack">${form}${summary}${kpis}${by}${byMonth}${table}</div>`;
}

function savedHtml(data: AppData): string {
  const saved = data.savedFilters ?? [];
  return `<div class="saved-filters"><span class="muted small">Filtros salvos:</span>
    ${saved.map((s) => `<span class="chip-group"><button class="btn small" data-action="exp-load" data-value="${esc(s.id)}" title="Abrir">${esc(s.name)}</button><button class="btn small icon" data-action="exp-del" data-value="${esc(s.id)}" aria-label="Apagar filtro ${esc(s.name)}" title="Apagar">×</button></span>`).join('')}
    <span class="chip-group"><input type="text" id="exp-save-name" maxlength="60" placeholder="Nome (ex.: Mercado do ano)" aria-label="Nome do filtro"><button class="btn small" data-action="exp-save">Salvar este filtro</button></span></div>`;
}

async function exportCsv(host: ExploreHost): Promise<void> {
  const data = host.data();
  const res = explore(data, ui.f);
  const house = houseOf(data);
  const areaName = new Map(house.areas.map((a) => [a.id, a.name]));
  const q = (v: string) => (/[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [['Data', 'Descrição', 'Categoria', 'Área', 'Item', 'Pessoa', 'Origem', 'Fixo', 'Parcela', 'Etiquetas', 'Nota', 'Valor total', 'Sua parte'].join(';')];
  for (const r of res.rows) {
    const t = r.tx;
    lines.push(
      [
        dateBR(t.date),
        q(t.desc),
        q(t.category),
        q(areaName.get(r.area) ?? r.area),
        q(r.item ? ((house.items ?? []).find((i) => i.id === r.item)?.name ?? '') : ''),
        q(t.person ? ((data.people ?? []).find((p) => p.id === t.person)?.name ?? '') : ''),
        SOURCE_LABEL[r.source],
        r.fixed ? 'sim' : '',
        t.inst ? `${t.inst.n}/${t.inst.total}` : '',
        q((t.note?.tags ?? []).join(', ')),
        q(t.note?.note ?? ''),
        decimalBR(t.amount),
        decimalBR(r.value),
      ].join(';'),
    );
  }
  const name = `raio-x-gastos-${ui.f.from ?? 'inicio'}-a-${ui.f.to ?? 'hoje'}.csv`;
  try {
    if (await saveTextFile(name, '﻿' + lines.join('\r\n') + '\r\n', 'text/csv;charset=utf-8', 'csv')) toast(`CSV exportado (${plural(res.rows.length, 'linha')}).`);
  } catch (e) {
    toast(`Não consegui salvar: ${(e as Error).message}`, 'error');
  }
}

function setField<K extends keyof ExploreFilter>(k: K, v: ExploreFilter[K] | '' | undefined): void {
  if (v === '' || v === undefined) delete ui.f[k];
  else ui.f[k] = v as ExploreFilter[K];
  ui.limit = 50;
}

export function exploreAction(action: string, el: HTMLElement, host: ExploreHost): boolean {
  if (!action.startsWith('exp-')) return false;
  const v = el.dataset.value ?? '';
  const data = host.data();
  switch (action) {
    case 'exp-preset':
      applyPreset(v);
      break;
    case 'exp-clear':
      ui.f = { ...(ui.f.from ? { from: ui.f.from } : {}), ...(ui.f.to ? { to: ui.f.to } : {}) };
      break;
    case 'exp-unkey':
      setField('key', undefined);
      break;
    case 'exp-group':
      ui.group = v as typeof ui.group;
      break;
    case 'exp-pick-cat':
      setField('category', ui.f.category === v ? undefined : v);
      break;
    case 'exp-pick-area':
      setField('area', ui.f.area === v ? undefined : v);
      break;
    case 'exp-pick-key':
      setField('key', ui.f.key === v ? undefined : v);
      break;
    case 'exp-pick-person':
      setField('person', ui.f.person === v ? undefined : v);
      break;
    case 'exp-more':
      ui.limit += 100;
      break;
    case 'exp-all':
      ui.limit = Infinity;
      break;
    case 'exp-csv':
      void exportCsv(host);
      return true;
    case 'exp-print': {
      const keep = ui.limit;
      ui.limit = Infinity;
      host.rerender();
      setTimeout(() => {
        window.print();
        ui.limit = keep;
      }, 50);
      return true;
    }
    case 'exp-save': {
      const name = (document.getElementById('exp-save-name') as HTMLInputElement | null)?.value.trim();
      if (!name) {
        toast('Digite um nome para o filtro no campo ao lado do botão.', 'error');
        (document.getElementById('exp-save-name') as HTMLInputElement | null)?.focus();
        return true;
      }
      // período de atalho ("Últimos 3 meses") é guardado como atalho e se atualiza; datas escolhidas à mão ficam fixas
      const fixedDates = ui.preset === '';
      const filter = cleanFilter(fixedDates ? ui.f : { ...ui.f, from: undefined, to: undefined });
      (data.savedFilters ??= []).push({
        id: `f${Date.now().toString(36)}`,
        name: name.slice(0, 60),
        filter: filter as Record<string, string | number>,
        ...(fixedDates ? {} : { preset: ui.preset }),
      });
      host.persist();
      toast(fixedDates ? `Filtro “${name}” salvo, com as datas escolhidas.` : `Filtro “${name}” salvo. O período (“${PRESETS.find(([k]) => k === ui.preset)?.[1]}”) se atualiza sozinho.`);
      break;
    }
    case 'exp-load': {
      const s = (data.savedFilters ?? []).find((x) => x.id === v);
      if (!s) return true;
      ui.f = parseFilter(s.filter);
      ui.limit = 50;
      if (s.preset) applyPreset(s.preset);
      else ui.preset = '';
      break;
    }
    case 'exp-del': {
      const s = (data.savedFilters ?? []).find((x) => x.id === v);
      if (!s || !confirm(`Apagar o filtro “${s.name}”?`)) return true;
      data.savedFilters = (data.savedFilters ?? []).filter((x) => x.id !== v);
      if (!data.savedFilters.length) delete data.savedFilters;
      host.persist();
      break;
    }
    default:
      return false;
  }
  // re-renderiza depois que o foco for para o próximo campo (clique ou Tab), e devolve o foco a ele
  setTimeout(() => {
    const next = document.activeElement as HTMLElement | null;
    const nextAction = next && next !== el ? next.dataset?.action : undefined;
    const nextKey = next?.dataset?.key;
    const y = window.scrollY;
    host.rerender();
    window.scrollTo(0, y);
    if (nextAction?.startsWith('exp-')) {
      const again = [...document.querySelectorAll<HTMLElement>(`[data-action="${nextAction}"]`)].find((i) => i.dataset.key === nextKey);
      again?.focus();
      if (again instanceof HTMLInputElement && again.type === 'text') again.select();
    }
  }, 0);
  return true;
}

export function exploreChange(action: string, el: HTMLInputElement | HTMLSelectElement, host: ExploreHost): boolean {
  if (!action.startsWith('exp-')) return false;
  const v = el.value;
  switch (action) {
    case 'exp-from':
    case 'exp-to':
      setField(action === 'exp-from' ? 'from' : 'to', /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
      ui.preset = '';
      break;
    case 'exp-q':
      setField('q', v.trim());
      break;
    case 'exp-area':
      setField('area', v);
      break;
    case 'exp-category':
      setField('category', v);
      break;
    case 'exp-person':
      setField('person', v);
      break;
    case 'exp-item':
      setField('item', v);
      break;
    case 'exp-fixed':
      setField('fixed', v as ExploreFilter['fixed']);
      break;
    case 'exp-inst':
      setField('inst', v as ExploreFilter['inst']);
      break;
    case 'exp-source':
      setField('source', v as ExploreFilter['source']);
      break;
    case 'exp-min':
    case 'exp-max':
      setField(action === 'exp-min' ? 'min' : 'max', toCents(v));
      break;
    case 'exp-cat': {
      const data = host.data();
      const txId = el.dataset.id;
      if (txId) {
        (data.notes ??= {})[txId] = { ...data.notes[txId], category: v };
        toast(`“${v}” salvo só para este lançamento.`);
      } else {
        data.overrides[el.dataset.key!] = v;
        toast(`“${v}” salvo para todas as compras de “${el.dataset.name || el.dataset.key}”, em todos os meses. Para desfazer: Configurações → Categorias que você escolheu.`);
      }
      host.persist();
      break;
    }
    default:
      return false;
  }
  // re-renderiza depois que o foco for para o próximo campo (clique ou Tab), e devolve o foco a ele
  setTimeout(() => {
    const next = document.activeElement as HTMLElement | null;
    const nextAction = next && next !== el ? next.dataset?.action : undefined;
    const nextKey = next?.dataset?.key;
    const y = window.scrollY;
    host.rerender();
    window.scrollTo(0, y);
    if (nextAction?.startsWith('exp-')) {
      const again = [...document.querySelectorAll<HTMLElement>(`[data-action="${nextAction}"]`)].find((i) => i.dataset.key === nextKey);
      again?.focus();
      if (again instanceof HTMLInputElement && again.type === 'text') again.select();
    }
  }, 0);
  return true;
}
