// Telas da gestão da casa: Painel, Renda, Contas da casa, Divisão do salário, Guardado, Áreas e o detalhe de uma área.
import { hasPeriod, monthView } from '../core/month.ts';
import type { AppData, Household, Statement } from '../core/types.ts';
import { parseRules } from '../core/categories.ts';
import { isHouseDoc, personalCats, personalTxs, personalView } from '../core/personal.ts';
import { autoAllowances, bufferView, splitView } from '../core/split.ts';
import { personName } from '../core/people.ts';
import { expectedDate, parseWhen, whenLabel } from '../core/businessday.ts';
import { whenSelect } from './when.ts';
import { brl, dateBR, dateShort, monthLabel, pct, plural } from '../core/format.ts';
import {
  areaOf,
  billMatches,
  ensureHouse,
  fixedCats,
  houseOf,
  houseView,
  NO_ITEM,
  OTHER_AREA,
  OUT_OF_INCOME,
  EXTRA_INCOME,
  setCategoryArea,
  BUFFER_NAME,
  mergePlan,
  mergeToFour,
  needsMerge,
  SAVE_NAME,
  SUGGESTED_SAVE,
  suggestedTargets,
  type AreaRow,
  type HouseIncome,
  type HouseView,
  type IncomeGroup,
  type IncomeRow,
} from '../core/house.ts';
import { addLoanBill, cardMarkKey, VARIABLE_BILL, incomeWhen, type IncomeWhen, targetsFromReal, billsView, emptyReserve, loansWithoutBill, houseCompare, houseHistory, planView, reserveView, suggestBills, type BillState, type BillsView } from '../core/houseplan.ts';
import { cleanNote, newId } from '../core/planning.ts';
import { addMonths, norm, parseMoney, sum } from '../core/text.ts';
import { esc, toast } from './dom.ts';
import { isOpenFatura } from '../core/openbill.ts';
import { closeChanges, closedOf, closeSnapshot } from '../core/close.ts';
import { balanceCheck, cardRoom, familyFlow, salaryDay } from '../core/family.ts';
import { areaColor, personBars, stackedColumns, targetBars } from './charts.ts';
import { fileConnected } from './datafile.ts';

export interface HouseHost {
  data(): AppData;
  month(): string | undefined;
  monthPicker(): string;
  categories(): string[];
  rerender(): void;
  persist(): void;
  /** troca de tela */
  go(tab: string): void;
}

const svg = (d: string) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const HOUSE_ICON = svg('<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>');
export const INCOME_ICON = svg('<path d="M12 3v18"/><path d="M17 7.5c0-1.9-2.2-3-5-3s-5 1.1-5 3 2.2 2.6 5 3 5 1.3 5 3.3-2.2 3-5 3-5-1.1-5-3"/>');
export const AREAS_ICON = svg('<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/>');
export const BILLS_ICON = svg('<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>');
export const PLAN_ICON = svg('<circle cx="12" cy="12" r="9"/><path d="M12 3v9l6.5 6.5"/>');
export const SAVE_ICON = svg('<path d="M5 11a7 7 0 0 1 13-3.5h2v4h-1.5A7 7 0 0 1 15 17v3h-3v-2h-2v2H7v-3.5A7 7 0 0 1 5 11z"/><circle cx="15" cy="10" r="1"/>');

/** Telas que usam o mês do pagamento (o seletor oferece também o mês seguinte). */
export const CASH_TABS = ['contas', 'plano', 'renda'];

const ui = { area: '' };

const STATUS_TEXT: Record<string, string> = { digitado: 'recebido (digitado)', extrato: 'recebido (extrato)', previsto: 'previsto' };
const STATE_BADGE: Record<BillState, string> = { paga: 'good', 'a pagar': 'muted', atrasada: 'bad', 'sem extrato': 'warn' };
const STATE_TEXT_BILL: Record<BillState, string> = { paga: 'paga', 'a pagar': 'a pagar', atrasada: 'atrasada', 'sem extrato': 'venceu · confira (sem extrato do mês)' };
const LEVEL_BADGE: Record<string, [string, string]> = { ok: ['good', 'dentro da meta'], warn: ['warn', 'perto da meta'], over: ['bad', 'passou da meta'] };

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function ofIncome(value: number, income: number): string {
  return income > 0 ? pct(value, income, 1) : '—';
}

function rate(r: number | undefined): string {
  return r === undefined ? '—' : `${(Math.round(r * 1000) / 10).toLocaleString('pt-BR')}%`;
}

function money(cents: number | undefined): string {
  return cents === undefined ? '' : (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function vs(cur: number, ref: number | undefined, label: string): string {
  if (ref === undefined || !ref) return '';
  const d = cur - ref;
  return `<span class="small ${d > 0 ? 'lvl-text lvl-over' : 'muted'}">${d > 0 ? '▲' : d < 0 ? '▼' : '='} ${pct(Math.abs(d), ref)} ${label}</span>`;
}

/** " · Douglas" quando há mais de uma pessoa na casa e a fatura tem dono */
function cardOwner(data: AppData, st: { id: string }): string {
  const o = data.owners?.[st.id];
  return o && (data.people ?? []).length > 1 ? ` · ${esc(personName(data, o))}` : '';
}

function badge(kind: string, text: string): string {
  return `<span class="badge ${kind}">${esc(text)}</span>`;
}

function callout(kind: string, html: string): string {
  return `<div class="callout ${kind}"><span class="ico">●</span><span>${html}</span></div>`;
}

function rules(data: AppData) {
  return parseRules(data.rulesText).rules;
}

function personOptions(data: AppData, selected: string): string {
  return (data.people ?? []).map((p) => `<option value="${esc(p.id)}"${p.id === selected ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
}

function fail(msg: string): true {
  toast(msg, 'error');
  return true;
}

// ---------------------------------------------------------------------------
// Painel
// ---------------------------------------------------------------------------

function areaRowHtml(r: AreaRow, v: HouseView, cmp: ReturnType<typeof houseCompare>, items: Map<string, string>, compare = true): string {
  const income = v.income.total;
  const c = cmp.byArea.get(r.area.id);
  const cats = r.cats
    .map(
      (b) => `<li><button type="button" class="doc-link" data-action="month-cat" data-value="${esc(b.label)}">
        <span>${esc(b.label)} <span class="muted">· ${plural(b.count, 'lançamento')}</span></span>
        <span class="num">${brl(b.value)} <span class="muted">${ofIncome(b.value, income)}</span></span></button></li>`,
    )
    .join('');
  const its = r.items.length ? `<p class="small"><b>Por item:</b> ${r.items.map((b) => `${esc(b.label ? (items.get(b.label) ?? b.label) : 'sem item')} ${brl(b.value)}`).join(' · ')}</p>` : '';
  const target = r.area.target ? `${fmtPct(r.area.target!)}%${r.value <= 0 ? ` ${badge('', 'nada gasto')}` : r.level ? ` ${badge(LEVEL_BADGE[r.level][0], LEVEL_BADGE[r.level][1])}` : ''}` : '<span class="muted">—</span>';
  return `<tr class="area-row">
    <td><details><summary><b>${esc(r.area.name)}</b>${r.fixed ? ` <span class="muted small">fixo ${brl(r.fixed)}</span>` : ''}</summary>
      ${cats ? `<ul class="list">${cats}</ul>` : '<p class="muted small">Nada neste mês.</p>'}${its}
      <button class="btn small" data-action="area-open" data-value="${esc(r.area.id)}">Detalhar ${esc(r.area.name)}</button></details></td>
    <td class="num right">${brl(r.value)}</td>
    <td class="num right"><b>${ofIncome(r.value, income)}</b></td>
    <td class="right">${target}</td>
    <td class="num right muted">${c?.prev !== undefined ? `${brl(c.prev)}${compare ? `<br>${vs(r.value, c.prev, '')}` : ''}` : '—'}</td>
    <td class="num right muted">${c?.avg !== undefined ? `${brl(c.avg)}<br><span class="small">${rate(c.avgOfIncome)}</span>` : '—'}</td>
  </tr>`;
}

function incomeSummary(inc: HouseIncome): string {
  const parts = inc.rows.map((r) => `${esc(r.personName)} · ${esc(r.source.name)}: ${brl(r.value)}${r.status === 'previsto' ? ' (previsto)' : ''}`);
  if (inc.others.length) parts.push(`outras entradas: ${brl(inc.others.reduce((s, g) => s + g.value, 0))}`);
  return parts.length ? parts.join(' · ') : 'Nenhuma renda cadastrada e nenhuma entrada no extrato.';
}

function billsMini(b: BillsView, data: AppData): string {
  const miss = b.missingCard ? `<p class="small lvl-text lvl-warn">Falta importar a fatura do cartão que vence neste mês: ela ainda não está nas contas.</p>` : '';
  return miss + billsMiniList(b, data);
}

/** Situação da conta; antes do cadastro dela, “sem extrato” fica neutro (ela ainda não existia no app). */
function billBadge(state: BillState, pre: boolean): string {
  return state === 'sem extrato' && pre ? badge('muted', 'sem extrato do mês') : badge(STATE_BADGE[state], STATE_TEXT_BILL[state]);
}

function billsMiniList(b: BillsView, data: AppData): string {
  if (!b.rows.length && !b.cards.length) return '<p class="muted">Nenhuma conta cadastrada. Cadastre aluguel, luz, escola… em Contas da casa.</p>';
  const open = [
    ...b.rows.filter((r) => r.state !== 'paga' && !r.bill.onCard).map((r) => ({ name: r.bill.name, value: r.value, state: r.state, due: r.dueDate, pre: !!r.bill.created && b.period < r.bill.created })),
    ...b.cards.filter((c) => c.state !== 'paga').map((c) => ({ name: `Fatura do cartão${cardOwner(data, c.st)}`, value: c.due - c.paid, state: c.state, due: c.dueDate as string | undefined, pre: false })),
  ].sort((x, y) => ((x.due ?? '9999') < (y.due ?? '9999') ? -1 : (x.due ?? '9999') > (y.due ?? '9999') ? 1 : 0));
  return `<p><b class="num">${brl(b.paid)}</b> pagos de <b class="num">${brl(b.total)}</b>${b.open > 0 ? ` · falta <b class="num">${brl(b.open)}</b>` : ' · tudo pago'}</p>
    ${open.length ? `<ul class="list">${open.map((o) => `<li class="rcv-person"><span>${esc(o.name)}${o.due ? ` <span class="muted">· vence ${dateShort(o.due)}</span>` : ''}</span><span>${billBadge(o.state, o.pre)} <span class="num">${brl(o.value)}</span></span></li>`).join('')}</ul>` : ''}`;
}

const ONBOARD_KEY = 'raiox:passos:fechado';
function lsGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}

/** "Primeiros passos": o caminho do primeiro uso, com o que já foi feito marcado. Some quando tudo está feito ou o usuário fecha. */
function firstSteps(data: AppData, unclassified: number | undefined): string {
  if (lsGet(ONBOARD_KEY)) return '';
  const house = houseOf(data);
  const steps: [boolean, string, string][] = [
    [data.statements.length > 0, 'Importe as faturas e os extratos (pode mandar vários meses de uma vez)', '<button class="btn small primary" data-action="import">Importar</button>'],
    [house.incomes.length > 0, 'Cadastre a renda de cada pessoa da casa (é a base das porcentagens)', '<button class="btn small" data-action="tab" data-value="renda">Renda</button>'],
    [(house.bills ?? []).length > 0, 'Cadastre as contas fixas: aluguel, luz, escola…', '<button class="btn small" data-action="tab" data-value="contas">Contas da casa</button>'],
    [data.statements.length > 0 && unclassified === 0, 'Classifique o que ficou “A classificar”', '<button class="btn small" data-action="go-unclassified">Classificar</button>'],
    [house.saveTarget !== undefined, 'Diga quanto vocês querem guardar por mês', '<button class="btn small" data-action="tab" data-value="guardado">Guardado</button>'],
    [!!lsGet('raiox:backup:last') || fileConnected(), 'Proteja seus dados: backup ou arquivo de dados', '<button class="btn small" data-action="tab" data-value="regras">Dados e backup</button>'],
  ];
  const done = steps.filter(([ok]) => ok).length;
  if (done === steps.length) return '';
  const list = `<ol class="steps">${steps.map(([ok, text, btn]) => `<li class="${ok ? 'done' : ''}"><span>${ok ? '✓ ' : ''}${text}</span>${ok ? '' : btn}</li>`).join('')}</ol>`;
  // quase tudo feito: vira uma linha que abre, para não ocupar a tela
  if (done >= steps.length - 2)
    return `<details class="card first-steps no-print compact"><summary><b>Primeiros passos</b> <span class="muted small">${done} de ${steps.length} feitos · falta ${steps.filter(([ok]) => !ok).map(([, t]) => t.split(':')[0].split('(')[0].trim().toLowerCase()).join('; ')}</span></summary>${list}<p><button class="btn small" data-action="onboard-hide">Esconder de vez</button></p></details>`;
  return `<section class="card first-steps no-print"><header><h2>Primeiros passos</h2><span class="sub">${done} de ${steps.length} feitos</span><button class="btn small" data-action="onboard-hide">Esconder</button></header>
    ${list}</section>`;
}

/** Avisos do mês (renda que não caiu, contas atrasadas, metas estouradas…): no Painel e no topo da Divisão. */
function monthNotes(data: AppData, month: string, v: ReturnType<typeof houseView>, bills: BillsView, rl: ReturnType<typeof rules>): string[] {
  const house = houseOf(data);
  const inc = v.income;
  const notes: string[] = [firstSteps(data, v.month.unclassified)];
  const noFatura = hasPeriod(data, month) && data.statements.some((s) => s.kind === 'fatura') && !data.statements.some((s) => s.kind === 'fatura' && s.period === month);
  const iw = incomeWhen(data, month, inc, today());
  const lateInc = inc.rows.filter((r) => iw.get(r.source.id)?.late);
  if (lateInc.length) notes.push(callout('warn', `${lateInc.map((r) => `<b>${esc(r.source.name)}</b> de ${esc(r.personName)}`).join(', ')}: ${lateInc.length === 1 ? 'ainda não caiu' : 'ainda não caíram'} no extrato (${lateInc.map((r) => `era ${dateShort(iw.get(r.source.id)!.date)}`).join(', ')}). Se já caiu, ligue a entrada à renda em <button class="btn small" data-action="tab" data-value="renda">Renda</button>.`));
  if ((house.allowances ?? []).length || autoAllowances(data)) {
    for (const r of personalView(data, month, rl).rows.filter((x) => x.allowance !== undefined && (x.left ?? 0) < 0))
      notes.push(callout(r.overOnHouse ? 'bad' : 'warn', `<b>${esc(r.name)}</b> passou do dinheiro pessoal combinado: gastou ${brl(r.spent)} de ${brl(r.allowance!)}.${r.byHouse ? ` ${brl(r.byHouse)} disso veio no cartão ou na conta da casa${r.overOnHouse ? ` (${brl(r.overOnHouse)} além do combinado vêm a mais na fatura)` : ''}.` : ''} <button class="btn small" data-action="tab" data-value="plano">Ver na Divisão</button>`));
  }
  if (noFatura) notes.push(callout('warn', `Falta a fatura do cartão com as compras de ${monthLabel(month)}${month >= today().slice(0, 7) ? ' (ela ainda vai fechar)' : ''}: o gasto no cartão deste mês ainda não aparece, então o gasto está menor e a sobra maior do que vão ser.`));
  const noDocs = !hasPeriod(data, month);
  if (noDocs) notes.push(callout('info', `Ainda não há fatura nem extrato de ${monthLabel(month)}: os gastos deste mês aparecem quando você importar os documentos dele.`));
  // escolheu “ainda não sei” (sem metas): com 2+ meses de fatura e renda, oferece metas pelo gasto real
  if (!house.areas.some((a) => a.target) && house.saveTarget === undefined) {
    const real = targetsFromReal(data, rl);
    if (real.months.length >= 2)
      notes.push(callout('info', `Ainda sem metas por área. Pelo que vocês gastaram em ${real.months.length} meses, dá para começar com as metas do gasto real (ex.: ${Object.entries(real.targets).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, n]) => `${esc(house.areas.find((a) => a.id === id)?.name ?? id)} ${n}%`).join(', ')}). <button class="btn small" data-action="targets-real">Usar o gasto real como meta</button> <button class="btn small" data-action="tab" data-value="areas">Escolher eu</button>`));
  }
  if (!house.incomes.length && notes[0] === '') notes.push(callout('info', `Nenhuma renda cadastrada: a base do mês são só as entradas dos extratos. <button class="btn small" data-action="tab" data-value="renda">Cadastrar renda</button>`));
  if (inc.unconfirmed.length)
    notes.push(
      callout(
        'warn',
        `<b>Entrada no extrato sem dono:</b> ${brl(sum(inc.unconfirmed.map((g) => g.value)))}. É o salário de alguém? Enquanto você não disser, ela não conta, para não somar em dobro com a renda prevista.${groupsList(data, house, inc.unconfirmed, '', 'Ainda não sei (por enquanto não conta)')}`,
      ),
    );
  const looseOthers = inc.others.filter((g) => house.incomeKeys[g.key] !== EXTRA_INCOME);
  if (looseOthers.length) notes.push(callout('info', `${plural(looseOthers.length, 'entrada do extrato ainda não foi identificada', 'entradas do extrato ainda não foram identificadas')} (contam na renda). <button class="btn small" data-action="tab" data-value="renda">Identificar</button>`));
  if (v.unclassified) notes.push(callout('warn', `${v.unclassified === 1 ? '1 lançamento ainda está' : `${v.unclassified} lançamentos ainda estão`} “A classificar” e por isso aparecem em Outros. <button class="btn small" data-action="go-unclassified">Classificar</button>`));
  for (const r of v.areas.filter((a) => a.level === 'over')) notes.push(callout('bad', `<b>${esc(r.area.name)}</b> passou da meta: ${brl(r.value)} (${rate(r.ofIncome)} da renda); a meta é ${fmtPct(r.area.target!)}% (${brl(Math.round((inc.total * r.area.target!) / 100))}), passou ${brl(r.value - Math.round((inc.total * r.area.target!) / 100))}.${r.area.id === OTHER_AREA && v.unclassified ? ' Parte disso é “A classificar”: classifique para ver em que área cada gasto entra.' : ''}`));
  for (const r of v.areas.filter((a) => a.level === 'warn')) notes.push(callout('warn', `<b>${esc(r.area.name)}</b> já está em ${rate(r.ofIncome)} da renda; a meta é ${fmtPct(r.area.target!)}%.`));
  if (house.saveTarget && inc.total > 0 && v.saved < (inc.total * house.saveTarget) / 100) notes.push(callout('warn', `Guardado no mês: ${brl(v.saved)} (${ofIncome(v.saved, inc.total)}); a meta é guardar ${fmtPct(house.saveTarget)}% da renda (${brl(Math.round((inc.total * house.saveTarget) / 100))}).`));
  const late = bills.rows.filter((r) => r.state === 'atrasada' && !r.bill.onCard).length + bills.cards.filter((c) => c.state === 'atrasada').length;
  if (late) notes.push(callout('bad', `${plural(late, 'conta atrasada', 'contas atrasadas')} em ${monthLabel(month)}. <button class="btn small" data-action="tab" data-value="contas">Ver contas</button>`));
  const unsure = bills.rows.filter((r) => !r.bill.onCard && r.state === 'sem extrato' && !(r.bill.created && month < r.bill.created)).length + bills.cards.filter((c) => c.state === 'sem extrato').length;
  if (unsure) notes.push(callout('warn', `${plural(unsure, 'conta já venceu', 'contas já venceram')} em ${monthLabel(month)} e não dá para confirmar o pagamento: falta o extrato do mês. Importe o extrato ou marque como paga. <button class="btn small" data-action="tab" data-value="contas">Ver contas</button>`));
  return notes;
}

export function renderHouse(host: HouseHost): string {
  const data = host.data();
  const month = host.month();
  const head = `<div class="page-head"><div><h1>Painel da casa</h1><div class="meta">Para onde vai a renda do mês: cada área em R$ e em % da renda. O gasto conta no mês da compra.</div></div>${month ? host.monthPicker() : ''}</div>`;
  if (!month) {
    return `${head}<div class="stack"><section class="card"><h2>Bem-vindo</h2><p><button class="btn primary" data-action="setup-restart">Configurar a casa</button> <span class="muted">pessoas, renda, contas fixas e metas, um passo de cada vez</span></p><p>Este app mostra para onde vai a renda da casa: importe as faturas do cartão e os extratos da conta (PDF, CSV ou OFX do Nubank) e ele separa os gastos por área (moradia, alimentação, carro…) em R$ e em % da renda. Tudo fica só neste computador.</p></section>${firstSteps(data, undefined)}</div>`;
  }
  const rl = rules(data);
  const v = houseView(data, month, rl);
  const cmp = houseCompare(data, month, 3, rl);
  const house = houseOf(data);
  const inc = v.income;
  const bills = billsView(data, month, today(), rl);
  const reserve = reserveView(data, rl);
  const items = new Map((house.items ?? []).map((i) => [i.id, i.name]));

  const notes = monthNotes(data, month, v, bills, rl);
  const noFatura = hasPeriod(data, month) && data.statements.some((s) => s.kind === 'fatura') && !data.statements.some((s) => s.kind === 'fatura' && s.period === month);
  const noDocs = !hasPeriod(data, month);

  const savedRate = inc.total > 0 ? v.saved / inc.total : undefined;
  const manualOut = sum(bills.rows.filter((r) => r.manual && r.state === 'paga' && !r.txs.length).map((r) => r.value));
  const billsNote = bills.open > 0 || manualOut > 0
    ? `<div class="kpi-sub">${bills.open > 0 ? `contas ainda a pagar em ${monthLabel(month)}: ${brl(bills.open)}. ` : ''}${manualOut > 0 ? `Contas pagas fora das faturas e extratos (${brl(manualOut)}) não entram no gasto. ` : ''}O que sobra depois das contas está em <button class="btn small" data-action="tab" data-value="plano">Divisão do salário</button></div>`
    : '';
  const kpis = `<div class="grid kpis">
    <div class="card kpi"><div class="kpi-label">Renda do mês</div><div class="kpi-value num">${brl(inc.total)}</div>
      <div class="kpi-sub">${inc.pending ? `${brl(inc.pending)} ainda previsto` : inc.total ? 'tudo já recebido' : 'sem renda'}</div><div class="kpi-sub">${vs(inc.total, cmp.income.prev, 'vs mês anterior')}</div></div>
    ${noDocs ? `<div class="card kpi"><div class="kpi-label">Gasto do mês</div><div class="kpi-value num">—</div>
      <div class="kpi-sub">ainda não conhecido: não há fatura nem extrato deste mês</div></div>` : `<div class="card kpi"><div class="kpi-label">Gasto do mês</div><div class="kpi-value num">${brl(v.spend)}</div>
      <div class="kpi-sub">${inc.total > 0 ? `${pct(v.spend, inc.total, 1)} da renda · ` : ''}fixo ${brl(v.fixed)} · variável ${brl(v.variable)}</div><div class="kpi-sub">${!hasPeriod(data, month) ? 'sem documentos neste mês: nada para comparar' : noFatura ? 'sem comparação: falta a fatura do cartão deste mês' : `${vs(v.spend, cmp.spend.prev, 'vs mês anterior')} ${vs(v.spend, cmp.spend.avg, 'vs média')}`}</div></div>`}
    <div class="card kpi"><div class="kpi-label">Guardado</div><div class="kpi-value num">${v.saved > 0 ? brl(v.saved) : v.saved < 0 ? brl(v.saved) : 'Não guardamos'}</div>
      <div class="kpi-sub">${savedRate !== undefined && v.saved ? `${rate(savedRate)} da renda` : ''}${house.saveTarget ? ` · meta ${fmtPct(house.saveTarget)}%` : ''}</div><div class="kpi-sub">reserva: ${brl(reserve.balance)}${reserve.goal ? ` de ${brl(reserve.goal)}` : ''}</div></div>
    ${
      noDocs
        ? `<div class="card kpi"><div class="kpi-label">Sobra livre</div><div class="kpi-value num">—</div><div class="kpi-sub">ainda não dá para saber: sem os documentos do mês, o gasto é desconhecido${inc.total > 0 ? ` (renda ${brl(inc.total)})` : ''}</div>${billsNote}</div>`
        : inc.total > 0
        ? `<div class="card kpi"><div class="kpi-label">${v.free >= 0 ? 'Sobra livre' : 'Faltou'}</div><div class="kpi-value num">${brl(Math.abs(v.free))}</div>
      <div class="kpi-sub ${v.free >= 0 ? '' : 'lvl-text lvl-over'}">${v.free >= 0 ? 'renda − gasto nos documentos − guardado' : 'gasto + guardado passaram da renda'} · ${pct(Math.abs(v.free), inc.total, 1)} da renda</div>${billsNote}</div>`
        : `<div class="card kpi"><div class="kpi-label">Sobra livre</div><div class="kpi-value num">—</div><div class="kpi-sub">sem renda neste mês: cadastre a renda para ver quanto sobra</div><div class="kpi-sub"><button class="btn small" data-action="tab" data-value="renda">Cadastrar renda</button></div></div>`
    }
  </div>`;

  // área sem gasto agora nem antes e sem meta (ex.: Crianças numa casa sem filhos, Automóveis sem carro) não ocupa linha
  const quiet = (r: AreaRow) => !r.value && !r.area.target && !cmp.byArea.get(r.area.id)?.prev && !cmp.byArea.get(r.area.id)?.avg;
  const shownAreas = v.areas.filter((r) => !quiet(r));
  const quietAreas = v.areas.filter(quiet);
  const areas = `<section class="card"><header><h2>Áreas</h2><button class="btn small" data-action="tab" data-value="areas">Organizar áreas e metas</button></header>
    <div class="table-wrap"><table class="data house-areas"><thead><tr><th>Área</th><th class="right">Gasto</th><th class="right">% da renda</th><th class="right">Meta</th><th class="right">${cmp.prevPeriod ? monthLabel(cmp.prevPeriod) : 'Mês anterior'}</th><th class="right">Média${cmp.periods.length ? ` (${plural(cmp.periods.length, 'mês anterior', 'meses anteriores')})` : ''}</th></tr></thead>
    <tbody>${shownAreas.map((r) => areaRowHtml(r, v, cmp, items, !noFatura && hasPeriod(data, month))).join('')}</tbody>
    <tfoot><tr><td><b>Total</b></td><td class="num right"><b>${brl(v.spend)}</b></td><td class="num right"><b>${ofIncome(v.spend, inc.total)}</b></td><td></td><td class="num right muted">${cmp.spend.prev !== undefined ? brl(cmp.spend.prev) : '—'}</td><td class="num right muted">${cmp.spend.avg !== undefined ? brl(cmp.spend.avg) : '—'}</td></tr></tfoot></table></div>
    ${quietAreas.length ? `<p class="note">Sem gasto e sem meta (fora da lista): ${quietAreas.map((r) => esc(r.area.name)).join(', ')}. Aparecem quando tiverem gasto ou meta.</p>` : ''}
    <p class="note">Clique numa área para ver as categorias; clique numa categoria para ver os lançamentos. Gastos divididos contam só a sua parte. O pagamento da fatura, as transferências entre vocês e o dinheiro guardado não entram como gasto.</p>
  </section>`;

  const side = `<div class="grid two">
    <section class="card"><header><h2>Contas que vencem em ${monthLabel(month)}</h2><button class="btn small" data-action="tab" data-value="contas">Contas da casa</button></header>${billsMini(bills, data)}</section>
    <section class="card"><header><h2>Renda de ${monthLabel(month)}</h2><button class="btn small" data-action="tab" data-value="renda">Detalhes</button></header><p>${incomeSummary(inc)}</p>
      <p class="note">O salário de um mês paga as contas que vencem nele, inclusive a fatura das compras do mês anterior. Veja em <button class="btn small" data-action="tab" data-value="plano">Divisão do salário</button>.</p></section>
  </div>`;

  return `${head}<div class="stack">
    ${notes.join('')}
    ${kpis}
    ${areas}
    ${side}
    ${historyCard(data, month)}
  </div>`;
}

/** O que era o Painel, dentro da Divisão: primeiros passos, gasto por área (mês da compra) e últimos meses. */
function painelBlocks(data: AppData, month: string): { first: string; spend: string } {
  const rl = rules(data);
  const v = houseView(data, month, rl);
  const cmp = houseCompare(data, month, 3, rl);
  const house = houseOf(data);
  const items = new Map((house.items ?? []).map((i) => [i.id, i.name]));
  const bills = billsView(data, month, today(), rl);
  const first = monthNotes(data, month, v, bills, rl)[0] ?? '';
  const noFatura = hasPeriod(data, month) && data.statements.some((s) => s.kind === 'fatura') && !data.statements.some((s) => s.kind === 'fatura' && s.period === month);
  if (!hasPeriod(data, month)) return { first, spend: '' };
  const inc = v.income;
  const quiet = (r: AreaRow) => !r.value && !r.area.target && !cmp.byArea.get(r.area.id)?.prev && !cmp.byArea.get(r.area.id)?.avg;
  const shownAreas = v.areas.filter((r) => !quiet(r));
  const hist = historyCard(data, month);
  const spend = `<section class="card" id="gasto-area"><header><h2>Gasto por área: compras de ${monthLabel(month)}</h2><span class="sub">${brl(v.spend)}${inc.total ? ` · ${pct(v.spend, inc.total, 1)} da renda` : ''} · fixo ${brl(v.fixed)} · variável ${brl(v.variable)} · guardado ${brl(v.saved)}</span></header>
    <p class="muted small">Pelo mês da compra: a fatura dessas compras vence em ${monthLabel(addMonths(month, 1))}. Contas e depósito acima são pelo mês do pagamento.</p>
    ${targetBars(shownAreas.map((r) => ({ label: r.area.name, value: r.value, target: r.area.target && inc.total ? Math.round((inc.total * r.area.target) / 100) : 0, color: areaColor(house.areas, r.area.id), action: 'area-open', key: r.area.id, tip: `${r.area.name}\nGasto ${brl(r.value)}${inc.total ? ` · ${pct(r.value, inc.total, 1)} da renda` : ''}${r.area.target ? `\nMeta ${fmtPct(r.area.target)}% = ${brl(Math.round((inc.total * r.area.target) / 100))}` : ''}${cmp.byArea.get(r.area.id)?.avg !== undefined ? `\nMédia ${brl(cmp.byArea.get(r.area.id)!.avg!)}` : ''}\nClique para detalhar` })))}
    <details class="how area-table"${shownAreas.length <= 0 ? ' open' : ''}><summary>Tabela: categorias, mês anterior e média</summary>
    <div class="table-wrap"><table class="data house-areas"><thead><tr><th>Área</th><th class="right">Gasto</th><th class="right">% da renda</th><th class="right">Meta</th><th class="right">${cmp.prevPeriod ? monthLabel(cmp.prevPeriod) : 'Mês anterior'}</th><th class="right">Média</th></tr></thead>
    <tbody>${shownAreas.map((r) => areaRowHtml(r, v, cmp, items, !noFatura)).join('')}</tbody></table></div></details>
    ${hist ? `<details class="how"><summary>Últimos meses por área</summary>${hist}</details>` : ''}
    <p class="note">Clique numa área para detalhar; na tabela, abra a área para ver as categorias.</p>
  </section>`;
  return { first, spend };
}

/** Barras por pessoa: comprimento = renda; pedaços = Guardar, cada área e o que ficou sem área. */
function divisionChart(data: AppData, sv: ReturnType<typeof splitView>): string {
  const areas = houseOf(data).areas;
  const order = [...sv.lines.filter((l) => l.id === 'guardar'), ...sv.lines.filter((l) => l.id !== 'guardar' && l.id !== 'sem-destino'), ...sv.lines.filter((l) => l.id === 'sem-destino' && l.pct > 0)].filter((l) => l.pct > 0);
  const color = (id: string) => areaColor(areas, id);
  const items = order.map((l) => ({ name: `${l.name} ${fmtPct(l.pct)}%`, color: color(l.id) }));
  return personBars(
    sv.people.map((p, i) => ({
      label: p.name,
      sub: brl(p.income),
      parts: order.map((l) => ({ name: l.name, value: l.values[i], color: color(l.id), tip: `${p.name} · ${l.name} (${fmtPct(l.pct)}%)\n${brl(l.values[i])} de ${brl(p.income)}${l.personal ? '\nde cada um: vira o depósito dela' : ''}` })),
    })),
    items,
  );
}

function historyCard(data: AppData, month: string): string {
  const h = houseHistory(data, month, 6);
  if (h.periods.length < 2) return '';
  const dash = '<td class="num right muted">—</td>';
  const cell = (c: { value: number; ofIncome?: number }) => `<td class="num right">${c.ofIncome !== undefined ? rate(c.ofIncome) : brl(c.value)}<br><span class="muted small">${brl(c.value)}</span></td>`;
  return `<section class="card"><header><h2>Últimos meses</h2><span class="sub">cada área em % da renda do mês</span></header>
    <div class="table-wrap"><table class="data house-history"><thead><tr><th>Área</th>${h.periods.map((p, i) => `<th class="right">${monthLabel(p)}${h.empty[i] ? '<br><span class="muted small">sem documentos</span>' : ''}</th>`).join('')}</tr></thead><tbody>
    ${h.rows.map((r) => `<tr><td>${esc(r.name)}</td>${r.cells.map((c, i) => (h.empty[i] ? dash : cell(c))).join('')}</tr>`).join('')}
    <tr><td><b>Renda</b></td>${h.totals.map((t) => `<td class="num right"><b>${t.income ? brl(t.income) : '—'}</b></td>`).join('')}</tr>
    <tr><td><b>Gasto</b></td>${h.totals.map((t, i) => (h.empty[i] ? dash : `<td class="num right">${t.income > 0 ? pct(t.spend, t.income, 1) : '—'}<br><span class="muted small">${brl(t.spend)}</span></td>`)).join('')}</tr>
    <tr><td><b>Guardado</b></td>${h.totals.map((t, i) => (h.empty[i] ? dash : `<td class="num right">${t.saved ? `${t.income > 0 ? pct(t.saved, t.income, 1) : ''}<br><span class="muted small">${brl(t.saved)}</span>` : 'não guardamos'}</td>`)).join('')}</tr>
    </tbody></table></div></section>`;
}

// ---------------------------------------------------------------------------
// Renda
// ---------------------------------------------------------------------------

function sourcesTable(data: AppData, house: Household): string {
  if (!house.incomes.length) return '<p class="muted">Nenhuma renda cadastrada ainda.</p>';
  return `<div class="table-wrap"><table class="data house-sources"><thead><tr><th>Pessoa</th><th>Renda</th><th class="right">Valor por mês</th><th>Quando cai</th><th></th></tr></thead><tbody>${house.incomes
    .map(
      (s) => `<tr>
      <td><select data-action="inc-edit" data-field="person" data-key="${esc(s.id)}" aria-label="Pessoa">${personOptions(data, s.person)}</select></td>
      <td><input type="text" data-action="inc-edit" data-field="name" data-key="${esc(s.id)}" value="${esc(s.name)}" maxlength="60" aria-label="Nome da renda"></td>
      <td class="right"><input type="text" class="num right" inputmode="decimal" data-action="inc-edit" data-field="amount" data-key="${esc(s.id)}" value="${money(s.amount)}" aria-label="Valor por mês de ${esc(s.name)}"></td>
      <td>${whenSelect(`data-action="inc-edit" data-field="day" data-key="${esc(s.id)}"`, s.day, s.dayRule, 'Quando cai')}</td>
      <td class="right"><button class="btn small danger" data-action="inc-del" data-value="${esc(s.id)}">Remover</button></td>
    </tr>`,
    )
    .join('')}</tbody></table></div>`;
}

function addSourceForm(data: AppData): string {
  const people = data.people ?? [];
  const who = people.length
    ? `<label>Pessoa<select id="inc-person">${personOptions(data, '')}<option value="__new__">+ Outra pessoa…</option></select></label><label>Nome (se outra pessoa)<input type="text" id="inc-newperson" placeholder="ex.: Ana" maxlength="60"></label>`
    : `<label>Quem recebe<input type="text" id="inc-newperson" placeholder="seu nome" maxlength="60"></label>`;
  return `<div class="goal-form inc-add">
    ${who}
    <label class="grow">Renda<input type="text" id="inc-name" placeholder="Salário, pensão, aluguel recebido…" maxlength="60"></label>
    <label>Valor por mês<input type="text" id="inc-amount" inputmode="decimal" placeholder="0,00"></label>
    <label>Quando cai${whenSelect('id="inc-day"', undefined, undefined, 'Quando cai')}</label>
    <div class="row-actions"><button class="btn primary" data-action="inc-add">Adicionar</button></div>
  </div>`;
}

function monthRows(rows: IncomeRow[], when: Map<string, IncomeWhen> = new Map()): string {
  if (!rows.length) return '';
  return `<div class="table-wrap"><table class="data house-income"><thead><tr><th>Renda</th><th class="right">Previsto</th><th class="right">Recebido</th><th>Situação</th></tr></thead><tbody>${rows
    .map(
      (r) => `<tr>
      <td><div class="desc">${esc(r.source.name)}</div><div class="muted small">${esc(r.personName)}${when.get(r.source.id) ? ` · ${whenLabel(r.source.day, r.source.dayRule)}: ${dateShort(when.get(r.source.id)!.date)}` : ''}${r.txs.length ? ` · ${r.txs.map((t) => `${dateShort(t.date)} ${esc(t.desc)}`).join('; ')}` : ''}</div></td>
      <td class="num right">${brl(r.planned)}</td>
      <td class="right"><input type="text" class="num right" inputmode="decimal" data-action="inc-received" data-key="${esc(r.source.id)}" value="${r.status === 'digitado' ? money(r.real) : ''}" placeholder="${r.status === 'extrato' ? money(r.real) : 'digitar'}" aria-label="Recebido de ${esc(r.source.name)}"></td>
      <td>${when.get(r.source.id)?.late ? badge('warn', `não caiu (era ${dateShort(when.get(r.source.id)!.date)})`) : badge(r.status === 'previsto' ? 'muted' : 'good', STATUS_TEXT[r.status])}</td>
    </tr>`,
    )
    .join('')}</tbody></table></div>`;
}

function groupsList(data: AppData, house: Household, groups: IncomeGroup[], current: string, unknownLabel = 'Ainda não sei (conta na renda)'): string {
  const names = new Map((data.people ?? []).map((p) => [p.id, p.name]));
  const select = (g: IncomeGroup) => {
    const cur = house.incomeKeys[g.key] ?? current;
    return `<select data-action="inc-key" data-key="${esc(g.key)}" aria-label="O que é ${esc(g.desc)}">${[
      `<option value=""${cur === '' ? ' selected' : ''}>${unknownLabel}</option>`,
      ...house.incomes.map((s) => `<option value="${esc(s.id)}">É: ${esc(s.name)} · ${esc(names.get(s.person) ?? '')}</option>`),
      `<option value="${EXTRA_INCOME}"${cur === EXTRA_INCOME ? ' selected' : ''}>Renda extra, fora das cadastradas (conta)</option>`,
      `<option value="${OUT_OF_INCOME}"${cur === OUT_OF_INCOME ? ' selected' : ''}>Não é renda: reembolso, transferência… (não conta)</option>`,
    ].join('')}</select>`;
  };
  return `<ul class="list">${groups
    .map(
      (g) => `<li class="rcv-person"><span><span class="desc">${esc(g.desc)}</span> <span class="muted">· ${g.txs.map((t) => dateShort(t.date)).join(', ')}</span></span>
      <span class="row-actions"><span class="num">${brl(g.value)}</span>${select(g)}</span></li>`,
    )
    .join('')}</ul>`;
}

export function renderIncome(host: HouseHost): string {
  const data = host.data();
  const month = host.month();
  const house = houseOf(data);
  const head = `<div class="page-head"><div><h1>Renda</h1><div class="meta">A base de todas as porcentagens: a renda de todas as pessoas da casa.</div></div>${month ? host.monthPicker() : ''}</div>`;
  const setup = `<section class="card"><header><h2>Rendas cadastradas</h2><span class="sub">o que cada pessoa da casa costuma receber</span></header>
        ${house.incomes.length ? sourcesTable(data, house) : '<p>Cadastre quanto cada pessoa recebe por mês (salário, pensão, aluguel recebido…). É a base de todas as porcentagens. A pessoa é criada aqui mesmo; cartões e nomes no banco você completa depois em Família.</p>'}
        <h3 class="sub-h">Adicionar renda</h3>${addSourceForm(data)}
        <p class="note">Para separar os gastos por pessoa (cartão adicional, Pix), complete os dados em <button class="btn small" data-action="tab" data-value="familia">Família</button>.</p></section>`;
  if (!month) return `${head}<div class="stack">${setup}</div>`;
  const inc = houseView(data, month, rules(data)).income;
  const monthCard = `<section class="card"><header><h2>${monthLabel(month)}</h2><span class="sub">base do mês: <b class="num">${brl(inc.total)}</b>${inc.pending ? ` · ${brl(inc.pending)} ainda previsto` : ''}</span></header>
    ${monthRows(inc.rows, incomeWhen(data, month, inc, today()))}
    <p class="note">Sem nada digitado, vale o que foi achado no extrato; sem extrato, vale o previsto. Digite o recebido quando o salário não passa por um extrato importado.</p>
    ${inc.unconfirmed.length ? `<h3 class="sub-h">Entradas do extrato esperando você dizer o que são</h3><p class="muted small">Ainda não contam na renda: como ${plural(inc.rows.filter((r) => r.status === 'previsto').length, 'renda cadastrada ainda não foi encontrada', 'rendas cadastradas ainda não foram encontradas')} no extrato, uma destas pode ser ela, e contar as duas seria contar em dobro. Escolha o que cada uma é; nos próximos meses ela é reconhecida sozinha.</p>${groupsList(data, house, inc.unconfirmed, '', 'Ainda não sei (por enquanto não conta)')}` : ''}
    ${inc.others.length ? `<h3 class="sub-h">Outras entradas do extrato</h3><p class="muted small">Contam na renda. Se alguma for uma renda cadastrada (ex.: o salário), escolha qual: nos próximos meses ela é reconhecida sozinha.</p>${groupsList(data, house, inc.others, '')}` : ''}
    ${inc.outside.length ? `<h3 class="sub-h">Não contam como renda</h3>${groupsList(data, house, inc.outside, OUT_OF_INCOME)}` : ''}
    <p class="note">Transferências entre pessoas da casa não aparecem aqui: o dinheiro só mudou de conta.</p>
  </section>`;
  return `${head}<div class="stack">${monthCard}${extrasCard(data, month)}${setup}</div>`;
}

const EXTRA_USE: Record<string, string> = { dividir: 'divide pelas % (como o salário)', investir: 'tudo para o investimento', pessoal: 'fica com a pessoa' };

/** 13º, bônus, férias: entra no mês e vai para o destino escolhido. */
function extrasCard(data: AppData, month: string): string {
  const people = (data.people ?? []).filter((p) => houseOf(data).incomes.some((i) => i.person === p.id));
  const list = (houseOf(data).extras ?? []).filter((e) => e.period === month);
  const rows = list.length
    ? `<ul class="list">${list.map((e) => `<li class="rcv-person"><span><b>${esc(e.name)}</b> · ${esc(personName(data, e.person))} <span class="muted small">· ${EXTRA_USE[e.use]}</span></span><span class="row-actions"><span class="num">${brl(e.amount)}</span><button class="btn small danger" data-action="extra-del" data-value="${esc(e.id)}">Remover</button></span></li>`).join('')}</ul>`
    : `<p class="muted small">Nenhuma entrada extra em ${monthLabel(month)}.</p>`;
  const form = people.length
    ? `<div class="goal-form"><label>Pessoa<select id="ex-person">${people.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>
      <label class="grow">O que é<input type="text" id="ex-name" placeholder="13º, bônus, férias, restituição…" maxlength="60"></label>
      <label>Valor<span class="money-input"><span>R$</span><input type="text" inputmode="decimal" id="ex-amount" placeholder="0,00"></span></label>
      <label>Mês<input type="month" id="ex-period" value="${esc(month)}"></label>
      <label>Para onde vai<select id="ex-use">${Object.entries(EXTRA_USE).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
      <div class="row-actions"><button class="btn primary" data-action="extra-add">Adicionar</button></div></div>`
    : '<p class="muted small">Cadastre a renda das pessoas acima para lançar uma entrada extra.</p>';
  return `<section class="card"><header><h2>Entradas extras</h2><span class="sub">13º, bônus, férias: só no mês em que entram</span></header>${rows}${form}
    ${howTo('“Divide pelas %”: soma na renda da pessoa no mês e cada área recebe a sua % (como um salário a mais). “Tudo para o investimento”: vai inteiro para a linha Investimento do mês. “Fica com a pessoa”: vai inteiro para o dinheiro pessoal dela (depósito ou cartão). A renda dos outros meses não muda.')}
  </section>`;
}

// ---------------------------------------------------------------------------
// Contas da casa
// ---------------------------------------------------------------------------

/** "dia 7 cai no sábado: passa para o próximo dia útil" quando o vencimento foi empurrado. */
function rolled(month: string, bill: { day?: number; dayRule?: string }, due: string | undefined): string {
  if (!due || !bill.day || bill.dayRule) return '';
  const fixed = expectedDate(month, bill.day);
  if (!fixed || fixed === due) return '';
  const wd = new Date(`${fixed}T12:00:00`).getDay();
  const weekend = wd === 6 || wd === 0;
  const nextMon = new Date(`${fixed}T12:00:00`);
  nextMon.setDate(nextMon.getDate() + (wd === 6 ? 2 : 1));
  const monIso = `${nextMon.getFullYear()}-${String(nextMon.getMonth() + 1).padStart(2, '0')}-${String(nextMon.getDate()).padStart(2, '0')}`;
  const why = weekend ? `cai no ${wd === 6 ? 'sábado' : 'domingo'}${due > monIso ? ' e a segunda é feriado' : ''}` : 'é feriado';
  return `<div class="muted small">dia ${Number(fixed.slice(8))} ${why}: próximo dia útil</div>`;
}

export function renderBills(host: HouseHost): string {
  const data = host.data();
  const month = host.month();
  const house = houseOf(data);
  const head = `<div class="page-head"><div><h1>Contas da casa</h1><div class="meta">O que precisa ser pago em cada mês, pelo vencimento. A conta fica “paga” sozinha quando o pagamento aparece no extrato ou na fatura.</div></div>${month ? host.monthPicker() : ''}</div>`;
  const rl = rules(data);
  const list = (house.bills ?? []).length
    ? `<div class="table-wrap"><table class="data house-bill-list"><thead><tr><th>Conta</th><th class="right">Valor previsto</th><th>Vence</th><th>Vale de / até <span class="muted small">(opcional)</span></th><th>Trecho no extrato</th><th>Quem paga</th><th></th></tr></thead><tbody>${house
        .bills!.map(
          (b) => `<tr>
        <td><input type="text" data-action="bill-edit" data-field="name" data-key="${esc(b.id)}" value="${esc(b.name)}" maxlength="60" aria-label="Nome da conta"></td>
        <td class="right"><input type="text" class="num right" inputmode="decimal" data-action="bill-edit" data-field="amount" data-key="${esc(b.id)}" value="${money(b.amount)}" aria-label="Valor de ${esc(b.name)}">${b.variable ? '<div class="muted small">varia: vale até achar pagamentos; depois, a média</div>' : ''}</td>
        <td>${whenSelect(`data-action="bill-edit" data-field="day" data-key="${esc(b.id)}"`, b.day, b.dayRule, 'Vencimento')}</td>
        <td><span class="row-actions"><span class="muted small">de</span><input type="month" data-action="bill-edit" data-field="from" data-key="${esc(b.id)}" value="${esc(b.from ?? '')}" aria-label="Vale a partir de"${b.car ? ' title="Parcela do carro: já vale só da 1ª à última parcela"' : ''}><span class="muted small">até</span><input type="month" data-action="bill-edit" data-field="until" data-key="${esc(b.id)}" value="${esc(b.until ?? '')}" aria-label="Vale até"></span></td>
        <td><input type="text" data-action="bill-edit" data-field="match" data-key="${esc(b.id)}" value="${esc(b.match ?? '')}" placeholder="${b.keys.length ? `reconhecida pela loja` : 'ex.: ENEL'}" maxlength="80" aria-label="Trecho da descrição"></td>
        <td><select data-action="bill-edit" data-field="payer" data-key="${esc(b.id)}" aria-label="Quem paga ${esc(b.name)}"><option value="">A casa</option>${(data.people ?? []).map((x) => `<option value="${esc(x.id)}"${x.id === b.payer ? ' selected' : ''}>Pessoal de ${esc(x.name)}</option>`).join('')}</select>
          <label class="check small"><input type="checkbox" data-action="bill-edit" data-field="onCard" data-key="${esc(b.id)}"${b.onCard ? ' checked' : ''}> vem no cartão</label>
          <label class="check small" title="Luz, água, gás: o previsto vira a média dos últimos pagamentos"><input type="checkbox" data-action="bill-edit" data-field="variable" data-key="${esc(b.id)}"${b.variable ? ' checked' : ''}> valor varia</label></td>
        <td class="right"><button class="btn small danger" data-action="bill-del" data-value="${esc(b.id)}">Remover</button></td></tr>`,
        )
        .join('')}</tbody></table></div>`
    : '<p class="muted">Nenhuma conta cadastrada ainda.</p>';
  const form = `<div class="goal-form"><label class="grow">Conta<input type="text" id="bill-name" placeholder="Aluguel, luz, escola, plano de saúde…" maxlength="60"></label>
    <label>Valor<input type="text" id="bill-amount" inputmode="decimal" placeholder="0,00"></label>
    <label>Vence${whenSelect('id="bill-day"', undefined, undefined, 'Vencimento')}</label>
    <label>Trecho no extrato<input type="text" id="bill-match" placeholder="ex.: ENEL" maxlength="80"></label>
    <label>Vale de <span class="muted small">(opcional)</span><input type="month" id="bill-from"></label>
    <label>Até <span class="muted small">(opcional)</span><input type="month" id="bill-until"></label>
    <label>Quem paga<select id="bill-payer"><option value="">A casa</option>${(data.people ?? []).map((x) => `<option value="${esc(x.id)}">Pessoal de ${esc(x.name)}</option>`).join('')}</select></label>
    <label class="check"><input type="checkbox" id="bill-oncard"> vem no cartão</label>
    <label class="check" title="Luz, água, gás: o previsto vira a média dos últimos pagamentos"><input type="checkbox" id="bill-variable"> valor varia</label>
    <div class="row-actions"><button class="btn primary" data-action="bill-add">Adicionar</button></div></div>`;
  const setup = `<section class="card"><header><h2>Contas cadastradas</h2></header>${list}<h3 class="sub-h">Nova conta</h3>${form}
    ${howTo(`“Trecho no extrato” é um pedaço da descrição do pagamento (ex.: o nome da empresa ou de quem recebe o aluguel). Contas criadas pelas sugestões são reconhecidas pela loja. Sem trecho (nem loja), a conta não fica “paga” sozinha: use “Marcar paga”. “Quem paga”: conta pessoal (academia, plano) sai do dinheiro pessoal da pessoa escolhida, não da casa. “Vem no cartão”: entra no teto do cartão da casa. “Vale de / até” é para contas que começam ou acabam num mês (escola, contrato); vazio = todo mês.<br>Vencimento no fim de semana ou feriado passa para o próximo dia útil (como o banco faz).`)}</section>`;
  if (!month) return `${head}<div class="stack">${setup}</div>`;
  const b = billsView(data, month, today(), rl);
  const markBtn = (r: (typeof b.rows)[number]) =>
    r.manual
      ? `<button class="btn small" data-action="bill-mark" data-key="${esc(r.bill.id)}" data-value="auto" title="Desfaz a marcação à mão: volta a valer o que o extrato mostra">Desfazer marcação</button>`
      : r.state === 'paga'
        ? `<button class="btn small" data-action="bill-mark" data-key="${esc(r.bill.id)}" data-value="no">Não foi paga</button>`
        : `<button class="btn small${r.state === 'atrasada' || (r.state === 'sem extrato' && !(r.bill.created && month < r.bill.created)) ? ' primary' : ''}" data-action="bill-mark" data-key="${esc(r.bill.id)}" data-value="yes">Marcar paga</button>`;
  const cardMarkBtn = (c: (typeof b.cards)[number]) => {
    const key = esc(cardMarkKey(c.st.id));
    return c.manual
      ? `<button class="btn small" data-action="bill-mark" data-key="${key}" data-value="auto" title="Desfaz a marcação à mão: volta a valer o que o extrato mostra">Desfazer marcação</button>`
      : c.state === 'paga'
        ? `<button class="btn small" data-action="bill-mark" data-key="${key}" data-value="no">Não foi paga</button>`
        : `<button class="btn small${c.state === 'atrasada' || c.state === 'sem extrato' ? ' primary' : ''}" data-action="bill-mark" data-key="${key}" data-value="yes">Marcar paga</button>`;
  };
  // conta que vem no cartão: procura na fatura da casa que vence neste mês
  const cardTxs = b.cards.flatMap((c) => personalTxs(data, c.st.period, rl).filter((t) => t.st.id === c.st.id).map((t) => t.tx));
  const onCardState = (bill: (typeof b.rows)[number]['bill']) => {
    const hit = cardTxs.filter((t) => billMatches(bill, t));
    if (hit.length) return `${badge('good', 'achada na fatura')}<div class="muted small">${hit.map((t) => `${dateShort(t.date)} ${esc(t.desc)} ${brl(t.amount)}`).join('; ')} · já soma na fatura</div>`;
    if (b.cards.length) return `${badge('warn', 'não achei na fatura')}<div class="muted small">deveria vir na fatura deste mês; não soma de novo aqui. Confira o “Trecho no extrato” (ex.: nome da loja) em Contas cadastradas.</div>`;
    return `${badge('muted', 'vem na fatura do cartão')}<div class="muted small">a fatura que vence neste mês ainda não foi importada; o valor entra junto com ela</div>`;
  };
  // tudo pelo vencimento; sem dia vai para o fim
  const rows = [
    ...b.rows.map((r) => ({
      due: r.dueDate ?? '9999',
      html: `<tr><td><div class="desc">${esc(r.bill.name)}</div>${r.bill.onCard ? '' : ''}${r.txs.length ? `<div class="muted small">${r.txs.map((t) => `${dateShort(t.date)} ${esc(t.desc)} ${brl(t.amount)}`).join('; ')}</div>` : ''}</td>
      <td data-label="Vence">${r.dueDate ? dateBR(r.dueDate) : '—'}${rolled(month, r.bill, r.dueDate)}</td><td class="num right" data-label="Previsto">${brl(r.expected.value)}${r.bill.variable ? `<div class="muted small" title="${esc(r.expected.history.map((h) => `${monthLabel(h.period)}: ${brl(h.value)}`).join('\n'))}">${r.expected.history.length ? `varia · média de ${plural(r.expected.history.length, 'mês', 'meses')}` : 'varia · sem histórico ainda'}</div>${r.state === 'paga' && r.paid > 0 && Math.abs(r.paid - r.expected.value) >= 100 ? `<div class="small ${r.paid > r.expected.value ? 'lvl-text lvl-warn' : 'muted'}">${r.paid > r.expected.value ? `${brl(r.paid - r.expected.value)} acima` : `${brl(r.expected.value - r.paid)} abaixo`} ${r.expected.history.length ? 'da média' : 'do previsto'}</div>` : ''}` : ''}</td><td class="num right" data-label="Pago">${r.state !== 'paga' ? (r.paid ? `— <div class="muted small">o extrato mostra ${brl(r.paid)}, mas você marcou como não paga</div>` : '—') : r.paid ? brl(r.paid) : `${brl(r.value)} <span class="muted small">(sem lançamento)</span>`}</td>
      <td class="bill-state-cell">${r.bill.onCard ? onCardState(r.bill) : `<div class="bill-state">${billBadge(r.state, !!r.bill.created && month < r.bill.created)}${r.manual ? ' <span class="muted small">(marcado)</span>' : ''}</div>${markBtn(r)}`}</td></tr>`,
    })),
    ...b.cards.map((c) => ({
      due: c.dueDate,
      html: `<tr><td><div class="desc">Fatura do cartão${cardOwner(data, c.st)}</div><div class="muted small">compras de ${monthLabel(c.st.period)}${isOpenFatura(c.st, today()) ? ` · <b>aberta</b>: parcial, compras até ${c.st.endDate ? dateShort(c.st.endDate) : '?'}` : c.estimated ? ' · valor estimado' : ''}</div></td>
      <td data-label="Vence">${dateBR(c.dueDate)}</td><td class="num right" data-label="Previsto">${brl(c.due)}</td><td class="num right" data-label="Pago">${c.paid ? brl(c.paid) : '—'}</td><td class="bill-state-cell"><div class="bill-state">${badge(STATE_BADGE[c.state], STATE_TEXT_BILL[c.state])}${c.manual ? ' <span class="muted small">(marcado)</span>' : ''}</div>${cardMarkBtn(c)}</td></tr>`,
    })),
  ]
    .sort((x, y) => (x.due < y.due ? -1 : x.due > y.due ? 1 : 0))
    .map((x) => x.html);
  const inc = houseView(data, month, rl).income;
  const lateBefore = Array.from({ length: 6 }, (_, k) => addMonths(month, -(k + 1)))
    .map((m) => {
      const v = billsView(data, m, today(), rl);
      const late = [...v.rows.filter((r) => !r.bill.onCard && (r.state === 'atrasada' || (r.state === 'sem extrato' && !(r.bill.created && m < r.bill.created)))), ...v.cards.filter((c) => c.state === 'atrasada')];
      return { m, n: late.length };
    })
    // só meses que já têm documentos (antes do primeiro, não dá para saber o que foi pago)
    .filter((x) => x.n && data.statements.some((st) => st.period <= x.m));
  const strip = `<div class="grid kpis">
    <div class="card kpi"><div class="kpi-label">Falta pagar em ${monthLabel(month)}</div><div class="kpi-value num">${brl(Math.max(0, b.open))}</div><div class="kpi-sub">${brl(b.paid)} pagos de ${brl(b.total)}</div></div>
    <div class="card kpi"><div class="kpi-label">Renda do mês</div><div class="kpi-value num">${brl(inc.total)}</div><div class="kpi-sub">${inc.pending ? `${brl(inc.pending)} ainda não caiu` : 'tudo recebido'} · <button class="btn small" data-action="tab" data-value="renda">Ver renda</button></div></div>
    <div class="card kpi"><div class="kpi-label">Sobra depois das contas</div><div class="kpi-value num">${brl(inc.total - b.total)}</div><div class="kpi-sub">renda − contas e faturas do mês (sem guardar nem pessoal: isso fica na <button class="btn small" data-action="tab" data-value="plano">Divisão</button>)</div></div>
  </div>
  ${lateBefore.length ? callout('warn', `Contas de meses anteriores sem pagamento encontrado: ${lateBefore.map((x) => `<button class="btn small" data-action="month" data-value="${x.m}">${monthLabel(x.m)} (${x.n})</button>`).join(' ')}`) : ''}`;
  const paidPct = b.total > 0 ? Math.min(100, (b.paid / b.total) * 100) : 0;
  const payBar = b.total > 0 ? `<div class="paybar" role="img" aria-label="${brl(b.paid)} pagos de ${brl(b.total)}"><span class="paid" style="width:${paidPct.toFixed(1)}%" data-tip="Pago: ${brl(b.paid)}"></span><span class="open" style="width:${(100 - paidPct).toFixed(1)}%" data-tip="Falta pagar: ${brl(Math.max(0, b.open))}"></span></div><div class="legend"><span class="lg"><span class="sw" style="background:var(--good)"></span>Pago ${brl(b.paid)}</span><span class="lg"><span class="sw open-sw"></span>Falta ${brl(Math.max(0, b.open))}</span></div>` : '';
  const monthCard = `<section class="card"><header><h2>Vencem em ${monthLabel(month)}</h2><span class="sub"><b class="num">${brl(b.paid)}</b> pagos de <b class="num">${brl(b.total)}</b>${b.open > 0 ? ` · falta ${brl(b.open)}` : ''}</span></header>
    ${payBar}
    ${rows.length ? `<div class="table-wrap"><table class="data house-bills"><thead><tr><th>Conta</th><th>Vence</th><th class="right">Previsto</th><th class="right">Pago</th><th>Situação</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>` : '<p class="muted">Nada vence neste mês.</p>'}
    ${b.missingCard ? callout('warn', `A fatura do cartão que vence em ${monthLabel(month)} (compras de ${monthLabel(addMonths(month, -1))}) ainda não foi importada, por isso não está nas contas deste mês. <button class="btn small primary" data-action="import">Importar</button>`) : ''}
    <p class="note">A fatura do cartão entra no mês em que vence: as compras de um mês saem do salário do mês seguinte.</p></section>`;
  const sug = suggestBills(data, houseView(data, month, rl)).slice(0, 12);
  const sugCard = sug.length
    ? `<section class="card"><header><h2>Gastos fixos que podem virar conta</h2><span class="sub">compras de ${monthLabel(month)}</span></header><ul class="list">${sug
        .map(
          (s) => `<li class="rcv-person"><span>${esc(s.name)} <span class="muted">· dia ${s.day}</span></span><span class="row-actions"><span class="num">${brl(s.amount)}</span><button class="btn small" data-action="bill-from" data-key="${esc(s.key)}" data-name="${esc(s.name)}" data-amount="${s.amount}" data-day="${s.day}"${s.card ? ' data-card="1"' : ''}>Virar conta</button></span></li>`,
        )
        .join('')}</ul></section>`
    : '';
  return `${head}<div class="stack">${strip}${monthCard}${sugCard}${setup}</div>`;
}

/** Resumo de uma linha na Divisão; a configuração em si fica em Família. */
function cfgSummary(data: AppData): string {
  const house = houseOf(data);
  const names = (ids: string[] | undefined) => (ids ?? []).map((id) => personName(data, id)).filter(Boolean).join(', ') || 'ninguém';
  if ((data.people ?? []).length < 2 && !(house.houseAccounts ?? []).length) return `<p class="note">De quem é o cartão da casa e o que é pessoal: <button class="btn small" data-action="tab" data-value="familia">configurar em Família</button>.</p>`;
  return `<p class="note">Cartão/conta da casa: <b>${esc(names(house.houseAccounts))}</b> · dinheiro pessoal no cartão da casa: <b>${esc(names(house.personalOnCard))}</b>${house.cardExtra ? ` · outros gastos no cartão: <b>${brl(house.cardExtra)}</b>` : ''}. <button class="btn small" data-action="tab" data-value="familia">Mudar em Família</button></p>`;
}

/** Configuração do dinheiro da casa × pessoal (mostrada em Família). */
export function houseMoneyConfig(data: AppData): string {
  const house = houseOf(data);
  const people = data.people ?? [];
  if (!people.length) return '';
  const ha = new Set(house.houseAccounts ?? []);
  const accounts = people.length
    ? `<div class="menu-toggles">${people.map((x) => `<label class="check"><input type="checkbox" data-action="house-account" data-value="${esc(x.id)}"${ha.has(x.id) ? ' checked' : ''}> ${esc(x.name)}</label>`).join('')}</div>`
    : '';
  const allCats = [...new Set([...house.areas.flatMap((a) => a.categories)])].filter((c) => !['Encargos e IOF', 'A classificar', 'Estorno', 'Pessoas'].includes(c)).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const onCard = new Set(house.personalOnCard ?? []);
  const cardPeople = people.length
    ? `<div class="menu-toggles">${people.map((x) => `<label class="check"><input type="checkbox" data-action="personal-on-card" data-value="${esc(x.id)}"${onCard.has(x.id) ? ' checked' : ''}> ${esc(x.name)}</label>`).join('')}</div>`
    : '';
  const catBoxes = house.areas.some((a) => a.personal)
    ? `<p class="muted small">São as categorias das áreas marcadas como <b>dinheiro de cada um</b> (${esc(personalCats(house).join(', ') || 'nenhuma')}). Mude em <button class="btn small" data-action="tab" data-value="areas">Áreas</button>.</p>`
    : `<div class="menu-toggles">${allCats.map((c) => `<label class="check"><input type="checkbox" data-action="personal-cat" data-value="${esc(c)}"${personalCats(house).includes(c) ? ' checked' : ''}> ${esc(c)}</label>`).join('')}</div>`;
  return `<section class="card" id="house-money"><header><h2>Dinheiro da casa e pessoal</h2><span class="sub">usado na Divisão do salário, no teto do cartão e no resumo de cada fatura</span></header>
      <h3 class="sub-h">Cartões e contas da casa</h3><p class="muted small">De quem são o cartão e a conta que pagam o mercado e as contas. Gasto pessoal nesses documentos é “pago pela casa”.</p>${accounts}
      <h3 class="sub-h">Quem gasta o dinheiro pessoal no cartão da casa</h3><p class="muted small">Marcada: o dinheiro pessoal dela entra no teto do cartão da casa, e o que ela gastar no cartão da casa sai do depósito dela. Desmarcada: ela recebe o depósito e paga com o dinheiro dela (débito, cartão próprio).</p>${cardPeople}
      <label class="small">Outros gastos da casa no cartão por mês (mercado, farmácia…) <input type="text" class="num right" inputmode="decimal" data-action="card-extra" value="${house.cardExtra ? money(house.cardExtra) : ''}" placeholder="0,00" style="width:8em"></label>
      <h3 class="sub-h">Categorias pessoais</h3><p class="muted small">O que entra no dinheiro de cada um. O resto é gasto da casa. Gasto pessoal feito no cartão ou na conta da casa é descontado do depósito da pessoa (a casa já paga na fatura).</p>${catBoxes}
  </section>`;
}

// ---------------------------------------------------------------------------
// Divisão do salário
// ---------------------------------------------------------------------------


/** Despesas aleatórias do mês: quanto sobrou e para onde vai (investimento ou mês seguinte). */
function bufferBox(data: AppData, month: string, sv: ReturnType<typeof splitView>): string {
  const b = bufferView(data, month, rules(data));
  if (!b || !sv.people.length) return '';
  const name = esc(houseOf(data).areas.find((a) => a.id === OTHER_AREA)?.name ?? BUFFER_NAME);
  const running = month >= today().slice(0, 7);
  const sel = `<label class="small">O que fazer com a sobra <select data-action="buffer-choice" data-value="${esc(month)}"><option value="investir"${b.choice === 'investir' ? ' selected' : ''}>vai para investimento</option><option value="acumular"${b.choice === 'acumular' ? ' selected' : ''}>fica para o mês seguinte</option></select></label>`;
  const head = `Separado ${brl(b.budget)}${b.carry ? ` + ${brl(b.carry)} que sobrou de antes` : ''} · gasto <b class="num">${brl(b.real)}</b>`;
  const body =
    b.left > 0
      ? `${head} · ${badge('good', `sobra ${brl(b.left)}`)}<div class="buffer-choice">${sel}</div><p class="muted small">${b.choice === 'investir' ? `${brl(b.left)} entram no investimento do mês.` : `${brl(b.left)} somam às despesas aleatórias de ${monthLabel(addMonths(month, 1))}.`}${running ? ' O mês ainda não acabou: a sobra pode mudar.' : ''}</p>`
      : `${head} · ${badge(b.left < 0 ? 'bad' : '', b.left < 0 ? `passou ${brl(-b.left)}` : 'usado todo')}${b.left < 0 ? '<p class="muted small">O que passou sai do que ia para investimento ou do livre do mês.</p>' : ''}`;
  return `<div class="buffer-box"><h3 class="sub-h"><span class="dot" style="background:${areaColor(houseOf(data).areas, OTHER_AREA)}"></span> ${name} em ${monthLabel(month)}</h3><p class="small">${body}</p></div>`;
}

/** Quanto ainda dá para passar no cartão no mês (teto − compras do mês nos cartões da casa). */
function cardRoomCard(data: AppData, month: string): string {
  const c = cardRoom(data, month, today(), rules(data));
  if (!c) return '';
  const usedPct = c.ceiling > 0 ? Math.min(100, (c.used / c.ceiling) * 100) : 0;
  const over = c.left < 0;
  const bar = `<div class="paybar" role="img" aria-label="${brl(c.used)} de ${brl(c.ceiling)}"><span class="${over ? 'over' : 'used'}" style="width:${usedPct.toFixed(1)}%" data-tip="Já passou: ${brl(c.used)}"></span><span class="open" style="width:${(100 - usedPct).toFixed(1)}%" data-tip="Ainda dá: ${brl(Math.max(0, c.left))}"></span></div>`;
  const row = (label: string, value: string) => `<li class="cr-row"><span class="cr-label">${label}</span><span class="cr-value num">${value}</span></li>`;
  const ppl =
    c.people.length || c.pending.length
      ? `<ul class="list cr-list">${c.people
          .map((p) => row(`Pessoal de ${esc(p.name)}`, `${brl(p.used)} de ${brl(p.budget)}${p.used > p.budget ? ` ${badge('bad', `passou ${brl(p.used - p.budget)}`)}` : ` <span class="muted small">· ainda ${brl(p.budget - p.used)}</span>`}`))
          .join('')}${c.pending.map((b) => row(`${esc(b.name)} <span class="muted small">(vem no cartão, ainda não caiu: já reservado)</span>`, brl(b.value))).join('')}</ul>`
      : '';
  const note = c.partial
    ? `<p class="muted small">${c.until ? `Compras até ${dateShort(c.until)}.` : 'A fatura deste mês ainda não foi importada.'} Para atualizar, exporte a fatura aberta (OFX ou CSV) no app do Nubank e importe aqui. <button class="btn small" data-action="import">Importar</button></p>`
    : '';
  return `<section class="card card-room"><header><h2>${over ? 'Passou do limite do cartão' : 'Ainda dá para passar no cartão'}</h2><span class="sub">compras de ${monthLabel(month)} · a fatura vence em ${monthLabel(addMonths(month, 1))}</span></header>
    <div class="cr-big num ${over ? 'lvl-text lvl-bad' : ''}">${brl(Math.abs(c.left))}${over ? ' acima' : ''}</div>
    <div class="muted small">já passou ${brl(c.used)} de ${brl(c.ceiling)}${c.noted ? ` · ${brl(c.noted)} anotado à mão, ainda não está na fatura` : ''}</div>
    ${bar}${ppl}${note}
    ${howTo('O limite é o teto do cartão: as contas que vêm no cartão, os gastos da casa no cartão (mercado, farmácia) e o dinheiro pessoal de quem gasta no cartão da casa. Esse dinheiro precisa ficar no saldo até a fatura fechar: gastar a mesma sobra no débito e no cartão é gastar duas vezes. Para o saldo baixar junto com o cartão, dá para antecipar o pagamento da fatura aberta com o saldo, por exemplo uma vez por semana.')}
  </section>`;
}

/** Ordem do dia do salário: o que sai primeiro e o que fica. */
function salaryDayCard(data: AppData, month: string): string {
  const sd = salaryDay(data, month, today(), rules(data));
  if (!sd.steps.length) return '';
  const done = sd.steps.filter((x) => x.ok).length;
  const items = sd.steps
    .map((x, i) => {
      const val = x.key === 'reserva' ? brl(x.expected) : x.done > 0 && !x.ok ? `${brl(x.done)} de ${brl(x.expected)}` : brl(x.expected);
      const auto = x.ok && !x.manual ? ' <span class="badge good">feito pelo extrato</span>' : '';
      return `<li class="sd-step${x.ok ? ' ok' : ''}"><label class="check"><input type="checkbox" data-action="salary-mark" data-key="${esc(x.key)}" data-value="${esc(month)}"${x.ok ? ' checked' : ''}${x.ok && !x.manual ? ' disabled' : ''}> <span><b>${i + 1}. ${esc(x.label)}</b>${auto}<div class="muted small">${esc(x.hint)}</div></span></label><span class="num">${val}</span></li>`;
    })
    .join('');
  return `<section class="card salary-day"><header><h2>Dia do salário · ${monthLabel(month)}</h2><span class="sub">${done} de ${sd.steps.length} feitos</span></header>
    <ol class="list sd-list">${items}</ol>
    ${sd.steps.some((x) => x.key === 'investir') ? '' : '<p class="muted small">Sem % de Investimento na divisão: o passo de investir aparece quando a linha Investimento tiver uma %.</p>'}
    <label class="small">Investir <select data-action="invest-when"><option value="inicio"${sd.investWhen === 'inicio' ? ' selected' : ''}>primeiro, assim que o salário cai</option><option value="fim"${sd.investWhen === 'fim' ? ' selected' : ''}>no fim do mês, depois das contas</option></select></label>
    ${howTo('Os passos ficam “feitos” sozinhos quando o extrato da conta da casa mostra o Pix ou o pagamento; dá para marcar à mão. Investir primeiro garante o guardado. O imposto (IR) só é cobrado sobre o rendimento e no resgate; o risco de investir no começo é precisar resgatar antes de 30 dias, que tem IOF sobre o rendimento. Se o mês costuma apertar, escolha “no fim do mês”. Pix para a caixinha de alguém da casa: marque como investimento no quadro Saldo família.')}
  </section>`;
}

/** Saldo família: quem colocou quanto, para onde saiu e a conferência do saldo. */
function familyCard(data: AppData, month: string): string {
  const f = familyFlow(data, month, rules(data));
  if (!f.docs.length || (!f.inPeople.length && !f.toPeople.length)) return '';
  const kinds = houseOf(data).transferKind ?? {};
  const ins = f.inPeople
    .map((p) => `<li class="rcv-person"><span>${esc(p.name)} <span class="muted small">· ${Math.round(p.share * 100)}% do que as pessoas colocaram${p.byIncome !== undefined ? `; pela renda seria ${Math.round(p.byIncome * 100)}%` : ''}</span></span><span class="num">${brl(p.value)}</span></li>`)
    .join('');
  const outs = [
    ['Fatura do cartão', f.outCard],
    ['Contas e gastos', f.outSpend],
    ['Investimento (aplicações)', f.outInvest],
  ]
    .filter(([, v]) => (v as number) > 0)
    .map(([l, v]) => `<li class="rcv-person"><span>${l}</span><span class="num">${brl(v as number)}</span></li>`)
    .join('');
  const toP = f.toPeople
    .map((o) => {
      const lines = o.txs
        .map((t) =>
          t.internal
            ? `<li class="rcv-person small"><span>${dateShort(t.date)} · Pix ${brl(t.amount)}</span><select data-action="transfer-kind" data-key="${esc(t.id)}" aria-label="O que foi este Pix"><option value="deposito"${kinds[t.id] !== 'investimento' ? ' selected' : ''}>depósito do pessoal</option><option value="investimento"${kinds[t.id] === 'investimento' ? ' selected' : ''}>investimento (caixinha)</option></select></li>`
            : `<li class="rcv-person small"><span>${dateShort(t.date)} · gasto pelo app dela</span><span class="num">${brl(t.amount)}</span></li>`,
        )
        .join('');
      return `<li><details><summary class="rcv-person"><span>Para ${esc(o.name)}${o.app ? ` <span class="muted small">· ${brl(o.app)} gastos pelo app dela</span>` : ''}${o.invest ? ` <span class="muted small">· ${brl(o.invest)} investimento</span>` : ''}</span><span class="num">${brl(o.sent + o.app)}</span></summary><ul class="list">${lines}</ul></details></li>`;
    })
    .join('');
  const bc = balanceCheck(data, today(), rules(data));
  const check = bc
    ? bc.shared && Math.abs(bc.balance) < 10000
      ? `<p class="muted small">Saldo no último extrato importado (${dateBR(bc.date)}): ${brl(bc.balance)}. O banco puxa da conta de cada um na hora de pagar, então o saldo desta conta fica perto de zero${bc.need ? `: confira se as contas de vocês têm ${brl(bc.need)} (fatura aberta ${brl(bc.openCard)} + contas a pagar ${brl(bc.openBills)})` : ''}.</p>`
      : callout(bc.balance >= bc.need ? 'good' : 'warn', `Saldo no último extrato importado (${dateBR(bc.date)}): <b>${brl(bc.balance)}</b>. Precisa ter <b>${brl(bc.need)}</b> (fatura aberta ${brl(bc.openCard)} + contas a pagar ${brl(bc.openBills)}): ${bc.balance >= bc.need ? `sobram ${brl(bc.balance - bc.need)}` : `faltam ${brl(bc.need - bc.balance)}: parte do dinheiro da fatura já foi gasta`}.`)
    : '';
  return `<section class="card family-flow"><header><h2>Saldo família em ${monthLabel(month)}</h2><span class="sub">extrato da conta da casa: entrou ${brl(f.inTotal)} · saiu ${brl(f.outTotal)}</span></header>
    <div class="grid two"><div><h3 class="sub-h">Quem colocou</h3><ul class="list">${ins || '<li class="muted small">Nenhuma entrada das pessoas da casa.</li>'}${f.inOutside ? `<li class="rcv-person"><span>Pix e créditos de fora</span><span class="num">${brl(f.inOutside)}</span></li>` : ''}</ul></div>
    <div><h3 class="sub-h">Para onde saiu</h3><ul class="list">${outs}${toP}</ul></div></div>
    ${check}
    ${f.maybe.length ? callout('info', `${f.maybe.map((m) => `Pix ${m.incoming ? 'de' : 'para'} <b>${esc(m.name)}</b> (${brl(m.value)})`).join(', ')} ${f.maybe.length === 1 ? 'parece ser' : 'parecem ser'} de alguém da casa, mas a pessoa está cadastrada só com o primeiro nome e o app não arrisca. Coloque o nome completo (ou o nome como aparece no banco) em <button class="btn small" data-action="tab" data-value="familia">Família</button>: aí o que sai vira depósito do pessoal (ou investimento) em vez de gasto, e o que entra conta como o que a pessoa colocou.`) : ''}
    ${howTo(`${f.shared ? 'Esta conta usa o saldo compartilhado: o banco puxa a parte de cada um na hora de cada pagamento (“Movimento automático”). ' : ''}Transferências entre vocês não são renda nem gasto. O que alguém paga pelo app dele com o saldo família aparece aqui só como valor (a loja fica no extrato da pessoa) e conta como gasto pessoal dela. Pix para alguém da casa conta como depósito do pessoal; se foi para a caixinha dela, marque “investimento” e ele entra no guardado.`)}
  </section>`;
}

/** Quem ainda está com as áreas antigas: oferece juntar em 4. */
function mergeNote(house: ReturnType<typeof houseOf>): string {
  if (!needsMerge(house)) return '';
  return callout('info', `Vocês estão com ${house.areas.length} áreas. Dá para juntar em 4 grandes áreas, como na planilha: <b>Casa</b>, <b>Lazer</b> (de cada um), <b>${esc(BUFFER_NAME)}</b> e <b>${SAVE_NAME}</b>. As categorias viram as subáreas, as % somam e nenhum lançamento muda. <button class="btn small" data-action="areas-merge">Juntar em 4 áreas</button>`);
}

/** arredonda para cima, em R$ 10 (sugestão de combinado) */
const roundTen = (c: number) => Math.ceil(c / 1000) * 1000;
/** Explicação recolhida: “Como funciona”, aberta só quando a pessoa quer ler. */
/** bloco secundário que abre com um toque */
const fold = (title: string, sub: string, html: string) =>
  `<details class="fold"><summary><span class="fold-t">${title}</span><span class="fold-s">${sub}</span></summary><div class="fold-body">${html}</div></details>`;

/** Fechamento do mês: quanto sobrou em cada área, o que fazer com a sobra e o que falta conferir. */
export function renderClose(host: HouseHost): string {
  const data = host.data();
  const month = host.month();
  const house = houseOf(data);
  const head = `<div class="page-head"><div><h1>Fechamento${month ? ` de ${monthLabel(month)}` : ''}</h1><div class="meta">No fim do mês: confira o que falta, veja o que cada área gastou contra o que foi separado, decida a sobra e feche. O mês fechado guarda os números daquele dia.</div></div>${month ? host.monthPicker() : ''}</div>`;
  if (!month) return `${head}<div class="stack"><section class="card"><p class="muted">Importe as faturas e extratos ou anote os gastos para fechar um mês.</p></section></div>`;
  const rl = rules(data);
  const sv = splitView(data, month, rl);
  const p = planView(data, month, today(), rl);
  // o que falta conferir antes de dar o mês por fechado
  const checks: string[] = [];
  const hasFatura = data.statements.some((s) => s.kind === 'fatura' && s.period === month && s.source !== 'manual');
  const hasExtrato = data.statements.some((s) => s.kind === 'extrato' && s.period === month && s.source !== 'manual');
  if (data.statements.some((s) => s.kind === 'fatura') && !hasFatura) checks.push(`Falta a fatura com as compras de ${monthLabel(month)}: sem ela o gasto do cartão fica de fora.`);
  else if (data.statements.some((s) => s.kind === 'fatura' && s.period === month && isOpenFatura(s, today()))) checks.push(`A fatura de ${monthLabel(month)} ainda está aberta: o gasto do cartão é parcial.`);
  if (data.statements.some((s) => s.kind === 'extrato') && !hasExtrato) checks.push(`Falta o extrato da conta de ${monthLabel(month)}.`);
  const unpaid = p.bills.rows.filter((r) => r.state !== 'paga' && !r.bill.onCard);
  if (unpaid.length) checks.push(`${plural(unpaid.length, 'conta')} sem pagamento achado: ${unpaid.map((r) => esc(r.bill.name)).join(', ')}. <button class="btn small" data-action="tab" data-value="contas">Conferir</button>`);
  const steps = salaryDay(data, month, today(), rl).steps.filter((x) => !x.ok && x.key !== 'reserva');
  if (steps.length) checks.push(`Dia do salário: ${steps.map((x) => esc(x.label)).join(', ')} ainda sem marcar.`);
  const unc = hasPeriod(data, month) ? monthView(data, month, rl).unclassified : 0;
  if (unc) checks.push(`${brl(unc)} em lançamentos sem categoria: entram em ${esc(BUFFER_NAME)}. <button class="btn small" data-action="tab" data-value="transacoes">Classificar</button>`);

  const live = closeSnapshot(data, month, today(), rl, checks.length);
  const closed = closedOf(data, month);
  const shown = closed ?? live;
  const prevMonth = addMonths(month, -1);
  const prev = closedOf(data, prevMonth) ?? (hasPeriod(data, prevMonth) ? closeSnapshot(data, prevMonth, today(), rl) : undefined);
  const rows = shown.areas
    .map((l) => {
      const real = l.real;
      const left = l.planned ? l.planned - real : undefined;
      const pv = prev?.areas.find((x) => x.id === l.id)?.real;
      const trend = pv !== undefined && pv > 0 ? (real > pv * 1.1 ? `<span class="lvl-text lvl-warn small">▲ ${brl(real - pv)}</span>` : real < pv * 0.9 ? `<span class="lvl-text lvl-good small">▼ ${brl(pv - real)}</span>` : '<span class="muted small">igual</span>') : '';
      return `<tr><td><b><span class="dot" style="background:${areaColor(house.areas, l.id)}"></span> ${esc(l.name)}</b></td><td class="num right">${l.planned ? brl(l.planned) : '—'}</td><td class="num right">${brl(real)}</td><td class="num right">${left !== undefined ? badge(left >= 0 ? 'good' : 'bad', `${left >= 0 ? 'sobrou' : 'passou'} ${brl(Math.abs(left))}`) : '—'}</td><td class="num right">${pv !== undefined ? `${brl(pv)} ${trend}` : '—'}</td></tr>`;
    })
    .join('');
  const table = shown.areas.length
    ? `<div class="table-wrap"><table class="data close-areas"><thead><tr><th>Área</th><th class="right">Separado</th><th class="right">Gastou</th><th class="right">Resultado</th><th class="right" data-label="${esc(monthLabel(prevMonth))}">Mês anterior</th></tr></thead><tbody>${rows}</tbody>
      <tfoot><tr><td><b>Total</b></td><td class="num right">${brl(shown.planned)}</td><td class="num right"><b>${brl(shown.spent)}</b></td><td class="num right">${badge(shown.planned - shown.spent >= 0 ? 'good' : 'bad', `${shown.planned - shown.spent >= 0 ? 'sobrou' : 'passou'} ${brl(Math.abs(shown.planned - shown.spent))}`)}</td><td></td></tr></tfoot></table></div>`
    : '<p class="muted">Sem % nas áreas ainda: defina na Divisão do salário.</p>';
  const next = addMonths(month, 1);
  const kpis = `<div class="grid kpis">
      <div class="card kpi"><div class="kpi-label">Renda</div><div class="kpi-value num">${brl(shown.income)}</div><div class="kpi-sub">${!closed && p.income.pending ? `${brl(p.income.pending)} ainda previsto` : 'do mês'}</div></div>
      <div class="card kpi"><div class="kpi-label">Gasto nas áreas</div><div class="kpi-value num">${brl(shown.spent)}</div><div class="kpi-sub">separado ${brl(shown.planned)}</div></div>
      <div class="card kpi"><div class="kpi-label">${esc(SAVE_NAME)}</div><div class="kpi-value num">${brl(shown.saved)}</div><div class="kpi-sub">${shown.saveGoal ? `meta ${brl(shown.saveGoal)}${shown.saved >= shown.saveGoal ? ' · ✓ cumprida' : ` · faltaram ${brl(shown.saveGoal - shown.saved)}`}` : 'sem meta'}</div></div>
    </div>`;
  const bufName = esc(house.areas.find((a) => a.id === OTHER_AREA)?.name ?? BUFFER_NAME);
  let body: string;
  if (closed) {
    const changes = closeChanges(closed, live);
    const status = callout(
      'good',
      `<b>${monthLabel(month)} fechado em ${dateBR(closed.at)}.</b> Os números abaixo são os daquele dia${closed.pending ? ` (ficaram ${plural(closed.pending, 'conferência pendente', 'conferências pendentes')})` : ''}. <button class="link-btn" data-action="month-reopen" data-value="${esc(month)}">Reabrir</button>`,
    );
    const changed = changes.length
      ? callout('warn', `Depois do fechamento os números mudaram (chegou documento ou lançamento novo): ${changes.map((c) => `${c.label} era ${brl(c.before)}, agora ${brl(c.after)}`).join('; ')}. <button class="btn small" data-action="month-close" data-value="${esc(month)}">Atualizar o fechamento</button>`)
      : '';
    const passed = closed.areas.filter((a) => a.planned && a.real > a.planned);
    const lessons: string[] = [];
    for (const a of passed) lessons.push(`<b>${esc(a.name)}</b> passou ${brl(a.real - a.planned)} do separado. Se for o normal, aumente a % dela na Divisão de ${monthLabel(next)}.`);
    if (closed.saveGoal && closed.saved < closed.saveGoal) lessons.push(`O investimento ficou ${brl(closed.saveGoal - closed.saved)} abaixo da meta.`);
    if (closed.bufferLeft !== undefined && closed.bufferLeft > 0) lessons.push(`A sobra de ${bufName} (${brl(closed.bufferLeft)}) ${closed.buffer === 'acumular' ? `soma às de ${monthLabel(next)}` : 'vai para o investimento'}.`);
    if (!lessons.length) lessons.push('Todas as áreas ficaram dentro do separado. Pode repetir a divisão.');
    body = `${status}${changed}${kpis}
    <section class="card"><header><h2>Cada área no mês</h2><span class="sub">separado pela % × o que foi gasto (mês da compra)</span></header>${table}</section>
    <section class="card"><header><h2>Para ${monthLabel(next)}</h2><span class="sub">o que este mês ensina</span></header><ul class="close-checks">${lessons.map((x) => `<li>${x}</li>`).join('')}</ul>
      <p><button class="btn primary" data-action="goto" data-tab="plano" data-value="${next}">Planejar ${monthLabel(next)}</button></p></section>`;
  } else {
    const checksHtml = checks.length
      ? `<ul class="close-checks">${checks.map((c) => `<li>${c}</li>`).join('')}</ul><p class="muted small">Dá para fechar assim mesmo: se um documento chegar depois, o app avisa e você atualiza o fechamento.</p>`
      : '<p class="hj-ok">Tudo conferido: o mês pode ser fechado.</p>';
    const running = month >= today().slice(0, 7);
    const partial = (data.statements.some((s) => s.kind === 'fatura') && !hasFatura) || (data.statements.some((s) => s.kind === 'extrato') && !hasExtrato);
    body = `${partial ? callout('warn', `Sem todos os documentos de ${monthLabel(month)}, o gasto abaixo é só o que já foi importado ou anotado: o “sobrou” fica maior do que o real.`) : ''}${kpis}
    <section class="card"><header><h2>1. Antes de fechar</h2><span class="sub">o que ainda pode mudar os números</span></header>${checksHtml}</section>
    <section class="card"><header><h2>2. Cada área no mês</h2><span class="sub">separado pela % × o que foi gasto (mês da compra)</span></header>${table}${bufferBox(data, month, sv)}</section>
    <section class="card close-go"><header><h2>3. Fechar ${monthLabel(month)}</h2></header>
      <p class="muted small">Fechar guarda os números de hoje (renda, gasto por área, investimento e o destino da sobra) para comparar com os próximos meses.${running ? ' O mês ainda não acabou: o normal é fechar nos primeiros dias do mês seguinte.' : ''}</p>
      <p><button class="btn primary" data-action="month-close" data-value="${esc(month)}"${checks.length ? ` data-pending="${checks.length}"` : ''}>Fechar ${monthLabel(month)}</button></p></section>`;
  }
  const history = Object.entries(house.closed ?? {})
    .filter(([k]) => k !== month)
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .slice(0, 12)
    .map(([k, c]) => `<li class="rcv-person"><button class="link-btn" data-action="goto" data-tab="fechamento" data-value="${esc(k)}">${monthLabel(k)}</button><span class="small">gasto ${brl(c.spent)} de ${brl(c.planned)} · ${badge(c.planned - c.spent >= 0 ? 'good' : 'bad', `${c.planned - c.spent >= 0 ? 'sobrou' : 'passou'} ${brl(Math.abs(c.planned - c.spent))}`)}</span></li>`)
    .join('');
  return `${head}<div class="stack">${body}
    ${history ? `<section class="card"><header><h2>Meses fechados</h2></header><ul class="list">${history}</ul></section>` : ''}
  </div>`;
}

/** Saldo família numa tela própria (Análise). */
export function renderFamilyMoney(host: HouseHost): string {
  const data = host.data();
  const month = host.month();
  const head = `<div class="page-head"><div><h1>Entradas e saídas da conta</h1><div class="meta">O extrato da conta da casa: quem colocou dinheiro, para onde saiu e se o saldo cobre a fatura e as contas. Quanto precisa ficar no saldo hoje está no card Saldo família, no Hoje.</div></div>${month ? host.monthPicker() : ''}</div>`;
  const card = month ? familyCard(data, month) : '';
  const hasExtrato = !!month && data.statements.some((s) => s.kind === 'extrato' && s.period === month && s.source !== 'manual');
  if (!card && hasExtrato)
    return `${head}<div class="stack"><section class="card"><p>O extrato de ${monthLabel(month!)} não mostra dinheiro entrando de pessoas da casa nem saindo para elas.</p><p class="muted">Para o app reconhecer, cada pessoa precisa estar com o nome como aparece no banco, e o extrato precisa ser marcado como da conta da casa. <button class="btn small" data-action="tab" data-value="familia">Conferir em Família</button></p></section></div>`;
  return `${head}<div class="stack">${card || `<section class="card"><p class="muted">Importe o extrato da conta da casa (OFX ou PDF do Nubank) para ver quem colocou dinheiro no saldo e para onde ele saiu.</p><p><button class="btn primary" data-action="import">Importar extrato</button></p></section>`}</div>`;
}

const howTo = (html: string) => `<details class="how"><summary>Como funciona</summary><p class="note">${html}</p></details>`;
/** 12.5 → "12,5" */
const fmtPct = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

export function renderPlan(host: HouseHost): string {
  const data = host.data();
  const month = host.month();
  const house = houseOf(data);
  const head = `<div class="page-head"><div><h1>Divisão do salário</h1><div class="meta">A renda do mês paga as contas, depois separa o guardado, e o resto vira o dinheiro de cada um.</div></div>${month ? host.monthPicker() : ''}</div>`;
  if (!month) return `${head}<div class="stack"><section class="card"><h2>Bem-vindo</h2><p><button class="btn primary" data-action="setup-restart">Configurar a casa</button> <span class="muted">pessoas, renda, contas fixas e metas, um passo de cada vez</span></p><p>Ou importe as faturas do cartão e os extratos da conta (PDF, CSV ou OFX do Nubank). Tudo fica só neste aparelho.</p><p><button class="btn" data-action="import">Importar documentos</button></p></section>${firstSteps(data, undefined)}</div>`;
  const pb = painelBlocks(data, month);
  const p = planView(data, month, today(), rules(data));
  const personalPaid = sum(p.bills.rows.filter((r) => r.bill.payer && !r.bill.onCard && r.state === 'paga').map((r) => r.value));
  const step = (label: string, value: number, sub: string, sign = '−') =>
    `<tr><td><b>${label}</b><div class="muted small">${sub}</div></td><td class="num right">${sign} ${brl(value)}</td><td class="num right muted">${ofIncome(value, p.income.total)}</td></tr>`;
  const flow = `<section class="card"><header><h2>Do salário ao livre em ${monthLabel(month)}</h2><span class="sub">renda − contas − guardar − dinheiro pessoal</span></header>
    <div class="table-wrap"><table class="data house-plan"><tbody>
      ${step('Renda do mês', p.income.total, p.income.pending ? `${brl(p.income.pending)} ainda previsto` : 'recebida', '')}
      ${step('Contas da casa', p.bills.total - p.personalBills, `${p.bills.paid - personalPaid ? `${brl(p.bills.paid - personalPaid)} já pagos` : 'nada pago ainda'}${p.bills.open - (p.personalBills - personalPaid) > 0 ? ` · ${brl(p.bills.open - (p.personalBills - personalPaid))} a pagar` : ''}${p.personalBills ? ' · sem as contas pessoais (estão no dinheiro pessoal)' : ''}${p.bills.missingCard ? ' · <b class="lvl-text lvl-warn">falta importar a fatura do cartão que vence neste mês: ela ainda não está aqui</b>' : ' · inclui a fatura que vence no mês'}`)}
      ${step(`${SAVE_NAME} (guardar)`, p.saveGoal, house.saveTarget ? `meta de ${fmtPct(house.saveTarget)}% da renda · guardado de fato: ${brl(p.saved)}` : 'sem meta de guardar: defina em Guardado')}
      ${step('Dinheiro pessoal de cada um', p.personalOut + p.personalBills, p.allowances.length ? `${p.personalBills ? `${brl(p.personalBills)} de contas pessoais (${p.bills.rows.filter((r) => r.bill.payer && !r.bill.onCard).map((r) => `${esc(r.bill.name)}, de ${esc(personName(data, r.bill.payer!))}`).join('; ')}) · ` : ''}depositar ${brl(p.depositTotal)} (${p.allowances.map((a) => `${esc(a.personName)} ${brl(a.deposit)}`).join(' · ')})${p.personalOut > p.depositTotal ? ` · ${brl(p.personalOut - p.depositTotal)} já saiu da conta da casa (débito/Pix)` : ''}${p.allowances.some((a) => a.inBills) ? ` · ${brl(sum(p.allowances.map((a) => a.inBills)))} já está na fatura do cartão da casa (nas contas)` : ''}` : 'nenhum combinado de dinheiro pessoal')}
      <tr><td><b>${p.free >= 0 ? 'Livre' : 'Faltou'}</b><div class="muted small">o que sobra de fato no mês: renda − contas − guardar − dinheiro pessoal${p.allowances.length ? '' : ' (as % das áreas não entram aqui: o gasto delas vem nas contas e na fatura)'}</div></td><td class="num right"><b>${brl(p.free)}</b></td><td class="num right">${badge(p.free >= 0 ? 'good' : 'bad', ofIncome(Math.abs(p.free), p.income.total))}</td></tr>
    </tbody></table></div>
    <p class="note">Quanto guardar por mês e a meta da reserva ficam em <button class="btn small" data-action="tab" data-value="guardado">Guardado</button>.</p>
  </section>`;
  const sv = splitView(data, month, rules(data));
  const buf = bufferView(data, month, rules(data));
  const auto = autoAllowances(data);
  const pctInput = (l: (typeof sv.lines)[number]) =>
    l.id === 'sem-destino'
      ? `<span class="num">${fmtPct(l.pct)}%</span>`
      : `<input type="number" min="0" max="100" step="1" data-action="${l.id === 'guardar' ? 'save-target' : 'area-target'}"${l.area ? ` data-key="${esc(l.area.id)}"` : ''} value="${l.pct ? fmtPct(l.pct) : ''}" placeholder="—" style="width:4.5em" aria-label="% de ${esc(l.name)}"> %`;
  const cell = (l: (typeof sv.lines)[number], i: number) => {
    const real = l.realBy?.[i];
    const sub = real !== undefined && (l.pct || real) ? `<div class="small ${l.pct && real > l.values[i] ? 'lvl-text lvl-warn' : 'muted'}">${l.personal ? 'gastou' : l.id === 'guardar' ? 'guardou' : 'parte no gasto'} ${brl(real)}</div>` : '';
    return `<td class="num right">${l.pct ? brl(l.values[i]) : '—'}${sub}</td>`;
  };
  const splitRows = sv.lines
    .map((l) => {
      const left = l.real !== undefined && l.pct ? l.total - l.real : undefined;
      const kind =
        l.area && l.area.id !== OTHER_AREA
          ? `<select class="small area-kind" data-action="area-personal" data-key="${esc(l.area.id)}" aria-label="De quem é ${esc(l.name)}" title="De cada um: cada pessoa gasta a própria parte desta área (vira o depósito dela). Da casa: a parte de todos paga o gasto da casa."><option value="casa"${l.personal ? '' : ' selected'}>da casa</option><option value="pessoal"${l.personal ? ' selected' : ''}>de cada um</option></select>`
          : l.id === 'guardar'
            ? `<div class="muted small">guardar: vai para a reserva${buf && buf.choice === 'investir' && buf.left > 0 ? ` · + ${brl(buf.left)} que sobrou das despesas aleatórias` : ''}</div>`
            : l.id === OTHER_AREA
              ? '<div class="muted small">imprevistos do mês</div>'
              : l.id === 'sem-destino'
              ? `<div class="muted small">${l.pct < 0 ? 'baixe alguma %: falta renda para isso' : 'a % que ainda não tem destino; no fim do mês ela aparece no Livre'}</div>`
              : '';
      return `<tr${l.id === 'sem-destino' && l.pct >= 0 ? ' class="muted"' : ''}><td><b><span class="dot" style="background:${areaColor(house.areas, l.id)}"></span> ${esc(l.name)}</b>${kind}</td><td class="nowrap">${pctInput(l)}</td>${sv.people.map((_, i) => cell(l, i)).join('')}<td class="num right"><b>${l.pct ? brl(l.total) : '—'}</b></td><td class="num right">${l.real !== undefined ? brl(l.real) : '—'}</td><td class="num right">${left !== undefined ? badge(left >= 0 ? 'good' : 'bad', brl(left)) : '—'}</td></tr>`;
    })
    .join('');
  // celular: um cartão por área que abre (a tabela larga vira uma pilha enorme)
  const splitCards = sv.lines
    .map((l) => {
      const left = l.real !== undefined && l.pct ? l.total - l.real : undefined;
      const kind = l.area && l.area.id !== OTHER_AREA ? `<label class="small">Área <select class="small area-kind" data-action="area-personal" data-key="${esc(l.area.id)}" aria-label="De quem é ${esc(l.name)}"><option value="casa"${l.personal ? '' : ' selected'}>da casa</option><option value="pessoal"${l.personal ? ' selected' : ''}>de cada um</option></select> <span class="muted">(de cada um vira o depósito de cada pessoa)</span></label>` : '';
      const people = sv.people
        .map((p, i) => {
          const real = l.realBy?.[i];
          return `<li><span>${esc(p.name)}</span><span class="num">${l.pct ? brl(l.values[i]) : '—'}${real !== undefined && (l.pct || real) ? `<span class="muted small"> · ${l.personal ? 'gastou' : l.id === 'guardar' ? 'guardou' : 'parte no gasto'} ${brl(real)}</span>` : ''}</span></li>`;
        })
        .join('');
      return `<details class="split-card"><summary><span class="dot" style="background:${areaColor(house.areas, l.id)}"></span><b>${esc(l.name)}</b><span class="num sc-pct">${fmtPct(l.pct)}%</span><span class="num sc-total">${l.pct ? brl(l.total) : '—'}</span></summary>
        <div class="sc-body">${l.id === 'sem-destino' ? '' : `<label class="sc-input">% da renda de cada um ${pctInput(l)}</label>`}${kind}
        <ul class="sc-people">${people}</ul>
        <div class="sc-foot small">${l.real !== undefined ? `Gasto em ${monthLabel(month)}: <b class="num">${brl(l.real)}</b>` : ''}${left !== undefined ? ` · ${badge(left >= 0 ? 'good' : 'bad', `${left >= 0 ? 'sobra' : 'passou'} ${brl(Math.abs(left))}`)}` : ''}</div></div></details>`;
    })
    .join('');
  const splitWarn = !sv.people.length
    ? callout('info', `Cadastre a renda de cada pessoa em <button class="btn small" data-action="tab" data-value="renda">Renda</button>: a divisão usa a renda de cada um.`)
    : sv.pctTotal > 100
      ? callout('bad', `As porcentagens somam <b>${fmtPct(sv.pctTotal)}%</b>: passam de 100% da renda. Baixe alguma.`)
      : !sv.any
        ? callout('info', 'Digite a % de cada área: a mesma % vale para todos, e cada pessoa põe esse pedaço da própria renda. Ex.: Casa 40% → quem ganha R$ 10.000 põe R$ 4.000 e quem ganha R$ 2.000 põe R$ 800.')
        : '';
  const matrix = `<section class="card"><header><h2>Para onde vai o salário de cada um</h2><span class="sub">a % de cada área vale para todos; cada um põe esse pedaço da própria renda</span></header>
    ${splitWarn}
    ${(house.extras ?? []).some((e) => e.period === month) ? callout('info', `Entradas extras em ${monthLabel(month)}: ${(house.extras ?? []).filter((e) => e.period === month).map((e) => `${esc(e.name)} de ${esc(personName(data, e.person))} ${brl(e.amount)} (${EXTRA_USE[e.use]})`).join('; ')}. <button class="btn small" data-action="tab" data-value="renda">Ver na Renda</button>`) : ''}
    ${sv.people.length && sv.any ? divisionChart(data, sv) : ''}
    ${
      sv.people.length
        ? `<div class="split-cards">${splitCards}<div class="split-cards-total small">Total <b class="num">${fmtPct(Math.max(100, sv.pctTotal))}%</b> · ${sv.people.map((p) => `${esc(p.name)} <b class="num">${brl(p.income)}</b>`).join(' · ')}</div></div><div class="table-wrap split-table"><table class="data house-split"><thead><tr><th>Área</th><th>%</th>${sv.people.map((p) => `<th class="right">${esc(p.name)}<div class="muted small nowrap">${brl(p.income)}</div><button class="btn small" data-action="tab" data-value="renda" title="Editar a renda">editar</button></th>`).join('')}<th class="right">Total<div class="muted small">${brl(sv.income)}</div></th><th class="right" data-label="Gasto em ${monthLabel(month)}">Gasto<div class="muted small">${monthLabel(month)}</div></th><th class="right">Sobra</th></tr></thead><tbody>${splitRows}</tbody>
      <tfoot><tr><td><b>Total</b>${sv.pctTotal > 0 && sv.pctTotal < 100 ? `<div class="muted small">${fmtPct(sv.pctTotal)}% com área</div>` : ''}</td><td class="num"><b>${fmtPct(Math.max(100, sv.pctTotal))}%</b></td>${sv.people.map((p) => `<td class="num right">${brl(p.income)}</td>`).join('')}<td class="num right">${brl(sv.income)}</td><td colspan="2"></td></tr></tfoot></table></div>`
        : ''
    }
    ${bufferBox(data, month, sv)}
    ${mergeNote(house)}
    <p class="note"><button class="btn small" data-action="targets-suggest">Sugerir %</button> <button class="btn small" data-action="tab" data-value="areas">Categorias de cada área</button></p>
    ${howTo(`Marque <b>de cada um</b> nas áreas que cada pessoa gasta por conta própria (lazer, comer fora, roupa): a parte dela, menos as contas pessoais que ela paga, vira o depósito do mês. As outras áreas são da casa: a parte de cada um é proporcional à renda. Gasto pelo mês da compra. Categorias de cada área e áreas novas em Áreas e metas.`)}
  </section>`;
  const pv = personalView(data, month, rules(data));
  const people = data.people ?? [];
  const ha = new Set(house.houseAccounts ?? []);
  const rowsP = pv.rows;
  const autoNote = (person: string) => {
    const sp = sv.people.find((x) => x.person === person);
    if (!sp) return '';
    return `<div class="muted small">${brl(sp.personal)} das áreas de cada um${sp.billsTotal ? ` − ${brl(sp.billsTotal)} de contas pessoais (${sp.bills.map((b) => esc(b.name)).join(', ')})` : ''}</div>${sp.short ? `<div class="lvl-text lvl-bad small">as contas pessoais passam ${brl(sp.short)} da parte dela</div>` : ''}`;
  };
  const allowTable = rowsP.length
    ? `<div class="table-wrap"><table class="data house-allow"><thead><tr><th>Pessoa</th><th class="right">Combinado</th><th class="right">Gasto pessoal</th><th class="right">Pago pela casa</th><th class="right">Depositar</th><th class="right">Sobra</th><th></th></tr></thead><tbody>${rowsP
        .map((r) => {
          const sug = r.avg ? `<div class="muted small">média ${brl(r.avg)} (${plural(r.avgMonths, 'mês', 'meses')})</div>` : '';
          const cats = r.byCategory.length ? `<div class="muted small">${r.byCategory.slice(0, 4).map((c) => `${esc(c.label)} ${brl(c.value)}`).join(' · ')}</div>` : '';
          if (r.allowanceId === undefined && auto)
            return `<tr><td>${esc(r.name)}${cats}</td><td class="right" colspan="6"><span class="muted small">sem renda cadastrada · gasto pessoal ${brl(r.spent)}</span></td></tr>`;
          if (r.allowanceId === undefined)
            return `<tr><td>${esc(r.name)}${cats}</td><td class="right" colspan="5"><span class="muted small">sem combinado · gasto pessoal ${brl(r.spent)}${r.byHouse ? `, ${brl(r.byHouse)} pago pela casa` : ''}</span>${sug}</td>
            <td class="right">${r.avg || r.spent ? `<button class="btn small" data-action="allow-quick" data-key="${esc(r.person)}" data-value="${roundTen(r.avg || r.spent)}">Combinar ${brl(roundTen(r.avg || r.spent))}</button>` : '<span class="muted small">combine abaixo</span>'}</td></tr>`;
          return `<tr><td>${esc(r.name)}${cats}</td>
        <td class="right">${auto ? `<span class="num">${brl(r.allowance ?? 0)}</span>${autoNote(r.person)}` : `<input type="text" class="num right" inputmode="decimal" data-action="allow-amount" data-key="${esc(r.allowanceId)}" value="${money(r.allowance)}" aria-label="Combinado de ${esc(r.name)}">${sug}`}</td>
        <td class="num right">${brl(r.spent)}</td>
        <td class="num right">${r.byHouse ? brl(r.byHouse) : '—'}</td>
        <td class="num right">${(house.personalOnCard ?? []).includes(r.person) ? '<span class="muted small" title="Gasta o pessoal no cartão da casa: o dinheiro fica no saldo para a fatura">fica no saldo (cartão)</span>' : `<b>${brl(r.deposit ?? 0)}</b>`}</td>
        <td class="num right">${badge((r.left ?? 0) >= 0 ? 'good' : 'bad', brl(r.left ?? 0))}</td>
        <td class="right">${auto ? '' : `<button class="btn small danger" data-action="allow-del" data-value="${esc(r.allowanceId)}">Remover</button>`}</td></tr>`;
        })
        .join('')}</tbody>${pv.depositTotal ? `<tfoot><tr><td colspan="4"><b>Total a depositar em ${monthLabel(month)}</b></td><td class="num right"><b>${brl(pv.depositTotal)}</b></td><td colspan="2"></td></tr></tfoot>` : ''}</table></div>`
    : '<p class="muted">Ainda não há gasto pessoal neste mês nem combinado.</p>';
  const overs = rowsP.filter((r) => r.allowance !== undefined && (r.left ?? 0) < 0);
  const alerts = [
    ...overs.map((r) => callout(r.overOnHouse ? 'bad' : 'warn', `<b>${esc(r.name)}</b> passou do combinado: gasto pessoal ${brl(r.spent)}, combinado ${brl(r.allowance!)}.${r.byHouse ? ` ${brl(r.byHouse)} disso veio no cartão ou na conta da casa${r.overOnHouse ? ` (${brl(r.overOnHouse)} além do combinado vêm a mais na fatura)` : ''}.` : ''}`)),
    ...(pv.noPerson ? [callout('info', `${brl(pv.noPerson)} de gasto pessoal sem pessoa definida: diga de quem é no lançamento (Transações → anotar) ou em <button class="btn small" data-action="tab" data-value="familia">Família</button>.`)] : []),
  ].join('');
  const cardsHtml = pv.cards.length
    ? pv.cards
        .map((c) => {
          const pers = sum(c.personal.map((x) => x.value));
          const due = c.st.dueDate ? ` · vence ${dateShort(c.st.dueDate)} (entra nas contas de ${monthLabel(c.st.dueDate.slice(0, 7))})` : '';
          const vsAvg = c.avg
            ? c.total > c.avg * 1.15
              ? `<div class="lvl-text lvl-warn small">${brl(c.total - c.avg)} acima da média (${brl(c.avg)}): ${c.houseAvg !== undefined && c.house > c.houseAvg * 1.15 ? `a parte da casa subiu ${brl(c.house - c.houseAvg)} (média ${brl(c.houseAvg)})` : 'a parte da casa está normal'}${pers ? `; pessoal ${brl(pers)}` : ''}.</div>`
              : `<div class="muted small">média ${brl(c.avg)}${c.houseAvg !== undefined ? ` (da casa ${brl(c.houseAvg)})` : ''}</div>`
            : '';
          const over = `<div class="muted small">${c.st.kind === 'fatura' ? 'compras do mês' : 'gastos do mês'}${due}</div>${vsAvg}`;
          const lines = [`<li class="rcv-person"><span>Da casa (mercado, contas…)</span><span class="num">${brl(c.house)}</span></li>`, ...c.personal.map((x) => `<li class="rcv-person"><span>Pessoal · ${esc(x.name)}</span><span class="num">${brl(x.value)}</span></li>`)].join('');
          return `<div><h3 class="sub-h">${c.st.kind === 'fatura' ? 'Cartão' : 'Conta'}${data.owners?.[c.st.id] ? ` de ${esc(personName(data, data.owners[c.st.id]))}` : ''}: ${brl(c.total)} em compras de ${monthLabel(month)}</h3>${over}<ul class="list">${lines}</ul></div>`;
        })
        .join('')
    : `<p class="muted small">${ha.size || !Object.keys(data.owners ?? {}).length ? 'Nenhuma fatura da casa com compras neste mês.' : 'Marque em Família de quem são o cartão e a conta da casa para ver a fatura separada.'}</p>`;
  const ceilingHtml = sv.ceiling
    ? `<div><h3 class="sub-h">Teto do cartão: ${brl(sv.ceiling)}</h3><ul class="list">${sv.ceilingItems.map((i) => `<li class="rcv-person"><span>${esc(i.label)}</span><span class="num">${brl(i.value)}</span></li>`).join('')}</ul>${
        !house.cardExtra ? '<p class="muted small">O teto ainda não tem o mercado, a farmácia e outros gastos da casa feitos no cartão: sem isso a fatura quase sempre passa. Preencha “Outros gastos da casa no cartão” em <button class="btn small" data-action="tab" data-value="familia">Família</button>.</p>' : ''
      }${
        !ha.size
          ? '<p class="muted small">Marque em Família de quem é o cartão da casa para comparar o teto com a fatura.</p>'
          : p.card
          ? p.card.due
            ? p.card.over
              ? callout('bad', `As faturas do cartão da casa que vencem em ${monthLabel(month)} somam <b>${brl(p.card.due)}</b>: <b>${brl(p.card.over)}</b> acima do teto.`)
              : callout('good', `As faturas do cartão da casa que vencem em ${monthLabel(month)} somam ${brl(p.card.due)}: dentro do teto (sobram ${brl(p.card.ceiling - p.card.due)}).`)
            : '<p class="muted small">Ainda não há fatura do cartão da casa vencendo neste mês para comparar.</p>'
          : ''
      }</div>`
    : `<p class="muted small">Para ter o <b>teto do cartão</b> (o máximo que deveria vir na fatura), marque em Contas as que vêm no cartão e, em Família, quem gasta o dinheiro pessoal no cartão da casa.</p>`;
  const allowCard = `<section class="card"><header><h2>Dinheiro pessoal de cada um</h2><span class="sub">lazer, restaurante, roupa…: quanto cada pessoa pode gastar e quanto depositar</span></header>
    ${alerts}
    ${allowTable}
    ${
      auto
        ? `<p class="note">O combinado de cada um vem da tabela acima: a % das áreas marcadas como <b>dinheiro de cada um</b> sobre a renda da pessoa, menos as contas pessoais que ela paga (em <button class="btn small" data-action="tab" data-value="contas">Contas</button>, “Quem paga”).</p>`
        : people.length
        ? `<div class="goal-form"><label>Pessoa<select id="allow-person">${personOptions(data, '')}</select></label><label>Combinado por mês<input type="text" id="allow-amount" inputmode="decimal" placeholder="0,00"></label><div class="row-actions"><button class="btn primary" data-action="allow-add">Adicionar</button></div></div>`
        : `<p class="note">Ainda não há pessoas cadastradas. Cadastre em <button class="btn small" data-action="tab" data-value="renda">Renda</button> ou em <button class="btn small" data-action="tab" data-value="familia">Família</button>.</p>`
    }
    ${howTo(`<b>Gasto pessoal</b> = gastos nas categorias pessoais (em Família), no mês da compra, de quem fez a compra (portador do cartão, dono do extrato ou a pessoa escolhida no lançamento). <b>Pago pela casa</b> = o pessoal que está na fatura do cartão da casa que vence neste mês (compras do mês anterior) ou no extrato da conta da casa deste mês: a casa já paga, então sai do depósito. <b>Depositar</b> = combinado − pago pela casa. Um lançamento pode ser marcado como “da casa” ou “pessoal” ao anotar.`)}
  </section>
  <section class="card"><header><h2>Cartão da casa em ${monthLabel(month)}</h2><span class="sub">o que é obrigatório e o que é pessoal de cada um</span></header>
    ${ceilingHtml}
    ${cardsHtml}
    ${cfgSummary(data)}
  </section>`;
  const loanNote = loansWithoutBill(data, house)
    .map((l) => callout('warn', `${esc(l.name)}: ${brl(l.amount)} por mês, mas não está nas Contas da casa, então não sai do Livre aqui. <button class="btn small" data-action="bill-from-loan" data-key="${esc(l.carId)}">Incluir nas contas da casa</button>`))
    .join('');
  // sem o "Primeiros passos" (fica no Painel)
  const alertsTop = monthNotes(data, month, houseView(data, month, rules(data)), p.bills, rules(data)).slice(1).filter(Boolean);
  if ((data.people ?? []).length > 1 && !(house.houseAccounts ?? []).length && Object.keys(data.owners ?? {}).length)
    alertsTop.unshift(callout('warn', `Ninguém está marcado como dono do cartão da casa, então <b>todas</b> as faturas (inclusive as pessoais de cada um) entram nas contas da casa. <button class="btn small" data-action="tab" data-value="familia">Marcar em Família</button>`));
  {
    const reg = sum(house.incomes.map((x) => x.amount));
    if (reg && p.income.total && Math.abs(p.income.total - reg) >= 100)
      alertsTop.push(callout('info', `A renda de ${monthLabel(month)} (${brl(p.income.total)}, pelo que caiu ou foi digitado) é diferente da cadastrada (${brl(reg)}). A tabela das áreas usa a cadastrada; o Livre usa a do mês.`));
  }
  if (p.free < 0) alertsTop.unshift(callout('bad', `<b>Faltam ${brl(-p.free)}</b> em ${monthLabel(month)}: contas, guardar e dinheiro pessoal passam da renda do mês. Baixe alguma % na tabela abaixo ou reveja as contas.`));
  // problemas (vermelho) sempre à vista; o resto vira um aviso só, que abre
  const bads = alertsTop.filter((x) => x.includes('callout bad'));
  const rest = alertsTop.filter((x) => !x.includes('callout bad'));
  const alertsHtml = bads.join('') + (rest.length > 1 ? `<details class="alerts-group"><summary class="callout warn"><span class="ico"></span><span><b>${plural(rest.length, 'pendência', 'pendências')}</b> em ${monthLabel(month)} · toque para ver</span></summary><div class="stack">${rest.join('')}</div></details>` : rest.join(''));
  const depRows = pv.rows.filter((r) => r.allowance !== undefined);
  const strip = `<div class="grid kpis">
    <div class="card kpi"><div class="kpi-label">Depositar em ${monthLabel(month)}</div><div class="kpi-value num">${depRows.length ? brl(pv.depositTotal) : '—'}</div><div class="kpi-sub">${depRows.length ? depRows.map((r) => `${esc(r.name)} ${brl(r.deposit ?? 0)}`).join(' · ') : 'marque uma área como “de cada um” na tabela abaixo'}</div>${depRows.length ? `<div class="kpi-sub muted">Pix do saldo família para a conta de cada um: o dinheiro pessoal de quem gasta no débito. Quem gasta no cartão da casa não recebe: o pessoal dela fica no saldo para pagar a fatura.</div>` : ''}</div>
    <div class="card kpi"><div class="kpi-label">${p.free >= 0 ? 'Livre' : 'Faltou'}</div><div class="kpi-value num">${brl(p.free)}</div><div class="kpi-sub">o que sobra de fato: renda − contas − investimento − dinheiro pessoal${sv.lines.some((l) => l.id === 'sem-destino' && l.pct > 0) ? ' (inclui a % “Sem área”)' : ''}</div></div>
  </div>`;
  // o essencial à vista; o resto abre com um toque (nada some, só fica guardado)
  const room = cardRoom(data, month, today(), rules(data));
  const folds = [
    room ? fold('Quanto ainda dá para passar no cartão', `${room.left >= 0 ? 'ainda' : 'passou'} ${brl(Math.abs(room.left))} · compras de ${monthLabel(month)}`, cardRoomCard(data, month)) : '',
    pb.spend ? fold('Gasto por área', `compras de ${monthLabel(month)}`, pb.spend) : '',
    fold('Do salário ao livre', `${p.free >= 0 ? 'livre' : 'faltou'} ${brl(Math.abs(p.free))}`, flow),
    fold('Dinheiro pessoal e cartão da casa', pv.depositTotal ? `depositar ${brl(pv.depositTotal)}` : 'quanto cada um pode gastar', allowCard),
  ].join('');
  const famLink = familyFlow(data, month, rules(data)).docs.length ? `<p class="note center"><button class="btn small ghost" data-action="tab" data-value="saldo">Ver o saldo família: quem colocou e para onde saiu</button></p>` : '';
  return `${head}<div class="stack">${strip}${alertsHtml}${loanNote}${pb.first}${matrix}${salaryDayCard(data, month)}<div class="folds">${folds}</div>${famLink}</div>`;
}

// ---------------------------------------------------------------------------
// Guardado (reserva)
// ---------------------------------------------------------------------------

export function renderSavings(host: HouseHost): string {
  const data = host.data();
  const house = houseOf(data);
  const r = reserveView(data, rules(data));
  const res = house.reserve ?? emptyReserve();
  const head = `<div class="page-head"><div><h1>Guardado e objetivos</h1><div class="meta">Quanto a casa guardou em cada mês, o saldo da reserva e os objetivos com prazo (viagem, reforma…).</div></div></div>`;
  const status = r.goal
    ? r.reachedAt
      ? callout('good', `<b>Meta batida</b> em ${monthLabel(r.reachedAt)}: a reserva tem ${brl(r.balance)} de ${brl(r.goal)}.`)
      : callout('info', r.balance > 0 ? `Faltam <b>${brl(r.left ?? 0)}</b> para a meta de ${brl(r.goal)} (${pct(r.balance, r.goal)} juntados).` : `Meta da reserva: <b>${brl(r.goal)}</b>. Ainda não há nada juntado.`)
    : callout('info', 'Defina uma meta para a reserva (ex.: 6 meses de gastos) para saber quando vocês chegam lá.');
  const kpis = `<div class="grid kpis">
    <div class="card kpi"><div class="kpi-label">Saldo da reserva</div><div class="kpi-value num">${brl(r.balance)}</div><div class="kpi-sub">${r.goal ? `${pct(r.balance, r.goal)} da meta` : ''}</div></div>
    <div class="card kpi"><div class="kpi-label">Meta da reserva</div><div class="kpi-value num">${r.goal ? brl(r.goal) : 'sem meta'}</div><div class="kpi-sub">${r.goal ? '' : 'defina abaixo, em Reserva · '}${house.saveTarget ? `guardar ${fmtPct(house.saveTarget)}% da renda por mês` : 'quanto guardar por mês: defina abaixo'}</div></div>
  </div>`;
  const evo = r.months.slice(-12);
  const balanceChart =
    evo.length > 1 && (r.goal || evo.some((m) => m.balance > 0))
      ? `<section class="card"><header><h2>Saldo da reserva mês a mês</h2>${r.goal ? `<span class="sub">tracejado: meta de ${brl(r.goal)}</span>` : ''}</header>${stackedColumns(
          evo.map((m) => ({ label: monthLabel(m.period), parts: [{ value: Math.max(0, m.balance), name: 'Saldo da reserva', cls: 's1' as const, color: 'var(--c6)' }], tip: `${monthLabel(m.period)}\nSaldo ${brl(m.balance)}\n${m.saved >= 0 ? 'Guardado' : 'Retirado'} no mês: ${brl(Math.abs(m.saved))}` })),
          { height: 160, ...(r.goal ? { line: { value: r.goal, name: 'Meta' } } : {}) },
        )}</section>`
      : '';
  const months = r.months
    .slice()
    .reverse()
    .map((m) => {
      const goal = house.saveTarget && m.income > 0 ? Math.round((m.income * house.saveTarget) / 100) : undefined;
      const st =
        m.saved > 0
          ? goal !== undefined
            ? m.saved >= goal
              ? badge('good', `guardamos · meta de ${fmtPct(house.saveTarget!)}% batida`)
              : badge('warn', `guardamos, abaixo de ${fmtPct(house.saveTarget!)}%`)
            : badge('good', 'guardamos')
          : m.saved < 0
            ? badge('bad', 'tiramos da reserva')
            : badge('muted', 'não guardamos');
      return `<tr><td>${monthLabel(m.period)}</td><td class="num right">${brl(m.income)}</td><td class="num right">${brl(m.saved)}</td><td class="num right">${rate(m.rate)}</td><td class="num right">${brl(m.balance)}</td><td>${st}${r.reachedAt === m.period ? ` ${badge('good', 'meta da reserva batida')}` : ''}</td></tr>`;
    })
    .join('');
  const entries = res.entries
    .slice()
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .map((e) => `<li class="rcv-person"><span>${dateBR(e.date)} ${e.note ? esc(e.note) : ''}</span><span class="row-actions"><span class="num">${brl(e.amount)}</span><button class="btn small danger" data-action="res-del" data-value="${esc(e.id)}">Remover</button></span></li>`)
    .join('');
  const settings = `<section class="card"><header><h2>Reserva</h2></header>
    <div class="goal-form">
      <label>Meta da reserva<input type="text" inputmode="decimal" data-action="res-field" data-field="goal" value="${money(res.goal)}" placeholder="0,00"></label>
      <label>Já tinha guardado<input type="text" inputmode="decimal" data-action="res-field" data-field="initial" value="${res.initial ? money(res.initial) : ''}" placeholder="0,00"></label>
      <label>Guardar por mês (% da renda)<input type="number" min="0" max="100" step="1" data-action="save-target" value="${house.saveTarget ? fmtPct(house.saveTarget) : ''}" placeholder="${SUGGESTED_SAVE}" style="width:6em"></label>
    </div>
    <label class="small"><input type="checkbox" data-action="res-auto"${res.fromStatements ? ' checked' : ''}> Aplicações e resgates do extrato (caixinha, RDB, CDB…) contam como guardado</label>
    <h3 class="sub-h">Lançar à mão</h3>
    <div class="goal-form"><label>Data<input type="date" id="res-date" value="${today()}"></label>
      <label>Valor<input type="text" id="res-amount" inputmode="decimal" placeholder="0,00"></label>
      <label>Tipo<select id="res-kind"><option value="in">Guardamos</option><option value="out">Tiramos</option></select></label>
      <label class="grow">Nota<input type="text" id="res-note" placeholder="Poupança, outro banco…" maxlength="120"></label>
      <div class="row-actions"><button class="btn primary" data-action="res-add">Lançar</button></div></div>
    ${entries ? `<ul class="list">${entries}</ul>` : ''}
  </section>`;
  return `${head}<div class="stack">${status}${kpis}${balanceChart}
    <section class="card"><header><h2>Mês a mês</h2></header>${months ? `<div class="table-wrap"><table class="data house-save"><thead><tr><th>Mês</th><th class="right">Renda</th><th class="right">Guardado</th><th class="right">% da renda</th><th class="right">Saldo</th><th></th></tr></thead><tbody>${months}</tbody></table></div>` : '<p class="muted">Sem meses ainda.</p>'}</section>
    ${settings}</div>`;
}

// ---------------------------------------------------------------------------
// Áreas
// ---------------------------------------------------------------------------

export function renderAreas(host: HouseHost): string {
  const data = host.data();
  const house = houseOf(data);
  const fixed = new Set(fixedCats(house));
  const cats = [...new Set([...host.categories(), ...house.areas.flatMap((a) => a.categories)])].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const areaOpts = (sel: string) => house.areas.map((a) => `<option value="${esc(a.id)}"${a.id === sel ? ' selected' : ''}>${esc(a.name)}</option>`).join('');
  const sumTargets = house.areas.reduce((s, a) => s + (a.target ?? 0), 0) + (house.saveTarget ?? 0);
  const areasTable = `<div class="table-wrap"><table class="data house-area-list"><thead><tr><th>Área</th><th>Meta</th><th>Categorias</th><th></th></tr></thead><tbody>${house.areas
    .map(
      (a) => `<tr>
      <td><input type="text" data-action="area-name" data-key="${esc(a.id)}" value="${esc(a.name)}" maxlength="60" aria-label="Nome da área"></td>
      <td><input type="number" min="0" max="100" step="1" data-action="area-target" data-key="${esc(a.id)}" value="${a.target ? fmtPct(a.target) : ''}" placeholder="—" style="width:5em" aria-label="Meta de ${esc(a.name)} em % da renda"> %${a.id === OTHER_AREA ? '' : `<label class="check small"><input type="checkbox" data-action="area-personal" data-key="${esc(a.id)}"${a.personal ? ' checked' : ''}> de cada um</label>`}</td>
      <td class="small">${a.categories.length ? esc(a.categories.join(', ')) : '<span class="muted">nenhuma</span>'}${a.id === OTHER_AREA ? ' <span class="muted">+ tudo que não tem área · imprevistos do mês: a sobra vai para investimento ou fica para o mês seguinte</span>' : ''}</td>
      <td class="right"><span class="row-actions"><button class="btn small" data-action="area-open" data-value="${esc(a.id)}">Detalhar</button>${a.id === OTHER_AREA ? '' : `<button class="btn small danger" data-action="area-del" data-value="${esc(a.id)}">Remover</button>`}</span></td>
    </tr>`,
    )
    .join('')}
    <tr><td><b>${SAVE_NAME}</b></td><td>${house.saveTarget ? `${fmtPct(house.saveTarget)}%` : '—'}</td><td class="small muted">guardar: vai para a reserva · <button class="btn small" data-action="tab" data-value="guardado">definir em Guardado</button></td><td></td></tr>
    </tbody></table></div>
    <p class="note">Metas em % da renda do mês: a mesma % vale para a renda de cada pessoa (veja quanto cada um põe em cada área em <button class="btn small" data-action="tab" data-value="plano">Divisão do salário</button>). “De cada um” = cada pessoa gasta a própria parte (vira o depósito). Áreas ${sumTargets - (house.saveTarget ?? 0)}% + investimento ${house.saveTarget ?? 0}% = <b>${sumTargets}%</b> da renda${sumTargets > 100 ? ' — passa de 100%: alguma meta precisa baixar.' : sumTargets === 100 ? ' — toda a renda tem destino, sem folga; se quiser uma margem para imprevistos, baixe alguma meta.' : sumTargets ? ` — sobram ${100 - sumTargets}% de folga.` : '.'} <button class="btn small" data-action="targets-suggest" title="Preenche uma referência para começar: Casa 50%, Lazer 20%, Despesas aleatórias 10% e Investimento 20%">Sugerir metas</button></p>
    <p class="note small">“Sugerir metas” preenche uma referência para começar (Casa 50%, Lazer 20%, Despesas aleatórias 10%, Investimento 20%). É só um ponto de partida: ajuste à realidade de vocês.</p>`;
  const catTable = `<div class="table-wrap"><table class="data house-cats"><thead><tr><th>Categoria</th><th>Área</th><th>Fixo</th></tr></thead><tbody>${cats
    .map(
      (c) =>
        `<tr><td>${esc(c)}</td><td><select data-action="cat-area" data-key="${esc(c)}" aria-label="Área de ${esc(c)}">${areaOpts(areaOf(house.areas, c).id)}</select></td><td><input type="checkbox" data-action="fix-cat" data-key="${esc(c)}"${fixed.has(c) ? ' checked' : ''} aria-label="${esc(c)} é gasto fixo"></td></tr>`,
    )
    .join('')}</tbody></table></div>`;
  return `<div class="page-head"><div><h1>Áreas e metas</h1><div class="meta">Cada categoria pertence a uma área; cada área pode ter uma meta em % da renda.</div></div></div>
  <div class="stack">${mergeNote(house)}<div class="grid two">
    <section class="card"><header><h2>Áreas e metas</h2></header>${areasTable}
      <h3 class="sub-h">Nova área</h3>
      <div class="goal-form"><label class="grow">Nome<input type="text" id="area-new" placeholder="Ex.: Casa de praia" maxlength="60"></label><div class="row-actions"><button class="btn primary" data-action="area-add">Criar</button></div></div>
      <p class="note">Para separar carros ou crianças dentro de uma área, abra “Detalhar” e cadastre os itens. Para uma categoria nova, use uma regra em Regras.</p></section>
    <section class="card"><header><h2>Categoria → área</h2><span class="sub">“Fixo” = conta que se repete (aluguel, luz…); o resto é variável</span></header>${catTable}</section>
  </div></div>`;
}

// ---------------------------------------------------------------------------
// Detalhe de uma área (itens: cada carro, cada criança…)
// ---------------------------------------------------------------------------

export function renderAreaDetail(host: HouseHost): string {
  const data = host.data();
  const month = host.month();
  const house = houseOf(data);
  const area = house.areas.find((a) => a.id === ui.area) ?? house.areas[0];
  ui.area = area.id;
  const items = (house.items ?? []).filter((i) => i.area === area.id);
  const head = `<div class="page-head"><div><h1>${esc(area.name)}</h1><div class="meta"><button class="btn small" data-action="tab" data-value="plano">‹ Divisão</button> Lançamentos da área no mês, separados por item.</div></div>${month ? host.monthPicker() : ''}</div>`;
  const placeholder = area.id === 'automoveis' ? 'Ex.: Onix' : area.id === 'criancas' ? 'Ex.: nome da criança' : area.id === 'casa' ? 'Ex.: carro, criança, pet' : 'Ex.: …';
  const itemsCard = `<section class="card"><header><h2>Itens de ${esc(area.name)}</h2><span class="sub">ex.: cada carro, cada criança</span></header>
    ${items.length ? `<ul class="list">${items.map((i) => `<li class="rcv-person"><input type="text" data-action="item-name" data-key="${esc(i.id)}" value="${esc(i.name)}" maxlength="60" aria-label="Nome do item"><button class="btn small danger" data-action="item-del" data-value="${esc(i.id)}">Remover</button></li>`).join('')}</ul>` : '<p class="muted">Nenhum item. Sem itens, a área aparece junta.</p>'}
    <div class="goal-form"><label class="grow">Novo item<input type="text" id="item-new" placeholder="${placeholder}" maxlength="60"></label><div class="row-actions"><button class="btn primary" data-action="item-add">Adicionar</button></div></div></section>`;
  if (!month) return `${head}<div class="stack">${itemsCard}</div>`;
  const v = houseView(data, month, rules(data));
  const row = v.areas.find((a) => a.area.id === area.id)!;
  const txs = v.txs.filter((h) => h.area === area.id).sort((a, b) => (a.tx.date < b.tx.date ? -1 : 1));
  const names = new Map(items.map((i) => [i.id, i.name]));
  const itemSel = (h: (typeof txs)[number]) =>
    `<select data-action="item-tx" data-key="${esc(h.tx.id)}" aria-label="Item"><option value="${NO_ITEM}">—</option>${items.map((i) => `<option value="${esc(i.id)}"${h.item === i.id ? ' selected' : ''}>${esc(i.name)}</option>`).join('')}</select>${
      h.item && house.itemKeys?.[h.tx.key] !== h.item
        ? ` <button class="btn small" data-action="item-key" data-key="${esc(h.tx.key)}" data-value="${esc(h.item)}" title="Usar ${esc(names.get(h.item) ?? '')} para todos os lançamentos desta loja">sempre</button>`
        : ''
    }`;
  const kpis = `<div class="grid kpis">
    <div class="card kpi"><div class="kpi-label">Gasto</div><div class="kpi-value num">${brl(row.value)}</div><div class="kpi-sub">${rate(row.ofIncome)} da renda${area.target ? ` · meta ${fmtPct(area.target)}%` : ''}</div></div>
    <div class="card kpi"><div class="kpi-label">Fixo</div><div class="kpi-value num">${brl(row.fixed)}</div><div class="kpi-sub">variável ${brl(row.value - row.fixed)}</div></div>
    ${row.items.map((b) => `<div class="card kpi"><div class="kpi-label">${esc(b.label ? (names.get(b.label) ?? b.label) : 'Sem item')}</div><div class="kpi-value num">${brl(b.value)}</div><div class="kpi-sub">${plural(b.count, 'lançamento')}</div></div>`).join('')}
  </div>`;
  const table = txs.length
    ? `<div class="table-wrap"><table class="data house-area-txs"><thead><tr><th>Data</th><th>Lançamento</th><th>Categoria</th><th class="right">Valor</th><th>Fixo</th>${items.length ? '<th>Item</th>' : ''}</tr></thead><tbody>${txs
        .map(
          (h) => `<tr><td>${dateShort(h.tx.date)}</td><td>${esc(h.tx.desc)}${h.tx.inst ? ` <span class="muted small">${h.tx.inst.n}/${h.tx.inst.total}</span>` : ''}</td><td class="small">${esc(h.tx.category)}</td><td class="num right">${brl(h.value)}</td>
          <td><input type="checkbox" data-action="fix-key" data-key="${esc(h.tx.key)}"${h.fixed ? ' checked' : ''} aria-label="Gasto fixo" title="Vale para todos os lançamentos desta loja"></td>${items.length ? `<td>${itemSel(h)}</td>` : ''}</tr>`,
        )
        .join('')}</tbody></table></div>`
    : '<p class="muted">Nada nesta área no mês.</p>';
  return `${head}<div class="stack">${kpis}<section class="card"><header><h2>Lançamentos de ${monthLabel(month)}</h2></header>${table}
    <p class="note">“Fixo” vale para a loja inteira. O item vale só para o lançamento; “sempre” passa a usar o item para todos os lançamentos daquela loja.</p></section>${itemsCard}</div>`;
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------

function val(id: string): string {
  return (document.getElementById(id) as HTMLInputElement | null)?.value ?? '';
}

function done(host: HouseHost, later = false): true {
  host.persist();
  // campos que salvam ao sair (sem botão): um aviso curto de que foi salvo
  if (later) toast('Salvo.', 'ok', 1500);
  if (later) setTimeout(() => host.rerender(), 0);
  else host.rerender();
  return true;
}

export function houseAction(action: string, el: HTMLElement, host: HouseHost): boolean {
  const data = host.data();
  switch (action) {
    case 'month-close': {
      const m = el.dataset.value ?? '';
      if (!/^\d{4}-\d{2}$/.test(m)) return true;
      const pending = Number(el.dataset.pending ?? 0);
      if (pending && !confirm(`Ainda ${pending === 1 ? 'há 1 coisa' : `há ${pending} coisas`} para conferir. Fechar ${monthLabel(m)} assim mesmo?`)) return true;
      const again = !!houseOf(data).closed?.[m];
      const snap = closeSnapshot(data, m, today(), rules(data), pending);
      (ensureHouse(data).closed ??= {})[m] = snap;
      host.persist();
      toast(again ? `Fechamento de ${monthLabel(m)} atualizado.` : `${monthLabel(m)} fechado. Veja abaixo o que levar para ${monthLabel(addMonths(m, 1))}.`);
      host.rerender();
      return true;
    }
    case 'month-reopen': {
      const m = el.dataset.value ?? '';
      const h = houseOf(data);
      if (!h.closed?.[m] || !confirm(`Reabrir ${monthLabel(m)}? Os números guardados no fechamento são apagados e a tela volta a mostrar os de agora.`)) return true;
      delete h.closed[m];
      if (!Object.keys(h.closed).length) delete h.closed;
      host.persist();
      host.rerender();
      return true;
    }
    case 'onboard-hide':
      try {
        localStorage.setItem(ONBOARD_KEY, '1');
      } catch {
        /* sem armazenamento */
      }
      toast('Primeiros passos escondidos. Tudo continua no menu.', 'info');
      host.rerender();
      return true;
    case 'inc-add': {
      let person = document.getElementById('inc-person') ? val('inc-person') : '__new__';
      const name = val('inc-name').trim() || 'Salário';
      const amount = parseMoney(val('inc-amount'));
      const newName = (document.getElementById('inc-newperson') as HTMLInputElement | null)?.value.trim() ?? '';
      if (person === '__new__' || (!person && newName)) {
        if (!newName) {
          document.getElementById('inc-newperson')?.focus();
          return fail('Digite o nome de quem recebe.');
        }
        if (amount === null || amount < 0) {
          document.getElementById('inc-amount')?.focus();
          return fail('Digite o valor por mês (ex.: 3.500,00).');
        }
        const existing = (data.people ?? []).find((p) => norm(p.name) === norm(newName));
        if (existing) person = existing.id;
        else {
          const p = { id: newId('p'), name: newName.slice(0, 60), aliases: [], cards: [] };
          (data.people ??= []).push(p);
          person = p.id;
        }
      }
      if (!person) {
        document.getElementById('inc-person')?.focus();
        return fail('Escolha quem recebe (ou “+ Outra pessoa…” e o nome).');
      }
      if (amount === null || amount < 0) {
        document.getElementById('inc-amount')?.focus();
        return fail('Digite o valor por mês (ex.: 3.500,00).');
      }
      ensureHouse(data).incomes.push({ id: newId('r'), person, name: name.slice(0, 60), amount, ...parseWhen(val('inc-day')) });
      toast(`Renda “${name}” adicionada.`);
      return done(host);
    }
    case 'inc-del': {
      const house = ensureHouse(data);
      const s = house.incomes.find((x) => x.id === el.dataset.value);
      if (!s || !confirm(`Remover a renda “${s.name}”?`)) return true;
      house.incomes = house.incomes.filter((x) => x.id !== s.id);
      for (const [k, v] of Object.entries(house.incomeKeys)) if (v === s.id) delete house.incomeKeys[k];
      for (const m of Object.values(house.received)) delete m[s.id];
      return done(host);
    }
    case 'area-add': {
      const name = val('area-new').trim();
      if (!name) return fail('Digite o nome da área.');
      const house = ensureHouse(data);
      if (house.areas.some((a) => norm(a.name) === norm(name))) return fail(`Já existe a área ${name}.`);
      const i = house.areas.findIndex((a) => a.id === OTHER_AREA);
      house.areas.splice(i < 0 ? house.areas.length : i, 0, { id: newId('a'), name: name.slice(0, 60), categories: [] });
      return done(host);
    }
    case 'area-del': {
      const house = ensureHouse(data);
      const a = house.areas.find((x) => x.id === el.dataset.value);
      if (!a || a.id === OTHER_AREA || !confirm(`Remover a área “${a.name}”? As categorias dela vão para ${house.areas.find((x) => x.id === OTHER_AREA)?.name ?? BUFFER_NAME}.${a.personal ? ' Ela é “de cada um”: sem ela, o dinheiro pessoal de cada pessoa deixa de ser calculado pela %.' : ''}`)) return true;
      house.areas = house.areas.filter((x) => x.id !== a.id);
      const gone = new Set((house.items ?? []).filter((i) => i.area === a.id).map((i) => i.id));
      house.items = (house.items ?? []).filter((i) => !gone.has(i.id));
      for (const [k, v] of Object.entries(house.itemKeys ?? {})) if (gone.has(v)) delete house.itemKeys![k];
      for (const al of house.allowances ?? []) al.areas = al.areas.filter((x) => x !== a.id);
      return done(host);
    }
    case 'areas-merge': {
      const house = ensureHouse(data);
      if (!needsMerge(house)) return true;
      const plan = mergePlan(house);
      const names = (xs: { name: string }[]) => xs.map((a) => a.name).join(', ') || 'nenhuma';
      if (!confirm(`Juntar em 4 áreas?\n\nCasa ← ${names(plan.casa)}\nLazer (de cada um) ← ${names(plan.lazer)}\n${BUFFER_NAME} ← ${house.areas.find((a) => a.id === OTHER_AREA)?.name ?? 'Outros'}\n${SAVE_NAME} ← o guardar de antes\n\nAs metas (%) somam, as categorias viram subáreas e nenhum lançamento muda. Dá para mover uma categoria ou criar outra área depois, em Áreas e metas.`)) return true;
      const t = (id: string) => house.areas.find((a) => a.id === id)?.target;
      mergeToFour(house);
      if (ui.area && !house.areas.some((a) => a.id === ui.area)) ui.area = '';
      toast(`Pronto: Casa ${t('casa') ?? 0}%, Lazer ${t('lazer') ?? 0}%, ${BUFFER_NAME} ${t(OTHER_AREA) ?? 0}%, ${SAVE_NAME} ${house.saveTarget ?? 0}%.`);
      return done(host);
    }
    case 'area-open':
      ui.area = el.dataset.value ?? '';
      host.go('area');
      return true;
    case 'targets-real': {
      const house = ensureHouse(data);
      const real = targetsFromReal(data, rules(data));
      if (!real.months.length) return fail('Faltam meses com fatura e renda para calcular.');
      for (const a of house.areas) {
        if (real.targets[a.id]) a.target = real.targets[a.id];
        else delete a.target;
      }
      house.saveTarget = real.saved ?? SUGGESTED_SAVE;
      toast(`Metas pelo gasto médio de ${plural(real.months.length, 'mês', 'meses')}. A partir de agora, a Divisão do salário avisa quando uma área passa disso; ajuste em Áreas e metas.`);
      return done(host);
    }
    case 'targets-suggest': {
      const house = ensureHouse(data);
      const sug = suggestedTargets(house);
      const list = house.areas.filter((a) => a.id in sug.targets).map((a) => `${a.name} ${sug.targets[a.id]}%`).join(', ');
      if ((house.areas.some((a) => a.target) || house.saveTarget) && !confirm(`Trocar as metas que você digitou pelas sugeridas (${list}, ${SAVE_NAME} ${sug.save}%)?`)) return true;
      for (const a of house.areas) {
        if (a.id in sug.targets) a.target = sug.targets[a.id];
        else delete a.target;
      }
      house.saveTarget = sug.save;
      toast(`Metas sugeridas: ${100 - sug.save}% da renda nas áreas e ${sug.save}% para investimento. Ajuste como fizer sentido para vocês.`);
      return done(host);
    }
    case 'bill-add': {
      const name = val('bill-name').trim();
      const amount = parseMoney(val('bill-amount'));
      if (!name) return fail('Digite o nome da conta.');
      if (amount === null || amount < 0) return fail('Digite o valor previsto (ex.: 1.800,00).');
      const when = parseWhen(val('bill-day'));
      const match = val('bill-match').trim().slice(0, 80);
      const from = /^\d{4}-\d{2}$/.test(val('bill-from')) ? val('bill-from') : '';
      const until = /^\d{4}-\d{2}$/.test(val('bill-until')) ? val('bill-until') : '';
      if (from && until && from > until) return fail('O “até” está antes do “vale de”.');
      const payer = (data.people ?? []).some((x) => x.id === val('bill-payer')) ? val('bill-payer') : '';
      const onCard = (document.getElementById('bill-oncard') as HTMLInputElement | null)?.checked;
      const variable = (document.getElementById('bill-variable') as HTMLInputElement | null)?.checked;
      (ensureHouse(data).bills ??= []).push({ id: newId('c'), name: name.slice(0, 60), amount, keys: [], created: today().slice(0, 7), ...when, ...(match ? { match } : {}), ...(from ? { from } : {}), ...(until ? { until } : {}), ...(payer ? { payer } : {}), ...(onCard ? { onCard: true } : {}), ...(variable ? { variable: true } : {}) });
      toast(`Conta “${name}” adicionada${from || until ? ` (vale ${from ? `de ${monthLabel(from)}` : ''}${until ? ` até ${monthLabel(until)}` : ''})` : ''}.`);
      return done(host);
    }
    case 'bill-from-loan': {
      const name = addLoanBill(data, el.dataset.key ?? '', today().slice(0, 7));
      if (name) toast(`“${name}” entrou nas contas da casa.`);
      return done(host);
    }
    case 'bill-from': {
      const d = el.dataset;
      const day = Number(d.day);
      (ensureHouse(data).bills ??= []).push({ id: newId('c'), name: (d.name ?? 'Conta').slice(0, 60), amount: Number(d.amount) || 0, keys: [d.key!], created: today().slice(0, 7), ...(day >= 1 && day <= 31 ? { day } : {}), ...(d.card ? { onCard: true } : {}) });
      toast(`“${d.name}” virou conta da casa${d.card ? ' (vem no cartão: não soma de novo, já está na fatura)' : ''}.`);
      return done(host);
    }
    case 'not-bill': {
      // "não é conta fixa": não pergunta de novo
      const house = ensureHouse(data);
      const k = el.dataset.key ?? '';
      if (k) house.notBills = [...new Set([...(house.notBills ?? []), k])];
      return done(host);
    }
    case 'bill-del': {
      const house = ensureHouse(data);
      const b = house.bills?.find((x) => x.id === el.dataset.value);
      if (!b || !confirm(`Remover a conta “${b.name}”?`)) return true;
      house.bills = house.bills!.filter((x) => x.id !== b.id);
      for (const m of Object.values(house.billPaid ?? {})) delete m[b.id];
      return done(host);
    }
    case 'extra-add': {
      const person = val('ex-person');
      const amount = parseMoney(val('ex-amount'));
      const period = val('ex-period');
      const use = val('ex-use') as 'dividir' | 'investir' | 'pessoal';
      if (!person) return fail('Escolha a pessoa.');
      if (amount === null || amount <= 0) return fail('Digite o valor.');
      if (!/^\d{4}-\d{2}$/.test(period)) return fail('Escolha o mês.');
      const house = ensureHouse(data);
      (house.extras ??= []).push({ id: newId('x'), person, name: val('ex-name').trim().slice(0, 60) || 'Extra', amount, period, use: ['dividir', 'investir', 'pessoal'].includes(use) ? use : 'dividir' });
      toast(`Entrada extra de ${brl(amount)} em ${monthLabel(period)}.`, 'ok');
      return done(host);
    }
    case 'extra-del': {
      const house = ensureHouse(data);
      house.extras = (house.extras ?? []).filter((e) => e.id !== el.dataset.value);
      if (!house.extras.length) delete house.extras;
      return done(host);
    }
    case 'bill-mark': {
      const month = el.dataset.month ?? host.month();
      if (!month) return true;
      const house = ensureHouse(data);
      const row = ((house.billPaid ??= {})[month] ??= {});
      const id = el.dataset.key!;
      const before = id in row ? row[id] : undefined;
      if (el.dataset.value === 'auto') delete row[id];
      else row[id] = el.dataset.value === 'yes';
      if (!Object.keys(row).length) delete house.billPaid![month];
      if (el.dataset.value === 'yes') {
        const name = el.closest('li, tr')?.querySelector('b')?.textContent?.trim();
        toast(`${name ? `${name}: ` : ''}marcada como paga.`, 'ok', 7000, {
          label: 'Desfazer',
          run: () => {
            const r = ((ensureHouse(data).billPaid ??= {})[month] ??= {});
            if (before === undefined) delete r[id];
            else r[id] = before;
            if (!Object.keys(r).length) delete ensureHouse(data).billPaid![month];
            host.persist();
            host.rerender();
          },
        });
      }
      return done(host);
    }
    case 'allow-add': {
      const person = val('allow-person');
      const amount = parseMoney(val('allow-amount'));
      if (!person) return fail('Escolha a pessoa.');
      if (amount === null || amount < 0) return fail('Digite quanto a pessoa pode gastar.');
      const house = ensureHouse(data);
      if ((house.allowances ?? []).some((a) => a.person === person)) return fail('Essa pessoa já tem um combinado: mude o valor na tabela.');
      (house.allowances ??= []).push({ id: newId('d'), person, amount, areas: [] });
      toast(`Combinado criado. Conta o gasto nas categorias pessoais (em Família, “Dinheiro da casa e pessoal”).`, 'info');
      return done(host);
    }
    case 'allow-quick': {
      const person = el.dataset.key ?? '';
      const amount = Number(el.dataset.value);
      if (!(data.people ?? []).some((x) => x.id === person) || !(amount > 0)) return true;
      const house = ensureHouse(data);
      if ((house.allowances ?? []).some((a) => a.person === person)) return true;
      (house.allowances ??= []).push({ id: newId('d'), person, amount, areas: [] });
      toast(`Combinado de ${personName(data, person)}: ${brl(amount)} por mês. Ajuste o valor se quiser.`);
      return done(host);
    }
    case 'allow-del': {
      const house = ensureHouse(data);
      house.allowances = (house.allowances ?? []).filter((a) => a.id !== el.dataset.value);
      return done(host);
    }
    case 'res-add': {
      const date = val('res-date');
      const amount = parseMoney(val('res-amount'));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('Escolha a data.');
      if (!amount || amount <= 0) return fail('Digite o valor.');
      const note = val('res-note').trim().slice(0, 120);
      (ensureHouse(data).reserve ??= emptyReserve()).entries.push({ id: newId('g'), date, amount: val('res-kind') === 'out' ? -amount : amount, ...(note ? { note } : {}) });
      return done(host);
    }
    case 'res-del': {
      const r = ensureHouse(data).reserve;
      if (r) r.entries = r.entries.filter((e) => e.id !== el.dataset.value);
      return done(host);
    }
    case 'item-add': {
      const name = val('item-new').trim();
      if (!name) return fail('Digite o nome do item.');
      (ensureHouse(data).items ??= []).push({ id: newId('i'), area: ui.area, name: name.slice(0, 60) });
      return done(host);
    }
    case 'item-del': {
      const house = ensureHouse(data);
      const it = house.items?.find((i) => i.id === el.dataset.value);
      if (!it || !confirm(`Remover o item “${it.name}”?`)) return true;
      house.items = house.items!.filter((i) => i.id !== it.id);
      for (const [k, v] of Object.entries(house.itemKeys ?? {})) if (v === it.id) delete house.itemKeys![k];
      return done(host);
    }
    case 'item-key': {
      const house = ensureHouse(data);
      (house.itemKeys ??= {})[el.dataset.key!] = el.dataset.value!;
      toast('Os próximos lançamentos desta loja usam este item.');
      return done(host);
    }
  }
  return false;
}

/** Conta nova: "valor varia" marca sozinho quando o nome é luz, água ou gás (dá para desmarcar). */
export function houseInput(el: HTMLInputElement): void {
  // mexeu na caixa: a escolha é da pessoa, o nome não muda mais
  if (el.id === 'bill-variable') el.dataset.touched = '1';
  if (el.id !== 'bill-name') return;
  const box = document.getElementById('bill-variable') as HTMLInputElement | null;
  if (!box || box.dataset.touched) return;
  box.checked = VARIABLE_BILL.test(el.value.trim());
}

export function houseChange(action: string, el: HTMLInputElement | HTMLSelectElement, host: HouseHost): boolean {
  const data = host.data();
  // % inteira de 0 a 100; vazio ou 0 = sem meta; decimal ou fora de 0–100 é recusado com aviso
  const intPct = (s: string): number | undefined | null => {
    const t = s.trim();
    if (!t) return undefined;
    const n = Number(t);
    if (!Number.isInteger(n) || n < 0 || n > 100) return null;
    return n > 0 ? n : undefined;
  };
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
        delete s.day;
        delete s.dayRule;
        Object.assign(s, parseWhen(el.value));
      }
      return done(host, true);
    }
    case 'inc-received': {
      const month = host.month();
      if (!month) return true;
      const id = el.dataset.key!;
      const house = ensureHouse(data);
      const row = (house.received[month] ??= {});
      if (!el.value.trim()) delete row[id];
      else {
        const v = parseMoney(el.value);
        if (v === null || v < 0) return fail('Valor inválido.');
        row[id] = v;
      }
      if (!Object.keys(row).length) delete house.received[month];
      return done(host, true);
    }
    case 'inc-key': {
      const keys = ensureHouse(data).incomeKeys;
      if (el.value) keys[el.dataset.key!] = el.value;
      else delete keys[el.dataset.key!];
      return done(host);
    }
    case 'cat-area':
      setCategoryArea(ensureHouse(data), el.dataset.key!, el.value);
      return done(host);
    case 'area-name': {
      const a = ensureHouse(data).areas.find((x) => x.id === el.dataset.key);
      if (a && el.value.trim()) a.name = el.value.trim().slice(0, 60);
      return done(host, true);
    }
    case 'area-target': {
      const a = ensureHouse(data).areas.find((x) => x.id === el.dataset.key);
      if (!a) return true;
      const t = intPct(el.value);
      if (t === null) {
        toast('A % precisa ser um número inteiro de 0 a 100.', 'error');
        return done(host);
      }
      if (t) a.target = t;
      else delete a.target;
      return done(host, true);
    }
    case 'salary-mark': {
      const house = ensureHouse(data);
      const m = el.dataset.value ?? '';
      const k = el.dataset.key ?? '';
      if (!/^\d{4}-\d{2}$/.test(m) || !k) return true;
      const set = new Set(house.salaryDone?.[m] ?? []);
      if ((el as HTMLInputElement).checked) set.add(k);
      else set.delete(k);
      house.salaryDone ??= {};
      if (set.size) house.salaryDone[m] = [...set];
      else delete house.salaryDone[m];
      if (!Object.keys(house.salaryDone).length) delete house.salaryDone;
      return done(host, true);
    }
    case 'balance-now': {
      const house = ensureHouse(data);
      const v = el.value.trim() ? parseMoney(el.value) : null;
      if (v === null) delete house.balanceNow;
      else house.balanceNow = { date: today(), value: v };
      return done(host, true);
    }
    case 'invest-when': {
      const house = ensureHouse(data);
      if (el.value === 'fim') house.investWhen = 'fim';
      else delete house.investWhen;
      return done(host, true);
    }
    case 'transfer-kind': {
      const house = ensureHouse(data);
      const id = el.dataset.key ?? '';
      if (!id) return true;
      if (el.value === 'investimento') (house.transferKind ??= {})[id] = 'investimento';
      else if (house.transferKind) {
        delete house.transferKind[id];
        if (!Object.keys(house.transferKind).length) delete house.transferKind;
      }
      return done(host, true);
    }
    case 'buffer-choice': {
      const house = ensureHouse(data);
      const m = el.dataset.value ?? '';
      if (!/^\d{4}-\d{2}$/.test(m)) return true;
      if (el.value === 'acumular') (house.bufferChoice ??= {})[m] = 'acumular';
      else if (house.bufferChoice) {
        delete house.bufferChoice[m];
        if (!Object.keys(house.bufferChoice).length) delete house.bufferChoice;
      }
      return done(host, true);
    }
    case 'save-target': {
      const house = ensureHouse(data);
      const t = intPct(el.value);
      if (t === null) {
        toast('A % precisa ser um número inteiro de 0 a 100.', 'error');
        return done(host);
      }
      if (t) house.saveTarget = t;
      else delete house.saveTarget;
      return done(host, true);
    }
    case 'fix-cat': {
      const house = ensureHouse(data);
      const set = new Set(fixedCats(house));
      if ((el as HTMLInputElement).checked) set.add(el.dataset.key!);
      else set.delete(el.dataset.key!);
      house.fixedCats = [...set];
      return done(host);
    }
    case 'fix-key':
      (ensureHouse(data).fixedKeys ??= {})[el.dataset.key!] = (el as HTMLInputElement).checked;
      return done(host);
    case 'bill-edit': {
      const b = ensureHouse(data).bills?.find((x) => x.id === el.dataset.key);
      if (!b) return true;
      const f = el.dataset.field;
      if (f === 'name') b.name = el.value.trim().slice(0, 60) || b.name;
      else if (f === 'amount') {
        const v = parseMoney(el.value);
        if (v === null || v < 0) toast('Valor inválido.', 'error');
        else b.amount = v;
      } else if (f === 'day') {
        delete b.day;
        delete b.dayRule;
        Object.assign(b, parseWhen(el.value));
      } else if (f === 'from' || f === 'until') {
        const m = el.value.trim();
        if (/^\d{4}-\d{2}$/.test(m)) b[f] = m;
        else delete b[f];
        if (b.from && b.until && b.from > b.until) toast('O “até” ficou antes do “de”: a conta não vale em nenhum mês.', 'error');
      } else if (f === 'match') {
        const m = el.value.trim().slice(0, 80);
        if (m) b.match = m;
        else delete b.match;
      } else if (f === 'payer') {
        if (el.value && (data.people ?? []).some((x) => x.id === el.value)) b.payer = el.value;
        else delete b.payer;
      } else if (f === 'onCard') {
        if ((el as HTMLInputElement).checked) b.onCard = true;
        else delete b.onCard;
      } else if (f === 'variable') {
        if ((el as HTMLInputElement).checked) b.variable = true;
        else delete b.variable;
      }
      return done(host, true);
    }
    case 'allow-amount': {
      const a = ensureHouse(data).allowances?.find((x) => x.id === el.dataset.key);
      const v = parseMoney(el.value);
      if (!a || v === null || v < 0) return fail('Valor inválido.');
      a.amount = v;
      return done(host, true);
    }
    case 'area-personal': {
      const a = ensureHouse(data).areas.find((x) => x.id === el.dataset.key);
      if (!a) return true;
      if (el instanceof HTMLSelectElement ? el.value === 'pessoal' : (el as HTMLInputElement).checked) a.personal = true;
      else delete a.personal;
      return done(host);
    }
    case 'personal-on-card': {
      const house = ensureHouse(data);
      const set = new Set(house.personalOnCard ?? []);
      if ((el as HTMLInputElement).checked) set.add(el.dataset.value!);
      else set.delete(el.dataset.value!);
      if (set.size) house.personalOnCard = [...set];
      else delete house.personalOnCard;
      return done(host);
    }
    case 'card-extra': {
      const house = ensureHouse(data);
      const v = el.value.trim() ? parseMoney(el.value) : 0;
      if (v === null || v < 0) {
        toast('Valor inválido: digite um valor em reais (ex.: 1.500,00).', 'error');
        return done(host);
      }
      if (v) house.cardExtra = v;
      else delete house.cardExtra;
      return done(host, true);
    }
    case 'house-account': {
      const house = ensureHouse(data);
      const set = new Set(house.houseAccounts ?? []);
      if ((el as HTMLInputElement).checked) set.add(el.dataset.value!);
      else set.delete(el.dataset.value!);
      if (set.size) house.houseAccounts = [...set];
      else delete house.houseAccounts;
      return done(host);
    }
    case 'personal-cat': {
      const house = ensureHouse(data);
      const set = new Set(personalCats(house));
      if ((el as HTMLInputElement).checked) set.add(el.dataset.value!);
      else set.delete(el.dataset.value!);
      house.personalCats = [...set];
      return done(host);
    }
    case 'res-field': {
      const r = (ensureHouse(data).reserve ??= emptyReserve());
      const v = el.value.trim() ? parseMoney(el.value) : 0;
      if (v === null || v < 0) return fail('Valor inválido.');
      if (el.dataset.field === 'goal') {
        if (v) r.goal = v;
        else delete r.goal;
      } else r.initial = v;
      return done(host, true);
    }
    case 'res-auto':
      (ensureHouse(data).reserve ??= emptyReserve()).fromStatements = (el as HTMLInputElement).checked;
      return done(host);
    case 'item-name': {
      const it = ensureHouse(data).items?.find((i) => i.id === el.dataset.key);
      if (it && el.value.trim()) it.name = el.value.trim().slice(0, 60);
      return done(host, true);
    }
    case 'item-tx': {
      const id = el.dataset.key!;
      const notes = (data.notes ??= {});
      const n = cleanNote({ ...(notes[id] ?? {}), item: el.value });
      if (n) notes[id] = n;
      else delete notes[id];
      return done(host);
    }
  }
  return false;
}

/** No resumo de uma fatura ou extrato: quanto é da casa e quanto é pessoal de cada um; na fatura da casa, o teto do cartão. */
export function docSplitCard(data: AppData, st: Statement): string {
  if (!(data.people ?? []).length) return '';
  const rl = rules(data);
  const txs = personalTxs(data, st.period, rl).filter((t) => t.st.id === st.id);
  if (!txs.length) return '';
  const house = sum(txs.filter((t) => !t.personal).map((t) => t.value));
  const per = new Map<string, number>();
  for (const t of txs.filter((x) => x.personal)) per.set(t.person, (per.get(t.person) ?? 0) + t.value);
  const lines = [
    `<li class="rcv-person"><span>Da casa (mercado, contas…) <button class="btn small" data-action="doc-scope" data-value="casa">ver</button></span><span class="num">${brl(house)}</span></li>`,
    ...[...per.entries()].sort((a, b) => b[1] - a[1]).map(([id, v]) => `<li class="rcv-person"><span>Pessoal · ${esc(id ? personName(data, id) : 'sem pessoa definida')} <button class="btn small" data-action="doc-scope" data-value="pessoal:${esc(id || '-')}">ver</button></span><span class="num">${brl(v)}</span></li>`),
  ].join('');
  let teto = '';
  const ha = houseOf(data).houseAccounts ?? [];
  if (st.kind === 'fatura' && st.dueDate && ha.length && isHouseDoc(data, st)) {
    const due = st.dueDate.slice(0, 7);
    const sv = splitView(data, due, rl);
    const total = sum(txs.map((t) => t.value));
    if (sv.ceiling)
      teto = total > sv.ceiling
        ? callout('bad', `Esta fatura tem ${brl(total)} em compras: <b>${brl(total - sv.ceiling)} acima do teto</b> do cartão da casa (${brl(sv.ceiling)}).`)
        : callout('good', `Dentro do teto do cartão da casa: ${brl(total)} de ${brl(sv.ceiling)}.`);
    if (sv.ceiling && !houseOf(data).cardExtra) teto += '<p class="muted small">O teto ainda não inclui mercado, farmácia e outros gastos da casa no cartão: preencha “Outros gastos da casa no cartão” em <button class="btn small" data-action="tab" data-value="familia">Família</button>.</p>';
  }
  return `<section class="card"><header><h2>Da casa × pessoal</h2><span class="sub">pelas áreas “de cada um” e pelo que foi marcado em cada lançamento</span></header>
    <ul class="list">${lines}</ul>${teto}
    <p class="note"><button class="btn small" data-action="tab" data-value="plano">Ver na Divisão do salário</button> Para mudar um lançamento, use “Anotar” em Transações e escolha “Da casa” ou “Pessoal”.</p></section>`;
}
