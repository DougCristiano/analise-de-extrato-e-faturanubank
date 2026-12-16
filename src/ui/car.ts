// Tela "Meu carro": previsto × real do mês, parcelas, vencimentos, projeção, ano para trás e o cadastro (tudo editável depois).
import type { AppData, Car, CarCost } from '../core/types.ts';
import { parseRules } from '../core/categories.ts';
import { brl, dateBR, decimalBR, monthLabel, plural } from '../core/format.ts';
import { beginMonth, byMember, carAccum, carMonth, carSpan, costAmount, costStart, LOAN_ID, loanCandidates, loanStatus, missingInfo, newCar, newTrack, OTHER_ID, TRACK_TEMPLATES, upcoming, warranty, type CarRow } from '../core/car.ts';
import { addMonths, parseMoney, sum } from '../core/text.ts';
import { columns, hbars } from './charts.ts';
import { hasPeriod, monthPeriods } from '../core/month.ts';
import { addLoanBill, loansWithoutBill } from '../core/houseplan.ts';
import { houseOf } from '../core/house.ts';
import { esc, toast } from './dom.ts';

export interface CarHost {
  data(): AppData;
  month(): string | undefined;
  categories(): string[];
  rerender(): void;
  persist(): void;
  go(tab: string): void;
}

const svg = (d: string) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const CAR_ICON = svg('<path d="M5 17h14M3 13l2-5a2 2 0 0 1 2-1.3h10A2 2 0 0 1 19 8l2 5v4a1 1 0 0 1-1 1h-1M4 18H3v-5h18"/><circle cx="7.5" cy="16.5" r="1.5"/><circle cx="16.5" cy="16.5" r="1.5"/>');

const ui = { car: '', track: '', mode: 'car' as 'car' | 'track', creating: false, period: '', year: '', edit: false };

// lembra se o cadastro está aberto pelo próprio evento do <details> (o clique pode chegar depois do abre/fecha)
if (typeof document !== 'undefined')
  document.addEventListener(
    'toggle',
    (e) => {
      const t = e.target as HTMLDetailsElement;
      if (t?.id === 'car-edit') ui.edit = t.open;
    },
    true,
  );

export const TRACK_ICON = svg('<path d="M4 7h16M4 12h16M4 17h10"/><circle cx="19" cy="17" r="2"/>');

/** Lista em uso: carros ou abas personalizadas. */
const list = (data: AppData): Car[] => (ui.mode === 'track' ? (data.tracks ?? []) : (data.cars ?? []));
const isTrack = () => ui.mode === 'track';
const noun = () => (isTrack() ? 'desta aba' : 'deste carro');

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const money = (c?: number) => (c === undefined ? '' : decimalBR(c));
const EVERY: [number, string][] = [
  [1, 'Todo mês'],
  [3, 'A cada 3 meses'],
  [6, 'A cada 6 meses'],
  [12, 'Uma vez por ano'],
  [24, 'A cada 2 anos'],
];
const everyLabel = (n: number) => EVERY.find(([k]) => k === n)?.[1] ?? `A cada ${n} meses`;

function selected(data: AppData): Car | undefined {
  const cars = list(data);
  const id = isTrack() ? ui.track : ui.car;
  return cars.find((c) => c.id === id) ?? cars[0];
}

function plannedCell(r: CarRow): string {
  if (!r.planned) return '<span class="muted">—</span>';
  const tag = r.planned.provision && r.id === LOAN_ID ? ' <span class="badge muted" title="Preencha a data da 1ª parcela para numerar as parcelas e ver a última">sem data da 1ª</span>' : r.planned.provision ? ' <span class="badge muted" title="Sem mês definido: valor dividido por mês, como reserva">reserva</span>' : r.planned.part ? ` <span class="badge muted">cota ${r.planned.part[0]}/${r.planned.part[1]}</span>` : '';
  return `${brl(r.planned.value)}${tag}`;
}

function rowHtml(r: CarRow, car: Car, period: string, hasData: boolean): string {
  const name = r.id === LOAN_ID && r.n ? (car.loan!.count ? `Parcela ${r.n}/${car.loan!.count}` : `Parcela ${r.n}`) : r.name;
  const tip = r.txs.length ? r.txs.map((t) => `${dateBR(t.tx.date)} ${t.tx.desc} — ${brl(t.value)}`).join('\n') : '';
  const placeholder = r.auto !== undefined ? decimalBR(r.auto) : hasData ? '0,00' : 'digite';
  const diff = r.real !== undefined && r.planned ? r.real - r.planned.value : undefined;
  const diffCell = diff === undefined ? '<span class="muted">—</span>' : `<span class="${diff > 0 ? 'lvl-text lvl-over' : diff < 0 ? 'lvl-text lvl-ok' : ''}">${diff > 0 ? '+' : ''}${brl(diff)}</span>`;
  return `<tr><td><b>${esc(name)}</b>${r.txs.length ? `<div class="muted small" data-tip="${esc(tip)}">${plural(r.txs.length, 'lançamento')} no extrato/fatura</div>` : ''}${r.manual !== undefined ? '<div class="muted small">valor digitado</div>' : ''}</td>
    <td class="num right">${plannedCell(r)}</td>
    <td class="right"><input class="num car-money" type="text" inputmode="decimal" data-action="car-actual" data-cost="${esc(r.id)}" data-period="${period}" value="${r.manual !== undefined ? money(r.manual) : ''}" placeholder="${placeholder}" aria-label="Valor real de ${esc(name)}"></td>
    <td class="num right">${diffCell}</td></tr>`;
}

/** Diferença só dos itens com previsto e real, e à parte o real que não tinha previsto (ex.: combustível sem valor). */
function totalDiff(rows: CarRow[]): string {
  const real = sum(rows.map((r) => r.real ?? 0));
  const planned = sum(rows.map((r) => r.planned?.value ?? 0));
  // sem nenhum real (mês futuro ou sem documentos): não há diferença, só previsto
  if ((!real && !planned) || rows.every((r) => r.real === undefined)) return '<span class="muted">—</span>';
  const d = real - planned;
  const extra = sum(rows.filter((r) => r.real && !r.planned).map((r) => r.real!));
  const pending = sum(rows.filter((r) => r.planned && r.real === undefined).map((r) => r.planned!.value));
  const parts = [extra ? `${brl(extra)} sem previsto` : '', pending ? `${brl(pending)} previsto ainda sem real` : ''].filter(Boolean);
  return `<span class="${d > 0 ? 'lvl-text lvl-over' : d < 0 ? 'lvl-text lvl-ok' : ''}">${d > 0 ? '+' : ''}${brl(d)}</span>${parts.length ? `<div class="muted small">inclui ${parts.join(' e ')}</div>` : ''}`;
}

function field(label: string, html: string, hint = ''): string {
  return `<label class="field"><span>${label}</span>${html}${hint ? `<small class="muted">${hint}</small>` : ''}</label>`;
}
const input = (action: string, value: string, attrs = '') => `<input type="text" data-action="${action}" value="${esc(value)}" ${attrs}>`;
const moneyIn = (path: string, v?: number, ph = '0,00') => input('car-set', money(v), `data-field="${path}" data-kind="money" inputmode="decimal" placeholder="${ph}"`);

function costEditor(car: Car, c: CarCost): string {
  const p = `cost.${c.id}`;
  const amt = costAmount(car, c);
  return `<div class="card car-cost"><header><h3>${esc(c.name)}</h3><button class="btn small danger" data-action="car-cost-del" data-cost="${esc(c.id)}">Remover</button></header>
    <div class="filters exp-filters">
      ${field('Nome', input('car-set', c.name, `data-field="${p}.name"`))}
      ${field('Valor previsto (R$)', moneyIn(`${p}.amount`, c.amount), c.amount === undefined && c.pct && car.price ? `vazio: usando ${c.pct}% do preço (${brl(amt!)})` : c.amount !== undefined && c.pct ? `vale este valor (a % do preço fica de lado)` : '')}
      ${field('Faixa: mínimo', moneyIn(`${p}.min`, c.min))}
      ${field('Faixa: máximo', moneyIn(`${p}.max`, c.max), c.amount === undefined && c.min !== undefined && c.max !== undefined ? 'previsto = meio da faixa' : '')}
      ${car.kind ? '' : field('% do preço do carro', input('car-set', c.pct ? String(c.pct).replace('.', ',') : '', `data-field="${p}.pct" data-kind="pct" inputmode="decimal" placeholder="ex.: 4"`), 'para IPVA; vence o valor fixo')}${car.members?.length ? field('De quem', `<select data-action="car-set" data-field="${p}.who"><option value="">Geral (de todos)</option>${car.members.map((w) => `<option${w === c.who ? ' selected' : ''}>${esc(w)}</option>`).join('')}</select>`) : ''}
      ${field('Frequência', `<select data-action="car-set" data-field="${p}.every" data-kind="int">${[...EVERY, ...(EVERY.some(([k]) => k === c.every) ? [] : [[c.every, everyLabel(c.every)] as [number, string]])].map(([k, l]) => `<option value="${k}"${k === c.every ? ' selected' : ''}>${l}</option>`).join('')}</select>`)}
      ${c.every > 1 ? field('Primeiro vencimento', `<input type="month" data-action="car-set" data-field="${p}.start" value="${esc(c.start ?? '')}">`, c.start ? '' : costStart(car, c) && !car.kind ? `pela retirada: ${monthLabel(costStart(car, c)!)}` : 'sem mês: vira reserva mensal') : ''}
      ${c.every > 1 ? field('Dividir em cotas', `<select data-action="car-set" data-field="${p}.splits" data-kind="int">${[1, 2, 3, 4, 5, 6, 10].map((n) => `<option value="${n}"${(c.splits ?? 1) === n ? ' selected' : ''}>${n === 1 ? 'Cota única' : `${n} cotas mensais`}</option>`).join('')}</select>`) : ''}
      ${field('Categorias que contam como real', input('car-set', c.cats.join(', '), `data-field="${p}.cats" list="car-cats" placeholder="ex.: Seguros"`), 'separe por vírgula')}
      ${field('Texto que identifica o pagamento', input('car-set', c.match ?? '', `data-field="${p}.match" placeholder="ex.: ipva | porto seguro"`), 'use | para alternativas')}
    </div></div>`;
}

function editor(car: Car, host: CarHost): string {
  const cats = host.categories();
  const l = car.loan;
  if (car.kind) return trackEditor(car, cats);
  return `<details class="card no-print" id="car-edit"${ui.edit ? ' open' : ''}><summary data-action="car-edit-toggle"><h2 style="display:inline">Cadastro do carro</h2> <span class="muted small">tudo é opcional: preencha o que já sabe, o resto depois (clique para abrir ou fechar)</span></summary>
    <datalist id="car-cats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
    <h3>Carro</h3>
    <div class="filters exp-filters">
      ${field('Apelido', input('car-set', car.name, 'data-field="name"'))}
      ${field('Modelo', input('car-set', car.model ?? '', 'data-field="model" placeholder="marca, modelo, versão, ano"'))}
      ${field('Preço (R$)', moneyIn('price', car.price))}
      ${field('Retirada', `<input type="date" data-action="car-set" data-field="pickup" value="${esc(car.pickup ?? '')}">`, 'início da garantia e das revisões')}
      ${field('Garantia (anos)', input('car-set', car.warrantyYears ? String(car.warrantyYears) : '', 'data-field="warrantyYears" data-kind="int" inputmode="numeric"'))}
      ${field('Reserva pós-garantia: mín.', moneyIn('reserveMin', car.reserveMin))}
      ${field('Reserva pós-garantia: máx.', moneyIn('reserveMax', car.reserveMax))}
    </div>
    <h3>Financiamento</h3>
    <div class="filters exp-filters">
      ${field('Parcela (R$)', moneyIn('loan.amount', l?.amount))}
      ${field('Número de parcelas', input('car-set', l?.count ? String(l.count) : '', 'data-field="loan.count" data-kind="int" inputmode="numeric" placeholder="ex.: 48"'))}
      ${field('Vencimento da 1ª parcela', `<input type="date" data-action="car-set" data-field="loan.first" value="${esc(l?.first ?? '')}">`)}
      ${field('Texto que identifica a parcela no extrato', input('car-set', l?.match ?? '', 'data-field="loan.match" placeholder="ex.: volkswagen | banco vw"'), 'nome do banco no boleto ou débito')}
    </div>
    <h3>Gastos únicos <span class="muted small">(entrada, acessórios: entram no acumulado, não no mês)</span></h3>
    ${car.oneOffs.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>O quê</th><th>Valor (R$)</th><th>Data</th><th></th></tr></thead><tbody>${car.oneOffs.map((o) => `<tr><td>${input('car-set', o.name, `data-field="one.${o.id}.name" aria-label="Nome"`)}</td><td>${moneyIn(`one.${o.id}.amount`, o.amount)}</td><td><input type="date" data-action="car-set" data-field="one.${o.id}.date" value="${esc(o.date ?? '')}" aria-label="Data"></td><td><button class="btn small" data-action="car-one-del" data-value="${esc(o.id)}" aria-label="Remover">×</button></td></tr>`).join('')}</tbody></table></div>` : ''}
    <button class="btn small" data-action="car-one-add">+ Gasto único</button>
    <h3>Custos previstos</h3>
    <div class="stack">${car.costs.map((c) => costEditor(car, c)).join('')}</div>
    <div class="row-actions"><button class="btn small" data-action="car-cost-add">+ Custo</button><button class="btn small danger" data-action="car-del">Excluir este carro</button></div>
  </details>`;
}

function trackEditor(car: Car, cats: string[]): string {
  return `<details class="card no-print" id="car-edit"${ui.edit ? ' open' : ''}><summary data-action="car-edit-toggle"><h2 style="display:inline">Configurar esta aba</h2> <span class="muted small">nome, membros, o que entra e os custos previstos (clique para abrir ou fechar)</span></summary>
    <datalist id="car-cats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
    <div class="filters exp-filters">
      ${field('Nome da aba', input('car-set', car.name, 'data-field="name"'))}
      ${field('Acompanhar desde', `<input type="month" data-action="car-set" data-field="created" value="${esc(car.created ?? '')}">`, 'gastos antes deste mês não entram')}
      ${field('Membros', input('car-set', (car.members ?? []).join(', '), 'data-field="members" placeholder="ex.: Thor, Mel"'), 'separe por vírgula; cada custo pode ser de um membro')}
      ${field('Categorias que entram em “Outros”', input('car-set', (car.otherCats ?? []).join(', '), 'data-field="otherCats" list="car-cats" placeholder="ex.: Pets e veterinário"'), 'gastos destas categorias que não são de nenhum custo abaixo')}
      ${field('Texto que também entra em “Outros”', input('car-set', car.otherMatch ?? '', 'data-field="otherMatch" placeholder="ex.: petz | cobasi"'), 'use | para alternativas')}
    </div>
    <h3>Gastos únicos <span class="muted small">(compra do animal, cama, castração: entram no acumulado, não no mês)</span></h3>
    ${car.oneOffs.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>O quê</th><th>Valor (R$)</th><th>Data</th><th></th></tr></thead><tbody>${car.oneOffs.map((o) => `<tr><td>${input('car-set', o.name, `data-field="one.${o.id}.name" aria-label="Nome"`)}</td><td>${moneyIn(`one.${o.id}.amount`, o.amount)}</td><td><input type="date" data-action="car-set" data-field="one.${o.id}.date" value="${esc(o.date ?? '')}" aria-label="Data"></td><td><button class="btn small" data-action="car-one-del" data-value="${esc(o.id)}" aria-label="Remover">×</button></td></tr>`).join('')}</tbody></table></div>` : ''}
    <button class="btn small" data-action="car-one-add">+ Gasto único</button>
    <h3>Custos previstos</h3>
    ${car.costs.length ? '' : '<p class="muted">Nenhum custo ainda. Crie um para cada gasto que se repete (todo mês, a cada 3 meses, uma vez por ano…).</p>'}
    <div class="stack">${car.costs.map((c) => costEditor(car, c)).join('')}</div>
    <div class="row-actions"><button class="btn small" data-action="car-cost-add">+ Custo</button><button class="btn small danger" data-action="car-del">Excluir esta aba</button></div>
  </details>`;
}

/** Abas personalizadas no menu lateral. */
export function trackNav(data: AppData, activeTab: string): string {
  return `${(data.tracks ?? []).map((t) => `<button class="nav-item" data-action="car-track-open" data-value="${esc(t.id)}" aria-current="${activeTab === 'aba' && t.id === (ui.track || data.tracks![0].id) && !ui.creating ? 'page' : 'false'}">${TRACK_ICON}<span class="nav-label">${esc(t.name)}</span></button>`).join('')}<button class="nav-item" data-action="car-track-new" aria-current="${activeTab === 'aba' && (ui.creating || !(data.tracks ?? []).length) ? 'page' : 'false'}">${TRACK_ICON}<span class="nav-label">+ Nova aba</span></button>`;
}

function trackCreate(data: AppData): string {
  const first = monthPeriods(data).sort()[0] ?? todayIso().slice(0, 7);
  return `<div class="page-head"><div><h1>Nova aba</h1><div class="meta">Uma aba para acompanhar qualquer coisa com gastos que se repetem: cachorros, escola, casa da praia, um hobby. Cada aba mostra o previsto × real do mês, os próximos vencimentos e o ano.</div></div></div>
    <div class="stack"><section class="card"><div class="filters exp-filters">
      ${field('Começar com', `<select id="track-tpl" style="max-width:100%">${Object.entries(TRACK_TEMPLATES).map(([k, t]) => `<option value="${k}" title="${esc(t.hint)}">${esc(t.label)}</option>`).join('')}</select>`, `animais já vem com ${TRACK_TEMPLATES.pets.hint}`)}
      ${field('Nome', `<input type="text" id="track-name" maxlength="60" placeholder="ex.: Cachorros">`, 'vazio: o nome do modelo')}
      ${field('Acompanhar desde', `<input type="month" id="track-since" value="">`, `vazio: a partir do primeiro mês com gasto desta aba nos documentos (ou deste mês, se não houver)${first ? `; documentos desde ${monthLabel(first)}` : ''}`)}
    </div>
    <div class="row-actions"><button class="btn primary" data-action="car-track-create">Criar aba</button>${(data.tracks ?? []).length ? '<button class="btn" data-action="car-track-cancel">Cancelar</button>' : ''}</div>
    <p class="note">Tudo pode ser mudado depois: nome, membros (ex.: cada cachorro), custos, valores e o que identifica cada gasto no extrato. As abas só mostram os gastos de outro jeito: nada muda na Divisão do salário, nas áreas ou nos orçamentos.</p></section></div>`;
}

/** Tela de uma aba personalizada (mesmo motor do carro). */
export function renderTrack(host: CarHost): string {
  ui.mode = 'track';
  const data = host.data();
  if (ui.creating || !(data.tracks ?? []).length) return trackCreate(data);
  return body(host);
}

export function renderCar(host: CarHost): string {
  ui.mode = 'car';
  return body(host);
}

function body(host: CarHost): string {
  const data = host.data();
  const cars = list(data);
  const car = selected(data);
  const t = todayIso();
  if (!ui.period) ui.period = host.month() && host.month()! > t.slice(0, 7) ? host.month()! : t.slice(0, 7);
  const head = (right = '') =>
    isTrack()
      ? `<div class="page-head"><div><h1>${esc(car?.name ?? 'Aba')}</h1><div class="meta">Quanto custa por mês, previsto e real (das faturas e extratos), e o que vem pela frente.</div></div>${right}</div>`
      : `<div class="page-head"><div><h1>Meu carro</h1><div class="meta">Quanto o carro custa por mês, previsto e real, e o que vem pela frente.</div></div>${right}</div>`;
  if (!car) {
    const cand = loanCandidates(data)[0];
    const sug = cand
      ? `<section class="card"><header><h2>Parece um financiamento</h2></header><p><b>${esc(cand.desc)}</b>: ${brl(cand.amount)} em ${dateBR(cand.date)}${cand.months > 1 ? ` (aparece em ${plural(cand.months, 'mês', 'meses')})` : ''}. Se for a parcela do carro, cadastre já com ela: o valor e o texto que identifica o pagamento ficam preenchidos; o número de parcelas e a data da 1ª você completa depois.</p>
        <div class="row-actions"><button class="btn primary" data-action="car-add" data-value="loan">Cadastrar carro com esta parcela</button><button class="btn" data-action="car-add">Cadastrar sem financiamento</button></div></section>`
      : '';
    return `${head()}<div class="stack">${sug}<section class="card"><p>Cadastre o carro uma vez; valores, datas e o financiamento podem ser preenchidos depois, quando você souber. O gasto real vem sozinho das faturas e extratos (posto, IPVA, seguro, parcela) e qualquer valor pode ser digitado à mão.</p>${cand ? '' : '<button class="btn primary" data-action="car-add">Cadastrar carro</button>'}</section></div>`;
  }
  if (isTrack()) ui.track = car.id;
  else ui.car = car.id;
  const rules = parseRules(data.rulesText).rules;
  const p = ui.period;
  const nav = `<div class="row-actions no-print">${cars.length > 1 && !isTrack() ? `<select data-action="car-pick" aria-label="Carro">${cars.map((c) => `<option value="${esc(c.id)}"${c.id === car.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>` : ''}
    <div class="month-picker"><button class="btn icon" data-action="car-month" data-value="${addMonths(p, -1)}" aria-label="Mês anterior">‹</button><span class="month-label">${monthLabel(p)}</span><button class="btn icon" data-action="car-month" data-value="${addMonths(p, 1)}" aria-label="Próximo mês">›</button></div>
    ${p !== t.slice(0, 7) ? `<button class="btn small" data-action="car-month" data-value="${t.slice(0, 7)}">Hoje</button>` : ''}${isTrack() ? '' : '<button class="btn small" data-action="car-add">+ Carro</button>'}</div>`;

  const m = carMonth(data, car, p, rules);
  const loan = loanStatus(data, car, t, rules);
  const acc = carAccum(data, car, t, rules);
  const w = warranty(car, t);
  const missing = missingInfo(car);

  const kpis = `<div class="grid kpis">
    <div class="card kpi"><div class="kpi-label">Custo de ${monthLabel(p)}</div><div class="kpi-value num">${brl(m.planned)}</div><div class="kpi-sub">previsto${m.real || m.hasData ? ` · real até agora ${brl(m.real)}` : ''}</div></div>
    <div class="card kpi"><div class="kpi-label">Acumulado${acc.from ? ` desde ${monthLabel(acc.from)}` : ''}</div><div class="kpi-value num">${brl((acc.span?.real ?? 0) + acc.oneOffs)}</div><div class="kpi-sub">${acc.span ? `${brl(acc.span.real)} nos meses` : 'sem meses ainda'}${acc.oneOffs ? ` + ${brl(acc.oneOffs)} de gastos únicos` : ''}</div></div>
    ${loan ? `<div class="card kpi"><div class="kpi-label">Parcelas</div><div class="kpi-value num">${loan.paid} de ${loan.count}</div><div class="kpi-sub">pagas até hoje · ${loan.remaining} restantes · falta ${brl(loan.left)}${loan.lastMonth ? ` · última em ${monthLabel(loan.lastMonth)}` : ''}</div></div>` : ''}
    ${w ? `<div class="card kpi"><div class="kpi-label">Garantia</div><div class="kpi-value num">${w.monthsLeft ? plural(w.monthsLeft, 'mês', 'meses') : 'encerrada'}</div><div class="kpi-sub">até ${dateBR(w.end)}</div></div>` : ''}
  </div>`;

  const alerts: string[] = [];
  if (missing.length) alerts.push(`Para completar quando souber: ${missing.join(', ')}. Enquanto isso, o que não tem valor fica fora do previsto e o que não tem mês vira reserva mensal. <button class="btn small" data-action="car-edit-open">Preencher</button>`);
  if (w && w.loanAfter) {
    const reserve = car.reserveMin || car.reserveMax ? ` Reserva sugerida: ${car.reserveMin && car.reserveMax ? `${brl(car.reserveMin)} a ${brl(car.reserveMax)}` : brl((car.reserveMin || car.reserveMax)!)}.` : '';
    alerts.push(`A garantia acaba em ${dateBR(w.end)}: as últimas ${w.loanAfter} parcelas (${monthLabel(w.afterFrom!)} a ${monthLabel(w.afterTo!)}) ficam sem garantia de fábrica.${reserve} <button class="btn small" data-action="car-go-reserve">Ver Guardado</button>`);
  } else if (w && w.monthsLeft > 0 && w.monthsLeft <= 6) alerts.push(`A garantia acaba em ${dateBR(w.end)} (faltam ${plural(w.monthsLeft, 'mês', 'meses')}): bom momento para uma revisão completa.`);
  if (car.loan?.amount && loansWithoutBill(data, houseOf(data)).some((l) => l.carId === car.id))
    alerts.push(`A parcela (${brl(car.loan.amount)}) não está nas Contas da casa, então a Divisão do salário não a desconta do Livre. <button class="btn small" data-action="car-loan-bill">Incluir nas contas da casa</button>`);
    if (loan?.missing.length) alerts.push(`Parcela sem pagamento encontrado em ${loan.missing.map(monthLabel).join(', ')}. Se foi paga por outro banco, digite o valor real no mês; se aparece no extrato com outro nome, ajuste o texto que identifica a parcela.`);
  const alertsHtml = alerts.length ? `<section class="card"><header><h2>Avisos</h2></header><ul class="bullets">${alerts.map((a) => `<li>${a}</li>`).join('')}</ul></section>` : '';

  const begin = beginMonth(car);
  const beforeCar = !!begin && p < begin && hasPeriod(data, p);
  const monthCard = `<section class="card"><header><h2>${monthLabel(p)}: previsto × real</h2></header>
    <div class="table-wrap"><table class="data"><thead><tr><th>Item</th><th class="right">Previsto</th><th class="right">Real</th><th class="right">Diferença</th></tr></thead>
    <tbody>${m.rows.map((r) => rowHtml(r, car, p, m.hasData)).join('')}</tbody>
    <tfoot><tr><td><b>Total</b></td><td class="num right"><b>${brl(m.planned)}</b></td><td class="num right"><b>${m.real || m.hasData ? brl(m.real) : '—'}</b></td><td class="num right">${totalDiff(m.rows)}</td></tr></tfoot></table></div>
    <p class="note">${m.hasData ? 'O real vem das faturas e extratos deste mês (o número cinza no campo). Digite um valor para substituir; apague para voltar ao automático.' : beforeCar ? (isTrack() ? `Este mês é antes do “acompanhar desde” desta aba (${monthLabel(begin!)}), então os gastos dos documentos não entram aqui. Para incluir, mude o “acompanhar desde” em Configurar esta aba.` : `Este mês é antes do início deste carro (${monthLabel(begin!)}: ${car.pickup || car.loan?.first ? 'retirada ou 1ª parcela' : 'mês do cadastro'}), então os gastos com carro dos documentos não entram aqui. Se o carro já era seu antes, preencha a data de retirada no cadastro.`) : 'Ainda não há fatura nem extrato deste mês: o real aparece quando você importar, ou digite o valor.'} A diferença do total é o real menos o previsto; embaixo dela aparece quanto veio de itens sem previsto (ex.: ${isTrack() ? '“Outros”' : 'combustível sem valor cadastrado'}) e quanto do previsto ainda não tem real.</p></section>`;

  const up = upcoming(car, t, 12);
  const upCard = `<section class="card"><header><h2>Próximos vencimentos</h2><span class="muted small">12 meses</span></header>${
    up.length
      ? `<ul class="bullets">${up.map((u) => `<li><b>${monthLabel(u.period)}</b> — ${esc(u.name)}${u.value ? `: ${brl(u.value)}` : ''}</li>`).join('')}</ul>`
      : `<p class="muted">Nenhum vencimento com mês definido. ${isTrack() ? 'Preencha o “primeiro vencimento” dos custos que não são todo mês (ex.: vacinas) para ver aqui.' : 'Preencha a data da 1ª parcela, o mês do IPVA, do licenciamento e a data de retirada para ver aqui.'}</p>`
  }</section>`;

  const proj = carSpan(data, car, t.slice(0, 7), addMonths(t.slice(0, 7), 11), rules);
  const projCard = `<section class="card"><header><h2>Próximos 12 meses</h2><span class="muted small">previsto: ${brl(proj.planned)} · média ${brl(Math.round(proj.planned / 12))}/mês</span></header>
    ${columns(
      proj.months.map((x) => ({ label: x.period, value: x.planned, count: x.rows.filter((r) => r.planned).length })),
      { every: 2, labelFn: (b) => monthLabel(b.label).replace(/\/20(\d\d)$/, '/$1'), tipFn: (b) => `${monthLabel(b.label)}\n${brl(b.value)}\n${proj.months.find((x) => x.period === b.label)!.rows.filter((r) => r.planned).map((r) => `${r.name}: ${brl(r.planned!.value)}`).join('\n')}` },
    )}</section>`;

  // ano para trás
  const startYear = (acc.from ?? t).slice(0, 4);
  const years: string[] = [];
  for (let y = +t.slice(0, 4) + 1; y >= +startYear - 1; y--) years.push(String(y));
  if (!years.includes(ui.year)) ui.year = t.slice(0, 4);
  const ys = carSpan(data, car, `${ui.year}-01`, `${ui.year}-12`, rules);
  const byCost = new Map<string, { label: string; value: number; count: number }>();
  const yearOne = car.oneOffs.filter((o) => o.date?.startsWith(ui.year) && (!car.kind || !begin || o.date.slice(0, 7) >= begin));
  const yearOneTotal = sum(yearOne.map((o) => o.amount));
  for (const mm of ys.months) for (const r of mm.rows) if (r.real) byCost.set(r.id, { label: r.id === LOAN_ID ? 'Parcela' : r.id === OTHER_ID ? (isTrack() ? 'Outros' : 'Outros do carro') : r.name, value: (byCost.get(r.id)?.value ?? 0) + r.real, count: (byCost.get(r.id)?.count ?? 0) + 1 });
  if (yearOneTotal) byCost.set('__one', { label: 'Gastos únicos', value: yearOneTotal, count: yearOne.length });
  const yearCard = `<section class="card"><header><h2>Ano</h2><select data-action="car-year" aria-label="Ano">${years.map((y) => `<option${y === ui.year ? ' selected' : ''}>${y}</option>`).join('')}</select></header>
    <div class="table-wrap"><table class="data"><thead><tr><th>Mês</th><th class="right">Previsto</th><th class="right">Real</th><th class="right">Diferença</th></tr></thead><tbody>
    ${ys.months
      .map((x) => {
        const has = x.hasData || Object.keys(car.actual?.[x.period] ?? {}).length > 0;
        return `<tr><td><button class="btn small" data-action="car-month" data-value="${x.period}">${monthLabel(x.period)}</button></td><td class="num right">${x.planned ? brl(x.planned) : '<span class="muted">—</span>'}</td><td class="num right">${has ? brl(x.real) : `<span class="muted" title="${begin && x.period < begin ? `Antes do início ${noun()}` : 'Sem documentos neste mês'}">·</span>`}</td><td class="num right">${has ? totalDiff(x.rows) : ''}</td></tr>`;
      })
      .join('')}
    </tbody><tfoot><tr><td><b>${ui.year}</b></td><td class="num right"><b>${brl(ys.planned)}</b></td><td class="num right"><b>${brl(ys.real)}</b></td><td class="num right muted small">${plural(ys.monthsWithReal, 'mês com real', 'meses com real')}</td></tr>
    ${yearOne.length ? `<tr><td>Gastos únicos <span class="muted small">(${yearOne.map((o) => esc(o.name)).join(', ')})</span></td><td></td><td class="num right">${brl(yearOneTotal)}</td><td></td></tr><tr><td><b>Total de ${ui.year}</b></td><td></td><td class="num right"><b>${brl(ys.real + yearOneTotal)}</b></td><td class="muted small">meses + gastos únicos</td></tr>` : ''}</tfoot></table></div>
    ${byCost.size ? `<h3>Onde foi o dinheiro ${isTrack() ? 'desta aba' : 'do carro'} em ${ui.year}</h3>${hbars([...byCost.values()].sort((a, b) => b.value - a.value), { total: sum([...byCost.values()].map((b) => b.value)) })}` : ''}
    <p class="note">· = mês sem fatura/extrato e sem valor digitado, ou antes do início ${noun()}${begin ? ` (${monthLabel(begin)})` : ''} (não conta no real). Clique num mês para abrir o previsto × real dele.</p></section>`;

  // recém-cadastrado ou editando: o cadastro vem primeiro; depois, fica no fim
  const setupFirst = ui.edit || (!car.kind && missing.length >= 4);
  const members = byMember(car, m);
  const memberCard = members.length
    ? `<section class="card"><header><h2>Por membro em ${monthLabel(p)}</h2></header><div class="table-wrap"><table class="data"><thead><tr><th>Membro</th><th class="right">Previsto</th><th class="right">Real</th></tr></thead><tbody>${members.map((x) => `<tr><td>${x.who ? esc(x.who) : '<span class="muted">Geral (custos sem membro e Outros)</span>'}</td><td class="num right">${brl(x.planned)}</td><td class="num right">${m.real || m.hasData ? brl(x.real) : '—'}</td></tr>`).join('')}</tbody></table></div><p class="note">Cada custo é de um membro (em Configurar esta aba → custo → De quem). O real de um custo vai para o membro dele.</p></section>`
    : '';
  if (setupFirst) ui.edit = true;
  const ed = editor(car, host);
  return `${head(nav)}<div class="stack">${setupFirst ? ed : ''}${kpis}${alertsHtml}${monthCard}${memberCard}${upCard}${projCard}${yearCard}${setupFirst ? '' : ed}</div>`;
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------

export function carAction(action: string, el: HTMLElement, host: CarHost): boolean {
  if (!action.startsWith('car-')) return false;
  const data = host.data();
  const car = selected(data);
  const v = el.dataset.value ?? '';
  switch (action) {
    case 'car-add': {
      const n = (data.cars ?? []).length;
      // "+ Carro" com o carro atual ainda em branco: provavelmente clique repetido
      if (car && v !== 'loan' && missingInfo(car).length >= 4 && !car.loan && !confirm(`O carro “${car.name}” ainda está em branco. Cadastrar outro carro mesmo assim?`)) {
        ui.edit = true;
        host.rerender();
        return true;
      }
      const c = newCar(`k:${Date.now().toString(36)}`, n ? `Carro ${n + 1}` : 'Meu carro', todayIso().slice(0, 7));
      const cand = v === 'loan' ? loanCandidates(data)[0] : undefined;
      if (cand) {
        c.loan = { amount: cand.amount, count: 0, match: cand.match };
        toast(`Carro cadastrado com a parcela de ${brl(cand.amount)}. Complete o número de parcelas e a data da 1ª.`);
      }
      (data.cars ??= []).push(c);
      ui.car = c.id;
      ui.edit = true;
      host.persist();
      break;
    }
    case 'car-month':
      if (/^\d{4}-\d{2}$/.test(v)) ui.period = v;
      break;
    case 'car-track-open':
      ui.mode = 'track';
      ui.track = v;
      ui.creating = false;
      ui.edit = false;
      host.go('aba');
      return true;
    case 'car-track-new':
      ui.mode = 'track';
      ui.creating = true;
      host.go('aba');
      return true;
    case 'car-track-cancel':
      ui.creating = false;
      break;
    case 'car-track-create': {
      const val = (id: string) => (document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null)?.value ?? '';
      const since = val('track-since');
      const t = newTrack(`t:${Date.now().toString(36)}`, val('track-tpl'), /^\d{4}-\d{2}$/.test(since) ? since : undefined, val('track-name'));
      if (!t.created) {
        // primeiro mês em que algo dos documentos cai nesta aba; sem nada, o mês de hoje
        const rl = parseRules(data.rulesText).rules;
        const hit = monthPeriods(data).sort().find((p) => carMonth(data, t, p, rl).real > 0);
        t.created = hit ?? todayIso().slice(0, 7);
      }
      const names = new Set((data.tracks ?? []).map((x) => x.name.toLowerCase()));
      const dup = names.has(t.name.toLowerCase()) ? t.name : '';
      if (dup) {
        let n = 2;
        while (names.has(`${t.name} ${n}`.toLowerCase())) n++;
        t.name = `${t.name} ${n}`.slice(0, 60);
      }
      (data.tracks ??= []).push(t);
      ui.mode = 'track';
      ui.track = t.id;
      ui.creating = false;
      ui.edit = true;
      host.persist();
      toast(`Aba “${t.name}” criada${dup ? ` (já existia uma “${dup}”)` : ''}. Preencha os valores previstos quando souber; o real vem sozinho das faturas e extratos.`);
      break;
    }
    case 'car-edit-open':
      ui.edit = true;
      host.rerender();
      document.getElementById('car-edit')?.scrollIntoView({ behavior: 'smooth' });
      return true;
    case 'car-edit-toggle':
      // o <details> abre/fecha sozinho; o estado é lembrado pelo evento toggle (abaixo)
      return true;
    case 'car-loan-bill': {
      if (!car) return true;
      const name = addLoanBill(data, car.id, todayIso().slice(0, 7));
      if (name) toast(`“${name}” entrou nas contas da casa.`);
      host.persist();
      break;
    }
    case 'car-go-reserve':
      host.go('guardado');
      return true;
    default: {
      if (!car) return true;
      switch (action) {
        case 'car-one-add':
          car.oneOffs.push({ id: `o${Date.now().toString(36)}`, name: 'Gasto', amount: 0 });
          break;
        case 'car-one-del':
          car.oneOffs = car.oneOffs.filter((o) => o.id !== v);
          break;
        case 'car-cost-add': {
          const name = prompt(car.kind ? 'Nome do custo (ex.: Ração, Banho, Mensalidade):' : 'Nome do custo (ex.: Lavagem, Estacionamento mensal):')?.trim();
          if (!name) return true;
          car.costs.push({ id: `c${Date.now().toString(36)}`, name: name.slice(0, 60), every: 1, cats: [] });
          ui.edit = true;
          break;
        }
        case 'car-cost-del': {
          const id = el.dataset.cost!;
          const c = car.costs.find((x) => x.id === id);
          if (!c || !confirm(`Remover “${c.name}”? Os valores reais digitados para ele também saem.`)) return true;
          car.costs = car.costs.filter((x) => x.id !== id);
          for (const m of Object.values(car.actual ?? {})) delete m[id];
          break;
        }
        case 'car-del':
          if (!confirm(`Excluir “${car.name}” e tudo o que foi digitado dele? As faturas e extratos não são afetados.`)) return true;
          if (car.kind) {
            data.tracks = (data.tracks ?? []).filter((x) => x.id !== car.id);
            if (!data.tracks.length) delete data.tracks;
            ui.track = '';
          } else {
            data.cars = (data.cars ?? []).filter((x) => x.id !== car.id);
            if (!data.cars.length) delete data.cars;
            ui.car = '';
          }
          break;
        default:
          return false;
      }
      host.persist();
    }
  }
  host.rerender();
  return true;
}

function parseValue(kind: string | undefined, raw: string): number | string | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  if (kind === 'money') {
    const c = parseMoney(s);
    return c !== null && c >= 0 ? c : undefined;
  }
  if (kind === 'int') {
    const n = parseInt(s, 10);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  }
  if (kind === 'pct') {
    const n = Number(s.replace(',', '.'));
    return Number.isFinite(n) && n > 0 && n <= 100 ? n : undefined;
  }
  return s;
}

function setPath(car: Car, path: string, value: number | string | undefined): void {
  const [head, id, key] = path.split('.');
  const put = (o: Record<string, unknown>, k: string) => {
    if (value === undefined) delete o[k];
    else o[k] = value;
  };
  if (head === 'loan') {
    const l = (car.loan ??= { amount: 0, count: 0 }) as unknown as Record<string, unknown>;
    put(l, id);
    if (!car.loan.amount && !car.loan.count && !car.loan.first && !car.loan.match) delete car.loan;
  } else if (head === 'cost') {
    const c = car.costs.find((x) => x.id === id);
    if (!c) return;
    if (key === 'cats') c.cats = String(value ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    else if (key === 'name') c.name = String(value ?? '').slice(0, 60) || c.name;
    else if (key === 'every') c.every = typeof value === 'number' && value >= 1 ? value : 1;
    else put(c as unknown as Record<string, unknown>, key);
  } else if (head === 'one') {
    const o = car.oneOffs.find((x) => x.id === id);
    if (!o) return;
    if (key === 'amount') o.amount = typeof value === 'number' ? value : 0;
    else if (key === 'name') o.name = String(value ?? '').slice(0, 60) || o.name;
    else put(o as unknown as Record<string, unknown>, key);
  } else if (head === 'name') car.name = String(value ?? '').slice(0, 60) || car.name;
  else if (head === 'members' || head === 'otherCats') {
    const items = [...new Set(String(value ?? '').split(',').map((x) => x.trim().slice(0, head === 'members' ? 60 : 80)).filter(Boolean))].slice(0, 20);
    if (items.length) car[head] = items;
    else delete car[head];
    if (head === 'members') for (const c of car.costs) if (c.who && !items.includes(c.who)) delete c.who;
  } else if (head === 'created') {
    if (typeof value === 'string' && /^\d{4}-\d{2}$/.test(value)) car.created = value;
    else delete car.created;
  }
  else put(car as unknown as Record<string, unknown>, head);
}

export function carChange(action: string, el: HTMLInputElement | HTMLSelectElement, host: CarHost): boolean {
  if (!action.startsWith('car-')) return false;
  const data = host.data();
  const car = selected(data);
  switch (action) {
    case 'car-pick':
      ui.car = el.value;
      break;
    case 'car-year':
      ui.year = el.value;
      break;
    case 'car-actual': {
      if (!car) return true;
      const p = el.dataset.period!;
      const id = el.dataset.cost!;
      const c = el.value.trim() ? parseMoney(el.value) : null;
      if (el.value.trim() && (c === null || c < 0)) {
        toast('Valor inválido. Use, por exemplo, 2.150,00.', 'error');
        return true;
      }
      const a = (car.actual ??= {});
      if (c === null) {
        delete a[p]?.[id];
        if (a[p] && !Object.keys(a[p]).length) delete a[p];
      } else (a[p] ??= {})[id] = c;
      if (!Object.keys(a).length) delete car.actual;
      host.persist();
      toast('Salvo.', 'ok', 1500);
      break;
    }
    case 'car-set': {
      if (!car) return true;
      const path = el.dataset.field!;
      const value = parseValue(el.dataset.kind, el.value);
      if (el.value.trim() && value === undefined) {
        toast('Valor inválido.', 'error');
        return true;
      }
      const hadWho = car.costs.filter((c) => c.who).length;
      setPath(car, path, value);
      if (car.kind && path === 'created' && !car.created) {
        const rl = parseRules(data.rulesText).rules;
        car.created = monthPeriods(data).sort().find((p) => carMonth(data, car, p, rl).real > 0) ?? todayIso().slice(0, 7);
        toast(`Sem data, a aba acompanha desde o primeiro mês com gasto dela: ${monthLabel(car.created)}.`, 'info');
      }
      const lostWho = hadWho - car.costs.filter((c) => c.who).length;
      if (lostWho > 0) toast(`${plural(lostWho, 'custo voltou', 'custos voltaram')} para “Geral” porque o membro saiu da lista.`, 'info');
      host.persist();
      toast('Salvo.', 'ok', 1500);
      break;
    }
    default:
      return false;
  }
  host.rerender();
  return true;
}
