// Telas da gestão da casa: Painel (renda × áreas), Renda (de quem entra quanto) e Áreas (categorias de cada área).
import type { AppData, Household } from '../core/types.ts';
import { parseRules } from '../core/categories.ts';
import { brl, dateShort, monthLabel, pct, plural } from '../core/format.ts';
import { areaOf, ensureHouse, houseOf, houseView, OTHER_AREA, OUT_OF_INCOME, setCategoryArea, type AreaRow, type HouseIncome, type HouseView, type IncomeGroup, type IncomeRow } from '../core/house.ts';
import { newId } from '../core/planning.ts';
import { norm, parseMoney } from '../core/text.ts';
import { esc, toast } from './dom.ts';

export interface HouseHost {
  data(): AppData;
  month(): string | undefined;
  monthPicker(): string;
  categories(): string[];
  rerender(): void;
  persist(): void;
}

const svg = (d: string) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const HOUSE_ICON = svg('<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>');
export const INCOME_ICON = svg('<path d="M12 3v18"/><path d="M17 7.5c0-1.9-2.2-3-5-3s-5 1.1-5 3 2.2 2.6 5 3 5 1.3 5 3.3-2.2 3-5 3-5-1.1-5-3"/>');
export const AREAS_ICON = svg('<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/>');

const STATUS_TEXT: Record<string, string> = { digitado: 'recebido (digitado)', extrato: 'recebido (extrato)', previsto: 'previsto' };

function ofIncome(value: number, income: number): string {
  return income > 0 ? pct(value, income, 1) : '—';
}

function money(cents: number | undefined): string {
  return cents === undefined ? '' : (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ---------------------------------------------------------------------------
// Painel
// ---------------------------------------------------------------------------

function areaRowHtml(r: AreaRow, income: number, spend: number): string {
  const cats = r.cats
    .filter((b) => b.value !== 0)
    .sort((a, b) => b.value - a.value)
    .map(
      (b) => `<li><button type="button" class="doc-link" data-action="month-cat" data-value="${esc(b.label)}">
        <span>${esc(b.label)} <span class="muted">· ${plural(b.count, 'lançamento')}</span></span>
        <span class="num">${brl(b.value)} <span class="muted">${ofIncome(b.value, income)}</span></span></button></li>`,
    )
    .join('');
  return `<tr class="area-row">
    <td><details${r.value ? '' : ' class="muted"'}><summary><b>${esc(r.area.name)}</b></summary>${cats ? `<ul class="list">${cats}</ul>` : '<p class="muted small">Nada neste mês.</p>'}</details></td>
    <td class="num right">${brl(r.value)}</td>
    <td class="num right"><b>${ofIncome(r.value, income)}</b></td>
    <td class="num right muted">${spend ? pct(r.value, spend, 1) : '—'}</td>
  </tr>`;
}

function incomeSummary(inc: HouseIncome): string {
  const parts = inc.rows.map((r) => `${esc(r.personName)} · ${esc(r.source.name)}: ${brl(r.value)}${r.status === 'previsto' ? ' (previsto)' : ''}`);
  if (inc.others.length) parts.push(`outras entradas: ${brl(inc.others.reduce((s, g) => s + g.value, 0))}`);
  return parts.length ? parts.join(' · ') : 'Nenhuma renda cadastrada e nenhuma entrada no extrato.';
}

export function renderHouse(host: HouseHost): string {
  const data = host.data();
  const month = host.month();
  const head = `<div class="page-head"><div><h1>Painel da casa</h1><div class="meta">Para onde vai a renda do mês: cada área em R$ e em % da renda.</div></div>${month ? host.monthPicker() : ''}</div>`;
  if (!month) {
    return `${head}<div class="stack"><div class="callout info"><span class="ico">◎</span><span>Importe uma fatura ou extrato (ou anote um gasto) para montar o painel do mês. Enquanto isso, cadastre a renda da casa. <button class="btn small" data-action="tab" data-value="renda">Cadastrar renda</button></span></div></div>`;
  }
  const v: HouseView = houseView(data, month, parseRules(data.rulesText).rules);
  const inc = v.income;
  const house = houseOf(data);
  const setup: string[] = [];
  if (!(data.people ?? []).length) setup.push(`Cadastre as pessoas da casa em <button class="btn small" data-action="tab" data-value="familia">Família</button> e a renda de cada uma em <button class="btn small" data-action="tab" data-value="renda">Renda</button>.`);
  else if (!house.incomes.length) setup.push(`Nenhuma renda cadastrada: a base do mês são só as entradas dos extratos. <button class="btn small" data-action="tab" data-value="renda">Cadastrar renda</button>`);
  if (inc.others.length) setup.push(`${plural(inc.others.length, 'entrada do extrato ainda não foi identificada', 'entradas do extrato ainda não foram identificadas')} (contam na renda). <button class="btn small" data-action="tab" data-value="renda">Identificar</button>`);
  const unc = v.areas.find((a) => a.area.id === OTHER_AREA);
  const uncCount = v.month.unclassified;
  if (uncCount) setup.push(`${plural(uncCount, 'lançamento', 'lançamentos')} “A classificar” estão em ${esc(unc?.area.name ?? 'Outros')}. <button class="btn small" data-action="go-unclassified">Classificar</button>`);

  const kpis = `<div class="grid kpis">
    <div class="card kpi"><div class="kpi-label">Renda do mês</div><div class="kpi-value num">${brl(inc.total)}</div>
      <div class="kpi-sub">${inc.pending ? `${brl(inc.pending)} ainda previsto` : inc.total ? 'tudo já recebido' : 'sem renda'}</div></div>
    <div class="card kpi"><div class="kpi-label">Gasto do mês</div><div class="kpi-value num">${brl(v.spend)}</div>
      <div class="kpi-sub">${inc.total > 0 ? `${pct(v.spend, inc.total, 1)} da renda` : ''}</div></div>
    <div class="card kpi"><div class="kpi-label">${v.left >= 0 ? 'Sobra' : 'Faltou'}</div><div class="kpi-value num ${v.left >= 0 ? 'pos' : 'neg'}">${brl(Math.abs(v.left))}</div>
      <div class="kpi-sub">${inc.total > 0 ? `${pct(Math.abs(v.left), inc.total, 1)} da renda` : ''}</div></div>
  </div>`;

  const areas = `<section class="card"><header><h2>Áreas</h2><button class="btn small" data-action="tab" data-value="areas">Organizar áreas</button></header>
    <div class="table-wrap"><table class="data house-areas"><thead><tr><th>Área</th><th class="right">Gasto</th><th class="right">% da renda</th><th class="right">% do gasto</th></tr></thead>
    <tbody>${v.areas.map((r) => areaRowHtml(r, inc.total, v.spend)).join('')}</tbody>
    <tfoot><tr><td><b>Total</b></td><td class="num right"><b>${brl(v.spend)}</b></td><td class="num right"><b>${ofIncome(v.spend, inc.total)}</b></td><td class="num right muted">100%</td></tr></tfoot></table></div>
    <p class="note">Clique numa área para ver as categorias; clique numa categoria para ver os lançamentos. Gastos divididos contam só a sua parte. O pagamento da fatura e as transferências entre vocês não entram.</p>
  </section>`;

  const renda = `<section class="card"><header><h2>Renda de ${monthLabel(month)}</h2><button class="btn small" data-action="tab" data-value="renda">Detalhes</button></header>
    <p>${incomeSummary(inc)}</p></section>`;

  return `${head}<div class="stack">
    ${setup.map((t) => `<div class="callout info"><span class="ico">●</span><span>${t}</span></div>`).join('')}
    ${kpis}
    ${areas}
    ${renda}
  </div>`;
}

// ---------------------------------------------------------------------------
// Renda
// ---------------------------------------------------------------------------

function personOptions(data: AppData, selected: string): string {
  return (data.people ?? []).map((p) => `<option value="${esc(p.id)}"${p.id === selected ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
}

function sourcesTable(data: AppData, house: Household): string {
  if (!house.incomes.length) return '<p class="muted">Nenhuma renda cadastrada ainda.</p>';
  return `<div class="table-wrap"><table class="data house-sources"><thead><tr><th>Pessoa</th><th>Renda</th><th class="right">Valor por mês</th><th>Dia</th><th></th></tr></thead><tbody>${house.incomes
    .map(
      (s) => `<tr>
      <td><select data-action="inc-edit" data-field="person" data-key="${esc(s.id)}" aria-label="Pessoa">${personOptions(data, s.person)}</select></td>
      <td><input type="text" data-action="inc-edit" data-field="name" data-key="${esc(s.id)}" value="${esc(s.name)}" maxlength="60" aria-label="Nome da renda"></td>
      <td class="right"><input type="text" class="num right" inputmode="decimal" data-action="inc-edit" data-field="amount" data-key="${esc(s.id)}" value="${money(s.amount)}" aria-label="Valor por mês de ${esc(s.name)}"></td>
      <td><input type="number" min="1" max="31" data-action="inc-edit" data-field="day" data-key="${esc(s.id)}" value="${s.day ?? ''}" aria-label="Dia do mês" style="width:5em"></td>
      <td class="right"><button class="btn small danger" data-action="inc-del" data-value="${esc(s.id)}">Remover</button></td>
    </tr>`,
    )
    .join('')}</tbody></table></div>`;
}

function addSourceForm(data: AppData): string {
  return `<div class="goal-form inc-add">
    <label>Pessoa<select id="inc-person">${personOptions(data, '')}</select></label>
    <label class="grow">Renda<input type="text" id="inc-name" placeholder="Salário, pensão, aluguel recebido…" maxlength="60"></label>
    <label>Valor por mês<input type="text" id="inc-amount" inputmode="decimal" placeholder="0,00"></label>
    <label>Dia<input type="number" id="inc-day" min="1" max="31" placeholder="5" style="width:5em"></label>
    <div class="row-actions"><button class="btn primary" data-action="inc-add">Adicionar</button></div>
  </div>`;
}

function monthRows(rows: IncomeRow[]): string {
  if (!rows.length) return '';
  return `<div class="table-wrap"><table class="data house-income"><thead><tr><th>Renda</th><th class="right">Previsto</th><th class="right">Recebido</th><th>Situação</th></tr></thead><tbody>${rows
    .map(
      (r) => `<tr>
      <td><div class="desc">${esc(r.source.name)}</div><div class="muted small">${esc(r.personName)}${r.txs.length ? ` · ${r.txs.map((t) => `${dateShort(t.date)} ${esc(t.desc)}`).join('; ')}` : ''}</div></td>
      <td class="num right">${brl(r.planned)}</td>
      <td class="right"><input type="text" class="num right" inputmode="decimal" data-action="inc-received" data-key="${esc(r.source.id)}" value="${r.status === 'digitado' ? money(r.real) : ''}" placeholder="${r.status === 'extrato' ? money(r.real) : 'digitar'}" aria-label="Recebido de ${esc(r.source.name)}"></td>
      <td><span class="badge ${r.status === 'previsto' ? 'muted' : ''}">${STATUS_TEXT[r.status]}</span></td>
    </tr>`,
    )
    .join('')}</tbody></table></div>`;
}

function groupSelect(house: Household, g: IncomeGroup, current: string, names: Map<string, string>): string {
  const opts = [
    `<option value=""${current === '' ? ' selected' : ''}>Outra entrada (conta na renda)</option>`,
    ...house.incomes.map((s) => `<option value="${esc(s.id)}"${current === s.id ? ' selected' : ''}>É: ${esc(s.name)} · ${esc(names.get(s.person) ?? '')}</option>`),
    `<option value="${OUT_OF_INCOME}"${current === OUT_OF_INCOME ? ' selected' : ''}>Não é renda (não conta)</option>`,
  ];
  return `<select data-action="inc-key" data-key="${esc(g.key)}" aria-label="O que é ${esc(g.desc)}">${opts.join('')}</select>`;
}

function groupsList(data: AppData, house: Household, groups: IncomeGroup[], current: (g: IncomeGroup) => string): string {
  const names = new Map((data.people ?? []).map((p) => [p.id, p.name]));
  return `<ul class="list">${groups
    .map(
      (g) => `<li class="rcv-person"><span><span class="desc">${esc(g.desc)}</span> <span class="muted">· ${g.txs.map((t) => dateShort(t.date)).join(', ')}</span></span>
      <span class="row-actions"><span class="num">${brl(g.value)}</span>${groupSelect(house, g, current(g), names)}</span></li>`,
    )
    .join('')}</ul>`;
}

export function renderIncome(host: HouseHost): string {
  const data = host.data();
  const month = host.month();
  const house = houseOf(data);
  const head = `<div class="page-head"><div><h1>Renda</h1><div class="meta">A base de todas as porcentagens: a renda de todas as pessoas da casa.</div></div>${month ? host.monthPicker() : ''}</div>`;
  const people = data.people ?? [];
  const setup = people.length
    ? `<section class="card"><header><h2>Rendas cadastradas</h2><span class="sub">o que cada pessoa costuma receber</span></header>
        ${sourcesTable(data, house)}
        <h3 class="sub-h">Adicionar renda</h3>${addSourceForm(data)}
        <p class="note">Falta alguém? Adicione em <button class="btn small" data-action="tab" data-value="familia">Família</button>.</p></section>`
    : `<section class="card"><header><h2>Quem mora na casa?</h2></header><p>Primeiro cadastre as pessoas (você, sua esposa, sua mãe…) em Família. Depois volte aqui para dizer a renda de cada uma.</p>
        <button class="btn primary" data-action="tab" data-value="familia">Ir para Família</button></section>`;
  if (!month) return `${head}<div class="stack">${setup}</div>`;
  const inc = houseView(data, month, parseRules(data.rulesText).rules).income;
  const monthCard = `<section class="card"><header><h2>${monthLabel(month)}</h2><span class="sub">base do mês: <b class="num">${brl(inc.total)}</b>${inc.pending ? ` · ${brl(inc.pending)} ainda previsto` : ''}</span></header>
    ${monthRows(inc.rows)}
    <p class="note">Sem nada digitado, vale o que foi achado no extrato; sem extrato, vale o previsto. Digite o recebido quando o salário não passa por um extrato importado.</p>
    ${inc.others.length ? `<h3 class="sub-h">Outras entradas do extrato</h3><p class="muted small">Contam na renda. Se alguma for uma renda cadastrada (ex.: o salário), escolha qual: nos próximos meses ela é reconhecida sozinha.</p>${groupsList(data, house, inc.others, () => '')}` : ''}
    ${inc.outside.length ? `<h3 class="sub-h">Não contam como renda</h3>${groupsList(data, house, inc.outside, () => OUT_OF_INCOME)}` : ''}
    <p class="note">Transferências entre pessoas da casa não aparecem aqui: o dinheiro só mudou de conta.</p>
  </section>`;
  return `${head}<div class="stack">${monthCard}${setup}</div>`;
}

// ---------------------------------------------------------------------------
// Áreas
// ---------------------------------------------------------------------------

export function renderAreas(host: HouseHost): string {
  const data = host.data();
  const house = houseOf(data);
  const cats = [...new Set([...host.categories(), ...house.areas.flatMap((a) => a.categories)])].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const areaOpts = (sel: string) => house.areas.map((a) => `<option value="${esc(a.id)}"${a.id === sel ? ' selected' : ''}>${esc(a.name)}</option>`).join('');
  const areasTable = `<div class="table-wrap"><table class="data house-area-list"><thead><tr><th>Área</th><th>Categorias</th><th></th></tr></thead><tbody>${house.areas
    .map(
      (a) => `<tr>
      <td><input type="text" data-action="area-name" data-key="${esc(a.id)}" value="${esc(a.name)}" maxlength="60" aria-label="Nome da área"></td>
      <td class="small">${a.categories.length ? esc(a.categories.join(', ')) : '<span class="muted">nenhuma</span>'}${a.id === OTHER_AREA ? ' <span class="muted">+ tudo que não tem área</span>' : ''}</td>
      <td class="right">${a.id === OTHER_AREA ? '' : `<button class="btn small danger" data-action="area-del" data-value="${esc(a.id)}">Remover</button>`}</td>
    </tr>`,
    )
    .join('')}</tbody></table></div>`;
  const catTable = `<div class="table-wrap"><table class="data house-cats"><thead><tr><th>Categoria</th><th>Área</th></tr></thead><tbody>${cats
    .map((c) => `<tr><td>${esc(c)}</td><td><select data-action="cat-area" data-key="${esc(c)}" aria-label="Área de ${esc(c)}">${areaOpts(areaOf(house.areas, c).id)}</select></td></tr>`)
    .join('')}</tbody></table></div>`;
  return `<div class="page-head"><div><h1>Áreas da casa</h1><div class="meta">Cada categoria pertence a uma área. Renomeie, crie ou remova áreas como fizer sentido para vocês.</div></div></div>
  <div class="stack"><div class="grid two">
    <section class="card"><header><h2>Áreas</h2></header>${areasTable}
      <h3 class="sub-h">Nova área</h3>
      <div class="goal-form"><label class="grow">Nome<input type="text" id="area-new" placeholder="Ex.: Pets, Casa de praia" maxlength="60"></label><div class="row-actions"><button class="btn primary" data-action="area-add">Criar</button></div></div>
      <p class="note">Para criar uma categoria nova (ex.: separar “Escola” de “Crianças”), use uma regra na tela Regras ou mude a categoria de um lançamento.</p></section>
    <section class="card"><header><h2>Categoria → área</h2></header>${catTable}</section>
  </div></div>`;
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------

function val(id: string): string {
  return (document.getElementById(id) as HTMLInputElement | null)?.value ?? '';
}

export function houseAction(action: string, el: HTMLElement, host: HouseHost): boolean {
  const data = host.data();
  switch (action) {
    case 'inc-add': {
      const person = val('inc-person');
      const name = val('inc-name').trim() || 'Salário';
      const amount = parseMoney(val('inc-amount'));
      if (!person) {
        toast('Escolha a pessoa.', 'error');
        return true;
      }
      if (amount === null || amount < 0) {
        toast('Digite o valor por mês (ex.: 3.500,00).', 'error');
        document.getElementById('inc-amount')?.focus();
        return true;
      }
      const day = Math.round(Number(val('inc-day')));
      ensureHouse(data).incomes.push({ id: newId('r'), person, name: name.slice(0, 60), amount, ...(day >= 1 && day <= 31 ? { day } : {}) });
      host.persist();
      host.rerender();
      toast(`Renda “${name}” adicionada.`);
      return true;
    }
    case 'inc-del': {
      const house = ensureHouse(data);
      const s = house.incomes.find((x) => x.id === el.dataset.value);
      if (!s || !confirm(`Remover a renda “${s.name}”?`)) return true;
      house.incomes = house.incomes.filter((x) => x.id !== s.id);
      for (const [k, v] of Object.entries(house.incomeKeys)) if (v === s.id) delete house.incomeKeys[k];
      for (const m of Object.values(house.received)) delete m[s.id];
      host.persist();
      host.rerender();
      return true;
    }
    case 'area-add': {
      const name = val('area-new').trim();
      if (!name) {
        toast('Digite o nome da área.', 'error');
        return true;
      }
      const house = ensureHouse(data);
      if (house.areas.some((a) => norm(a.name) === norm(name))) {
        toast(`Já existe a área ${name}.`, 'error');
        return true;
      }
      // fica antes de "Outros"
      const i = house.areas.findIndex((a) => a.id === OTHER_AREA);
      house.areas.splice(i < 0 ? house.areas.length : i, 0, { id: newId('a'), name: name.slice(0, 60), categories: [] });
      host.persist();
      host.rerender();
      return true;
    }
    case 'area-del': {
      const house = ensureHouse(data);
      const a = house.areas.find((x) => x.id === el.dataset.value);
      if (!a || a.id === OTHER_AREA || !confirm(`Remover a área “${a.name}”? As categorias dela vão para Outros.`)) return true;
      house.areas = house.areas.filter((x) => x.id !== a.id);
      host.persist();
      host.rerender();
      return true;
    }
  }
  return false;
}

export function houseChange(action: string, el: HTMLInputElement | HTMLSelectElement, host: HouseHost): boolean {
  const data = host.data();
  switch (action) {
    case 'inc-edit': {
      const s = ensureHouse(data).incomes.find((x) => x.id === el.dataset.key);
      if (!s) return true;
      const f = el.dataset.field;
      if (f === 'name') s.name = el.value.trim().slice(0, 60) || s.name;
      else if (f === 'person' && el.value) s.person = el.value;
      else if (f === 'amount') {
        const v = parseMoney(el.value);
        if (v === null || v < 0) toast('Valor inválido.', 'error');
        else s.amount = v;
      } else if (f === 'day') {
        const d = Math.round(Number(el.value));
        if (d >= 1 && d <= 31) s.day = d;
        else delete s.day;
      }
      host.persist();
      setTimeout(() => host.rerender(), 0);
      return true;
    }
    case 'inc-received': {
      const month = host.month();
      const id = el.dataset.key!;
      if (!month) return true;
      const house = ensureHouse(data);
      const row = (house.received[month] ??= {});
      if (!el.value.trim()) delete row[id];
      else {
        const v = parseMoney(el.value);
        if (v === null || v < 0) {
          toast('Valor inválido.', 'error');
          return true;
        }
        row[id] = v;
      }
      if (!Object.keys(row).length) delete house.received[month];
      host.persist();
      setTimeout(() => host.rerender(), 0);
      return true;
    }
    case 'inc-key': {
      const keys = ensureHouse(data).incomeKeys;
      if (el.value) keys[el.dataset.key!] = el.value;
      else delete keys[el.dataset.key!];
      host.persist();
      host.rerender();
      return true;
    }
    case 'cat-area':
      setCategoryArea(ensureHouse(data), el.dataset.key!, el.value);
      host.persist();
      host.rerender();
      return true;
    case 'area-name': {
      const a = ensureHouse(data).areas.find((x) => x.id === el.dataset.key);
      if (a && el.value.trim()) a.name = el.value.trim().slice(0, 60);
      host.persist();
      setTimeout(() => host.rerender(), 0);
      return true;
    }
  }
  return false;
}
