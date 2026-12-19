// Telas de lançamentos manuais (com entrada rápida), "a receber" das divisões, metas
// e a janela de anotações de um lançamento (etiquetas, nota, categoria, divisão).
import type { AppData, Goal, ManualTx, TxNote } from '../core/types.ts';
import { analyze } from '../core/analysis.ts';
import { categorize, INCOME_CAT, INVEST_CAT, parseRules, PAYMENT_CAT, PEOPLE, REFUND_CAT, UNCLASSIFIED } from '../core/categories.ts';
import { brl, dateBR, decimalBR, monthLabel, pct, plural } from '../core/format.ts';
import { isoDate, norm, parseMoney, periodOf, sum } from '../core/text.ts';
import type { MonthView } from '../core/month.ts';
import { projection } from '../core/projection.ts';
import { CARD, CASH, cleanNote, effectiveNotes, knownPeople, knownTags, manualToTx, METHODS, newId, parseQuick, parseTags, receivables, type QuickEntry } from '../core/planning.ts';
import { finishPeriod, goalStatus, goalsMonthly } from '../core/goals.ts';
import { hbars } from './charts.ts';
import { personOf } from '../core/people.ts';
import { personOptions } from './people.ts';
import { esc, toast } from './dom.ts';
import { houseOf } from '../core/house.ts';
import { personalCats } from '../core/personal.ts';

export interface PlanHost {
  data(): AppData;
  month(): string | undefined;
  setMonth(p: string): void;
  monthPicker(): string;
  rerender(): void;
  persist(): void;
}

const svg = (d: string) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ENTRIES_ICON = svg('<path d="M12 5v14M5 12h14"/><rect x="3" y="3" width="18" height="18" rx="3"/>');
export const GOALS_ICON = svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>');
const ICON_NOTE = svg('<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>');

const ui = {
  draft: '',
  /** entrada rápida: onde pagou e de quem é (lembra a última escolha) */
  method: undefined as string | undefined,
  person: undefined as string | undefined,
  editingGoal: null as string | null,
  newGoal: false,
};

export function today(): string {
  const d = new Date();
  return isoDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/** Valor digitado: "35,90", "1.200", "12.50", "R$ 1.234,56". */
export function parseAmount(raw: string): number | null {
  let s = raw.trim().replace(/^r\$\s*/i, '');
  if (!s) return null;
  if (/^\d+\.\d{1,2}$/.test(s)) s = s.replace('.', ',');
  const v = parseMoney(s);
  return v === null ? null : Math.abs(v);
}

function moneyText(cents: number | undefined): string {
  return cents ? decimalBR(Math.abs(cents)).replace(/\B(?=(\d{3})+(?!\d))/, '.') : '';
}

export function planCategories(data: AppData): string[] {
  const set = new Set<string>();
  for (const r of parseRules(data.rulesText).rules) set.add(r.category);
  for (const v of Object.values(data.overrides)) set.add(v);
  for (const m of data.manual ?? []) set.add(m.category);
  for (const n of Object.values(data.notes ?? {})) if (n.category) set.add(n.category);
  [UNCLASSIFIED, PEOPLE, REFUND_CAT].forEach((c) => set.add(c));
  [PAYMENT_CAT, INVEST_CAT, INCOME_CAT].forEach((c) => set.delete(c));
  return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

function catOptions(cats: string[], selected: string, extra = ''): string {
  const list = cats.includes(selected) || !selected ? cats : [selected, ...cats];
  return extra + list.map((c) => `<option${c === selected ? ' selected' : ''}>${esc(c)}</option>`).join('');
}

function ctxOf(data: AppData) {
  return { rules: parseRules(data.rulesText).rules, overrides: data.overrides };
}

// ---------------------------------------------------------------------------
// Entrada rápida
// ---------------------------------------------------------------------------

function previewText(q: QuickEntry | null): string {
  if (!ui.draft.trim()) return '<span class="muted">Escreva do jeito que falaria: valor, o que foi e, se quiser, quando (hoje, ontem, 05/11) e como pagou (dinheiro, pix). Comece com + para entradas.</span>';
  if (!q) return '<span class="muted">Falta o valor — por exemplo “35,90”.</span>';
  const parts = [
    `<b>${q.amount < 0 ? 'Entrada' : 'Gasto'} de ${brl(Math.abs(q.amount))}</b>`,
    esc(q.desc),
    dateBR(q.date),
    q.amount > 0 ? `<span class="badge ${q.category === UNCLASSIFIED ? 'warn' : 'info'}">${esc(q.category)}</span>` : '',
    q.method ? `<span class="badge muted">${esc(q.method)}</span>` : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

/** Barra de entrada rápida. `full` mostra os campos editáveis (página Lançamentos). */
const QUICK_KEY = 'raiox:quick:v1';
function defaultMethod(data: AppData): string {
  const onCard = (houseOf(data).personalOnCard ?? []).length || (houseOf(data).houseAccounts ?? []).length;
  return onCard ? CARD : '';
}
function quickPrefs(data: AppData): { method: string; person: string } {
  if (ui.method === undefined || ui.person === undefined) {
    let saved: { method?: string; person?: string } = {};
    try {
      saved = JSON.parse(localStorage.getItem(QUICK_KEY) ?? '{}') ?? {};
    } catch {
      saved = {};
    }
    ui.method ??= typeof saved.method === 'string' ? saved.method : defaultMethod(data);
    ui.person ??= typeof saved.person === 'string' ? saved.person : '';
  }
  if (ui.person && !(data.people ?? []).some((p) => p.id === ui.person)) ui.person = '';
  return { method: ui.method ?? '', person: ui.person ?? '' };
}
function saveQuickPrefs(): void {
  try {
    localStorage.setItem(QUICK_KEY, JSON.stringify({ method: ui.method, person: ui.person }));
  } catch {
    /* sem armazenamento: vale só nesta sessão */
  }
}

/** Botões de "onde pagou" e "de quem é" da entrada rápida. */
function quickChips(data: AppData): string {
  const pr = quickPrefs(data);
  const chip = (action: string, value: string, label: string, on: boolean) => `<button type="button" class="chip" data-action="${action}" data-value="${esc(value)}" aria-pressed="${on}">${esc(label)}</button>`;
  const methods: [string, string][] = [[CARD, 'Cartão'], ['Débito', 'Débito ou Pix'], [CASH, 'Dinheiro']];
  const people = data.people ?? [];
  return `<div class="quick-chips">
    <div class="chip-group" role="group" aria-label="Onde pagou">${methods.map(([v, l]) => chip('q-method-chip', v, l, pr.method === v)).join('')}</div>
    ${people.length ? `<div class="chip-group" role="group" aria-label="De quem é">${chip('q-person-chip', '', 'Da casa', !pr.person)}${people.map((p) => chip('q-person-chip', p.id, p.name.split(' ')[0], pr.person === p.id)).join('')}</div>` : ''}
  </div>`;
}

export function quickForm(host: PlanHost, full: boolean): string {
  const data = host.data();
  const q = parseQuick(ui.draft, today(), ctxOf(data));
  const fields = full
    ? `<details class="entry-more"><summary>Preencher campo a campo</summary><div class="entry-fields">
        <label>Tipo<select id="q-kind" data-action="q-kind"><option value="gasto"${!q || q.amount > 0 ? ' selected' : ''}>Gasto</option><option value="entrada"${q && q.amount < 0 ? ' selected' : ''}>Entrada</option></select></label>
        <label>Valor<span class="money-input"><span>R$</span><input type="text" inputmode="decimal" id="q-amount" value="${esc(moneyText(q?.amount))}" placeholder="0,00"></span></label>
        <label class="grow">Descrição<input type="text" id="q-desc" value="${esc(q?.desc ?? '')}" placeholder="Padaria, feira, presente…" maxlength="120"></label>
        <label>Data<input type="date" id="q-date" value="${q?.date ?? today()}"></label>
        <label>Categoria<select id="q-cat">${catOptions(planCategories(data), q && q.amount > 0 ? q.category : UNCLASSIFIED)}</select></label>
        <label>Como pagou<select id="q-method"><option value="">—</option>${METHODS.map((m) => `<option${q?.method === m ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select></label>
      </div></details>`
    : '';
  return `<div class="quick${full ? ' full' : ''}">
    <div class="quick-row">
      <input type="text" id="q-text" data-action="q-text" value="${esc(ui.draft)}" placeholder="Ex.: 35,90 padaria ontem" autocomplete="off" aria-label="Anotar gasto ou entrada">
      <button class="btn primary" data-action="q-add">Anotar</button>
    </div>
    ${full ? '' : quickChips(data)}
    <div class="quick-preview" id="q-preview">${previewText(q)}</div>
    ${fields}
  </div>`;
}

function fillFields(q: QuickEntry | null): void {
  const set = (id: string, v: string) => {
    const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
    if (el) el.value = v;
  };
  if (!document.getElementById('q-amount')) return;
  set('q-kind', q && q.amount < 0 ? 'entrada' : 'gasto');
  set('q-amount', moneyText(q?.amount));
  set('q-desc', q?.desc ?? '');
  set('q-date', q?.date ?? today());
  const cat = document.getElementById('q-cat') as HTMLSelectElement | null;
  if (cat && q && q.amount > 0) {
    if (![...cat.options].some((o) => o.value === q.category)) cat.add(new Option(q.category, q.category), 0);
    cat.value = q.category;
  }
  set('q-method', q?.method ?? '');
}

function readEntry(host: PlanHost): ManualTx | string {
  const data = host.data();
  const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? '';
  let q: QuickEntry | null;
  if (document.getElementById('q-amount')) {
    const amount = parseAmount(val('q-amount'));
    if (!amount) return 'Informe o valor.';
    const date = val('q-date');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Informe a data.';
    const income = val('q-kind') === 'entrada';
    const desc = val('q-desc').trim() || (income ? 'Entrada' : 'Gasto');
    // sem categoria escolhida: a mesma de quando se digita na caixa rápida ("uber" → Transporte)
    const auto = () => (val('q-desc').trim() ? categorize(manualToTx({ id: '', date, desc, amount, category: '', createdAt: '' }), ctxOf(data)) : UNCLASSIFIED);
    q = { amount: income ? -amount : amount, desc, date, category: income ? INCOME_CAT : (val('q-cat') && val('q-cat') !== UNCLASSIFIED ? val('q-cat') : auto()), method: val('q-method') || undefined };
  } else {
    q = parseQuick(ui.draft, today(), ctxOf(data));
    if (!q) return 'Falta o valor — por exemplo “35,90 padaria”.';
    // o que foi escrito ("pix", "dinheiro") vence o botão; entrada não tem cartão
    if (!q.method && q.amount > 0 && quickPrefs(data).method) q = { ...q, method: quickPrefs(data).method };
  }
  return { id: newId('m'), date: q.date, desc: q.desc.slice(0, 120), amount: q.amount, category: q.category, createdAt: new Date().toISOString(), ...(q.method ? { method: q.method } : {}) };
}

function addEntry(host: PlanHost): void {
  const m = readEntry(host);
  if (typeof m === 'string') {
    toast(m, 'error');
    document.getElementById('q-text')?.focus();
    return;
  }
  const data = host.data();
  (data.manual ??= []).push(m);
  const who = document.getElementById('q-amount') ? '' : quickPrefs(data).person;
  if (who && m.amount > 0) ((data.notes ??= {})[m.id] ??= {}).person = who;
  // pessoa e onde pagou voltam ao padrão depois de cada anotação (o próximo gasto não vai para o lugar errado)
  const def = defaultMethod(data);
  if (who || ui.method !== def) {
    ui.person = '';
    ui.method = def;
    saveQuickPrefs();
  }
  ui.draft = '';
  host.persist();
  const matched = effectiveNotes(data).matches.get(m.id);
  const closed = houseOf(data).closed?.[periodOf(m.date)] ? ` ${monthLabel(periodOf(m.date))} já está fechado: em Fechar o mês dá para atualizar o fechamento.` : '';
  toast(`${matched ? `${m.desc}: já estava na fatura/extrato — juntei os dois para não contar duas vezes.` : `Anotado: ${m.desc}, ${brl(Math.abs(m.amount))} em ${dateBR(m.date)}.`}${closed}`, closed ? 'info' : 'ok', closed ? 7000 : 4200);
  host.setMonth(periodOf(m.date));
  host.rerender();
  document.getElementById('q-text')?.focus();
}

// ---------------------------------------------------------------------------
// Página Lançamentos
// ---------------------------------------------------------------------------

function findImported(data: AppData, id: string) {
  for (const st of data.statements) {
    const t = st.txs.find((x) => x.id === id);
    if (t) return { st, t };
  }
  return undefined;
}

function noteBadges(n: TxNote | undefined, amount: number): string[] {
  const out: string[] = [];
  for (const t of n?.tags ?? []) out.push(`<span class="badge tag">#${esc(t)}</span>`);
  if (n?.split) {
    const mine = Math.min(n.split.mine, amount);
    out.push(`<span class="badge ${n.split.settled ? 'good' : 'warn'}" title="Sua parte: ${brl(mine)}">÷ ${esc(n.split.with)}${n.split.settled ? ' · recebido' : ` deve ${brl(amount - mine)}`}</span>`);
  }
  if (n?.note) out.push(`<span class="badge muted" title="${esc(n.note)}">✎ nota</span>`);
  return out;
}

export function noteButton(id: string, has: boolean): string {
  return `<button type="button" class="btn small note-btn${has ? ' on' : ''}" data-action="tx-note" data-value="${esc(id)}" title="Etiquetas, nota e dividir com alguém" aria-label="Anotar: etiquetas, nota e dividir">${ICON_NOTE}<span class="note-lbl">${has ? 'Anotado' : 'Anotar'}</span></button>`;
}

export { noteBadges };

function entryRow(data: AppData, m: ManualTx, cats: string[], matchedTo: string | undefined, note: TxNote | undefined): string {
  const badges: string[] = [];
  if (m.method) badges.push(`<span class="badge muted">${esc(m.method)}</span>`);
  if (matchedTo) {
    const f = findImported(data, matchedTo);
    const where = f ? `${f.st.kind === 'fatura' ? 'na fatura' : 'no extrato'} de ${monthLabel(f.st.period)} como “${f.t.desc}” (${dateBR(f.t.date)})` : 'num documento importado';
    badges.push(`<span class="badge good" title="Conta uma vez só, pelo documento importado">✓ ${esc(where)}</span>`);
  } else if (m.noMatch) badges.push(`<span class="badge muted">separado do importado</span>`);
  else if (norm(m.method ?? '') !== norm(CASH)) badges.push(`<span class="badge muted" title="Quando a fatura ou o extrato com o mesmo valor chegar, o app junta os dois">aguardando fatura/extrato</span>`);
  badges.push(...noteBadges(note, m.amount));
  const actions = [
    noteButton(m.id, !!(note && (note.tags || note.note || note.split))),
    matchedTo ? `<button class="btn small" data-action="m-nomatch" data-value="${esc(m.id)}" title="O app achou um lançamento importado com o mesmo valor e data próxima. Se não for o mesmo, separe.">Não é o mesmo</button>` : '',
    m.noMatch ? `<button class="btn small" data-action="m-rematch" data-value="${esc(m.id)}">Juntar de novo</button>` : '',
    `<button class="btn small danger" data-action="m-del" data-value="${esc(m.id)}" aria-label="Excluir ${esc(m.desc)}">Excluir</button>`,
  ].join('');
  const cat =
    m.amount < 0
      ? `<span class="muted">${INCOME_CAT}</span>`
      : `<select data-action="m-cat" data-key="${esc(m.id)}" aria-label="Categoria de ${esc(m.desc)}">${catOptions(cats, m.category)}</select>`;
  return `<tr${matchedTo ? ' class="dim"' : ''}>
    <td class="date">${dateBR(m.date)}</td>
    <td><div class="desc">${esc(m.desc)}</div>${badges.length ? `<div class="tags">${badges.join('')}</div>` : ''}</td>
    <td>${cat}</td>
    <td class="right"><div class="row-actions">${actions}</div></td>
    <td class="num ${m.amount < 0 ? 'neg' : ''}">${m.amount < 0 ? `+${brl(-m.amount)}` : brl(m.amount)}</td>
  </tr>`;
}

function receivablesCard(data: AppData, compact: boolean): string {
  const r = receivables(data);
  if (!r.open.length && (compact || !r.settled.length)) return '';
  const people = r.byPerson
    .map(
      (p) => `<li class="rcv-person"><span><b>${esc(p.name)}</b> <span class="muted">· ${plural(p.count, 'gasto')}</span></span><span class="num">${brl(p.owed)}</span>${compact ? '' : `<button class="btn small" data-action="rcv-all" data-value="${esc(p.name)}">Recebi tudo</button>`}</li>`,
    )
    .join('');
  if (compact) {
    return `<section class="card"><header><h2>A receber</h2><button class="btn small" data-action="tab" data-value="lancamentos">Ver</button></header>
      <ul class="list rcv">${people}</ul><p class="note">Total: <b>${brl(r.totalOpen)}</b> de gastos divididos.</p></section>`;
  }
  const items = r.open
    .map(
      (x) => `<tr><td class="date">${dateBR(x.date)}</td><td><div class="desc">${esc(x.desc)}</div><div class="tags"><span class="badge muted">${esc(x.with)}</span><span class="badge muted">total ${brl(x.total)} · sua parte ${brl(x.mine)}</span></div></td>
      <td class="right"><button class="btn small" data-action="rcv-one" data-value="${esc(x.id)}" title="Marca esta parte como já recebida">Marcar recebido</button></td><td class="num">${brl(x.owed)}</td></tr>`,
    )
    .join('');
  const settled = r.settled.length
    ? `<details class="settled"><summary>${plural(r.settled.length, 'divisão quitada', 'divisões quitadas')}</summary><ul class="list">${r.settled
        .slice(0, 30)
        .map((x) => `<li class="rcv-person"><span>${dateBR(x.date)} · ${esc(x.desc)} <span class="muted">· ${esc(x.with)}</span></span><span class="num muted">${brl(x.owed)}</span><button class="btn small" data-action="rcv-undo" data-value="${esc(x.id)}">Desfazer</button></li>`)
        .join('')}</ul></details>`
    : '';
  return `<section class="card"><header><h2>A receber</h2><span class="sub">gastos divididos</span></header>
    ${r.open.length ? `<ul class="list rcv">${people}</ul><div class="table-wrap"><table class="data rcv-table"><tbody>${items}</tbody></table></div>` : '<p class="muted">Nada em aberto.</p>'}
    ${settled}
    <p class="note">Para dividir um gasto, use o botão “Anotar” na linha do gasto (aqui, na fatura ou em Explorar gastos). Nos resumos, orçamentos e projeção só a sua parte conta.</p>
  </section>`;
}

export function renderEntries(host: PlanHost): string {
  const data = host.data();
  const month = host.month();
  const notes = effectiveNotes(data);
  const all = data.manual ?? [];
  const list = (month ? all.filter((m) => periodOf(m.date) === month) : all).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.createdAt < b.createdAt ? 1 : -1));
  const cats = planCategories(data);
  const counted = list.filter((m) => !notes.matches.has(m.id));
  const spent = sum(counted.filter((m) => m.amount > 0).map((m) => m.amount));
  const inc = -sum(counted.filter((m) => m.amount < 0).map((m) => m.amount));
  const rows = list.map((m) => entryRow(data, m, cats, notes.matches.get(m.id), notes.byId.get(m.id))).join('');
  const table = list.length
    ? `<div class="table-wrap"><table class="data tx entries">
        <thead><tr><th>Data</th><th>Descrição</th><th>Categoria</th><th class="right">Ações</th><th class="num">Valor</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><td colspan="4">${plural(list.length, 'lançamento')}${list.length !== counted.length ? ` · ${list.length - counted.length} já no documento importado` : ''}</td><td class="num">${brl(spent - inc)}</td></tr></tfoot>
      </table></div>`
    : `<p class="muted">${all.length ? `Nada anotado em ${month ? monthLabel(month) : 'este mês'}.` : 'Nenhum lançamento manual ainda.'}</p>`;
  return `<div class="page-head"><div><h1>Anotados</h1><div class="meta">Tudo o que foi anotado no mês, para conferir e corrigir. Anote gastos em dinheiro, de outros bancos ou que ainda não chegaram na fatura. Quando o extrato ou a fatura trouxer o mesmo valor (até 6 dias depois), o app junta os dois — não conta duas vezes.</div></div>${host.monthPicker()}</div>
  <div class="stack">
    <section class="card"><header><h2>Anotar</h2><span class="sub">Enter para salvar · atalho: tecla N em qualquer tela</span></header>${quickForm(host, true)}</section>
    <section class="card"><header><h2>${month ? monthLabel(month) : 'Lançamentos'}</h2><span class="sub">${spent ? `gastos ${brl(spent)}` : ''}${inc ? ` · entradas ${brl(inc)}` : ''}</span></header>${table}</section>
    ${receivablesCard(data, false) || `<section class="card"><header><h2>A receber</h2></header><p class="muted">Dividiu uma conta? Clique em “Anotar”, ao lado do lançamento, e marque “Dividir este gasto”. O que a outra pessoa deve aparece aqui, e só a sua parte entra no gasto do mês.</p></section>`}
  </div>`;
}

// ---------------------------------------------------------------------------
// Metas
// ---------------------------------------------------------------------------

function goalForm(g?: Goal): string {
  return `<div class="goal-form" data-goal="${esc(g?.id ?? '')}">
    <label class="grow">Nome<input type="text" id="g-name" value="${esc(g?.name ?? '')}" placeholder="Reserva de emergência, viagem, notebook…" maxlength="80"></label>
    <label>Valor da meta<span class="money-input"><span>R$</span><input type="text" inputmode="decimal" id="g-target" value="${esc(moneyText(g?.target))}" placeholder="0,00"></span></label>
    <label>Prazo (opcional)<input type="month" id="g-deadline" value="${esc(g?.deadline ?? '')}"></label>
    ${g ? '' : `<label>Já tenho guardado<span class="money-input"><span>R$</span><input type="text" inputmode="decimal" id="g-saved" placeholder="0,00"></span></label>`}
    <div class="row-actions"><button class="btn primary" data-action="g-save" data-value="${esc(g?.id ?? '')}">${g ? 'Salvar' : 'Criar meta'}</button><button class="btn" data-action="g-cancel">Cancelar</button></div>
  </div>`;
}

function goalCard(g: Goal, period: string, leftover: number | undefined): string {
  if (ui.editingGoal === g.id) return `<section class="card goal"><header><h2>Editar meta</h2></header>${goalForm(g)}</section>`;
  const s = goalStatus(g, period);
  const lvl = s.done ? 'ok' : s.late ? 'over' : 'ok';
  let plan = '';
  if (s.done) plan = '<span class="lvl-text lvl-ok">Meta alcançada 🎉</span>';
  else if (s.late) plan = `<span class="lvl-text lvl-over">O prazo (${monthLabel(g.deadline!)}) passou — faltam ${brl(s.left)}.</span>`;
  else if (s.perMonth !== undefined) {
    const fits = leftover === undefined ? '' : s.perMonth <= leftover ? ' — cabe na sobra prevista' : ' — maior que a sobra prevista';
    plan = `Guarde <b>${brl(s.perMonth)}</b>/mês por ${plural(s.monthsLeft!, 'mês', 'meses')} até ${monthLabel(g.deadline!)}${fits}.`;
  } else {
    const avg = g.deposits.length ? Math.round(s.saved / Math.max(1, new Set(g.deposits.map((d) => d.date.slice(0, 7))).size)) : 0;
    const end = avg > 0 ? finishPeriod(s.left, avg, period) : undefined;
    plan = end ? `No ritmo atual (${brl(avg)}/mês) chega lá em ${monthLabel(end)}.` : 'Sem prazo. Defina um para saber quanto guardar por mês.';
  }
  const last = [...g.deposits].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 4);
  return `<section class="card goal">
    <header><h2>${esc(g.name)}</h2><span class="row-actions"><button class="btn small" data-action="g-edit" data-value="${esc(g.id)}">Editar</button><button class="btn small danger" data-action="g-del" data-value="${esc(g.id)}">Excluir</button></span></header>
    <div class="goal-nums"><span class="num goal-saved">${brl(s.saved)}</span><span class="muted num">de ${brl(g.target)} · ${pct(Math.max(0, s.saved), g.target)}</span></div>
    <span class="meter lvl-${lvl}"><span style="width:${Math.min(100, Math.max(0, s.ratio * 100)).toFixed(1)}%"></span></span>
    <p class="note">${plan}${s.thisMonth ? ` Neste mês: ${brl(s.thisMonth)}.` : ''}</p>
    <div class="goal-dep">
      <span class="money-input"><span>R$</span><input type="text" inputmode="decimal" id="g-amt-${esc(g.id)}" placeholder="0,00" aria-label="Valor para ${esc(g.name)}" data-action="g-amt" data-value="${esc(g.id)}"></span>
      <button class="btn primary small" data-action="g-dep" data-value="${esc(g.id)}">Guardei</button>
      <button class="btn small" data-action="g-wd" data-value="${esc(g.id)}">Retirei</button>
    </div>
    ${last.length ? `<ul class="list goal-hist">${last.map((d) => `<li><span class="muted">${dateBR(d.date)}</span><span class="num ${d.amount < 0 ? 'neg' : ''}">${d.amount < 0 ? '−' : '+'}${brl(Math.abs(d.amount))}</span></li>`).join('')}</ul>` : ''}
  </section>`;
}

/** Objetivos (viagem, reforma…). `inside`: só o conteúdo, para ficar dentro da tela Guardado. */
export function renderGoals(host: PlanHost, inside = false): string {
  const data = host.data();
  const goals = data.goals ?? [];
  const period = periodOf(today());
  const ref = host.month();
  const proj = ref ? projection(data, ref, 1) : undefined;
  const leftover = proj?.rows[0]?.leftover;
  const st = goals.map((g) => goalStatus(g, period));
  const saved = sum(st.map((s) => s.saved));
  const target = sum(goals.map((g) => g.target));
  const monthly = goalsMonthly(goals, period);
  const kpi = (label: string, value: string, sub = '') =>
    `<div class="card kpi"><div class="kpi-label">${label}</div><div class="kpi-value num">${value}</div>${sub ? `<div class="kpi-sub">${sub}</div>` : ''}</div>`;
  const kpis = goals.length
    ? `<div class="grid kpis">
        ${kpi('Guardado nas metas', brl(saved), `${pct(saved, target)} de ${brl(target)}`)}
        ${kpi('Falta', brl(sum(st.map((s) => s.left))), plural(st.filter((s) => !s.done).length, 'meta em andamento', 'metas em andamento'))}
        ${kpi('As metas pedem por mês', brl(monthly), 'só as que têm prazo')}
        ${leftover !== undefined ? kpi('Sobra prevista', brl(leftover), `${proj!.rows[0] ? monthLabel(proj!.rows[0].period) : ''}${monthly ? ` · ${monthly <= leftover ? 'cabe' : 'não cabe tudo'}` : ''}`) : ''}
      </div>`
    : '';
  const form = ui.newGoal || !goals.length ? `<section class="card"><header><h2>Nova meta</h2></header>${goalForm()}</section>` : '';
  if (inside)
    return `<section class="card"><header><h2>Objetivos</h2><span class="sub">viagem, troca do carro, reforma: quanto juntar e até quando</span>${goals.length && !ui.newGoal ? '<button class="btn small primary" data-action="g-new">Nova meta</button>' : ''}</header><p class="muted small">O app calcula quanto guardar por mês para cada objetivo, além da reserva acima.</p></section>
    ${kpis}${form}${goals.length ? `<div class="grid goals">${goals.map((g) => goalCard(g, period, leftover)).join('')}</div>` : ''}`;
  return `<div class="page-head"><div><h1>Objetivos</h1><div class="meta">Objetivos com nome e prazo (viagem, troca do carro, reforma): quanto juntar e até quando. O app calcula quanto guardar por mês para cada um. Para a reserva da casa e quanto guardar por mês em % da renda, use Guardado; para limites de gasto, Áreas e metas.</div></div>
    <div class="head-actions">${goals.length && !ui.newGoal ? '<button class="btn primary" data-action="g-new">Nova meta</button>' : ''}</div></div>
  <div class="stack">
    ${kpis}
    ${form}
    ${goals.length ? `<div class="grid goals">${goals.map((g) => goalCard(g, period, leftover)).join('')}</div>` : ''}
  </div>`;
}

// ---------------------------------------------------------------------------
// Cartões do Início
// ---------------------------------------------------------------------------

export function homeQuickCard(host: PlanHost): string {
  return `<section class="card span-2 quick-card"><header><h2>Anotar um gasto</h2><button class="btn small" data-action="tab" data-value="lancamentos">Ver o que foi anotado</button></header>${quickForm(host, false)}</section>`;
}

export function homeCards(host: PlanHost, m: MonthView): string {
  const data = host.data();
  const out: string[] = [];
  const rc = receivablesCard(data, true);
  if (rc) out.push(rc);
  const goals = data.goals ?? [];
  if (goals.length) {
    const period = periodOf(today());
    const rows = goals
      .map((g) => {
        const s = goalStatus(g, period);
        return `<li class="goal-mini"><span class="b-head"><span class="b-cat">${esc(g.name)}</span><span class="num muted">${brl(s.saved)} / ${brl(g.target)}</span></span>
          <span class="meter lvl-${s.late ? 'over' : 'ok'}"><span style="width:${Math.min(100, Math.max(0, s.ratio * 100)).toFixed(1)}%"></span></span>
          <span class="muted small">${s.done ? 'concluída' : s.perMonth !== undefined ? `${brl(s.perMonth)}/mês até ${monthLabel(g.deadline!)}` : 'sem prazo'}</span></li>`;
      })
      .join('');
    out.push(`<section class="card"><header><h2>Metas</h2><button class="btn small" data-action="tab" data-value="metas">Ver</button></header><ul class="list">${rows}</ul></section>`);
  }
  if (m.byTag.length) out.push(`<section class="card"><header><h2>Por etiqueta</h2><span class="sub">sua parte</span></header>${hbars(m.byTag.map((b) => ({ ...b, label: '#' + b.label })), { max: 8 })}</section>`);
  return out.join('');
}

// ---------------------------------------------------------------------------
// Janela de anotações
// ---------------------------------------------------------------------------

interface NoteTarget {
  id: string;
  desc: string;
  date: string;
  amount: number;
  manual?: ManualTx;
  /** categoria pelo estabelecimento (sem a escolha só deste lançamento) */
  merchantCat?: string;
  own: TxNote;
  /** anotação herdada de um lançamento manual conciliado */
  inherited?: TxNote;
  /** pessoa pela regra automática */
  autoPerson: string;
}

function noteTarget(data: AppData, id: string): NoteTarget | undefined {
  const own = { ...(data.notes?.[id] ?? {}) };
  const m = (data.manual ?? []).find((x) => x.id === id);
  if (m) return { id, desc: m.desc, date: m.date, amount: m.amount, manual: m, own, autoPerson: '' };
  const f = findImported(data, id);
  if (!f) return undefined;
  const rules = parseRules(data.rulesText).rules;
  const merchantCat = categorize(f.t, { rules, overrides: data.overrides });
  const eff = effectiveNotes(data).byId.get(id);
  const a = analyze(f.st, { data, rules }).txs.find((t) => t.id === id);
  const inherited = eff && JSON.stringify(eff) !== JSON.stringify(own) ? eff : undefined;
  return { id, desc: a?.desc ?? f.t.desc, date: f.t.date, amount: f.t.amount, merchantCat, own, inherited, autoPerson: personOf(data, f.st, f.t) };
}

let dlg: HTMLDialogElement | null = null;

export function openNoteDialog(host: PlanHost, id: string): void {
  const data = host.data();
  const t = noteTarget(data, id);
  if (!t) return;
  dlg?.remove();
  dlg = document.createElement('dialog');
  dlg.className = 'modal';
  const base = { ...(t.inherited ?? {}), ...t.own };
  const sp = base.split;
  const canSplit = t.amount > 0;
  const tags = knownTags(data);
  const people = knownPeople(data);
  const cats = planCategories(data);
  const catSel = t.manual
    ? ''
    : `<label>Categoria deste lançamento<select id="n-cat">${catOptions(cats, base.category ?? '', `<option value="">Como a loja: ${esc(t.merchantCat ?? '')}</option>`)}</select></label>`;
  dlg.innerHTML = `<form method="dialog" class="note-form">
    <header><div><h2>${esc(t.desc)}</h2><div class="muted">${dateBR(t.date)} · <span class="num">${brl(t.amount)}</span></div></div></header>
    <label><span>Etiquetas <span class="muted">(separe por vírgula)</span></span><input type="text" id="n-tags" list="n-tag-list" value="${esc((base.tags ?? []).join(', '))}" placeholder="viagem, casa, trabalho…" autocomplete="off"></label>
    <datalist id="n-tag-list">${tags.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
    ${tags.length ? `<div class="chips">${tags.slice(0, 12).map((x) => `<button type="button" class="chip" data-tag="${esc(x)}">#${esc(x)}</button>`).join('')}</div>` : ''}
    ${catSel}
    ${data.people?.length ? `<label>Pessoa da família<select id="n-person">${personOptions(data, base.person, t.autoPerson)}</select></label>` : ''}
    ${(() => {
      const catNow = base.category ?? t.merchantCat ?? '';
      const auto = personalCats(houseOf(data)).includes(catNow) ? 'pessoal' : 'da casa';
      const o = (v: string, label: string) => `<option value="${v}"${(base.scope ?? '') === v ? ' selected' : ''}>${label}</option>`;
      return `<label>Gasto da casa ou pessoal<select id="n-scope">${o('', `Como a categoria (${auto})`)}${o('casa', 'Da casa (mercado, contas…)')}${o('pessoal', 'Pessoal (sai do dinheiro da pessoa)')}</select></label>`;
    })()}
    <label>Nota<textarea id="n-note" rows="2" maxlength="500" placeholder="Opcional">${esc(base.note ?? '')}</textarea></label>
    ${
      canSplit
        ? `<fieldset class="split">
      <label class="check"><input type="checkbox" id="n-split"${sp ? ' checked' : ''}> Dividir este gasto</label>
      <div class="split-fields"${sp ? '' : ' hidden'}>
        <label>Com quem<input type="text" id="n-with" list="n-people" value="${esc(sp?.with ?? '')}" placeholder="Nome" maxlength="60"></label>
        <datalist id="n-people">${people.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
        <label>Sua parte<span class="money-input"><span>R$</span><input type="text" inputmode="decimal" id="n-mine" value="${esc(moneyText(sp ? sp.mine : Math.round(t.amount / 2)) || '0,00')}"></span></label>
        <div class="row-actions"><button type="button" class="btn small" data-share="half">Metade</button><button type="button" class="btn small" data-share="third">Um terço</button><button type="button" class="btn small" data-share="zero">Paguei por outra pessoa</button></div>
        <div class="muted" id="n-owed"></div>
        <label class="check"><input type="checkbox" id="n-settled"${sp?.settled ? ' checked' : ''}> Já recebi</label>
      </div>
    </fieldset>`
        : ''
    }
    ${t.inherited ? '<p class="note">Algumas informações vieram do lançamento que você anotou à mão; o que salvar aqui vale para este lançamento.</p>' : ''}
    <div class="row-actions end">
      ${Object.keys(t.own).length ? '<button type="button" class="btn danger" data-do="clear">Limpar</button>' : ''}
      <button type="button" class="btn" data-do="cancel">Cancelar</button>
      <button type="submit" class="btn primary" data-do="save">Salvar</button>
    </div>
  </form>`;
  document.body.appendChild(dlg);
  const q = <T extends HTMLElement>(sel: string) => dlg!.querySelector<T>(sel);
  const updateOwed = () => {
    const out = q('#n-owed');
    if (!out) return;
    const mine = parseAmount(q<HTMLInputElement>('#n-mine')!.value) ?? 0;
    const who = q<HTMLInputElement>('#n-with')!.value.trim() || 'A outra pessoa';
    out.textContent = mine > t.amount ? 'Sua parte é maior que o valor do gasto.' : `${who} deve ${brl(t.amount - mine)}.`;
  };
  updateOwed();
  dlg.addEventListener('input', updateOwed);
  dlg.addEventListener('change', (e) => {
    if ((e.target as HTMLElement).id === 'n-split') {
      const on = (e.target as HTMLInputElement).checked;
      q('.split-fields')!.hidden = !on;
      if (on) q<HTMLInputElement>('#n-with')?.focus();
    }
  });
  dlg.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.tag) {
      const inp = q<HTMLInputElement>('#n-tags')!;
      const cur = parseTags(inp.value);
      if (!cur.some((x) => norm(x) === norm(b.dataset.tag!))) cur.push(b.dataset.tag);
      inp.value = cur.join(', ');
    } else if (b.dataset.share) {
      const v = b.dataset.share === 'half' ? Math.round(t.amount / 2) : b.dataset.share === 'third' ? Math.round(t.amount / 3) : 0;
      q<HTMLInputElement>('#n-mine')!.value = moneyText(v) || '0,00';
      updateOwed();
    } else if (b.dataset.do === 'cancel') dlg!.close();
    else if (b.dataset.do === 'clear') {
      if (data.notes) delete data.notes[t.id];
      finish('Anotações removidas.');
    }
  });
  dlg.querySelector('form')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const note: TxNote = { tags: parseTags(q<HTMLInputElement>('#n-tags')!.value), note: q<HTMLTextAreaElement>('#n-note')!.value };
    const cat = q<HTMLSelectElement>('#n-cat')?.value;
    if (cat) note.category = cat;
    const person = q<HTMLSelectElement>('#n-person')?.value;
    if (person) note.person = person;
    const scope = q<HTMLSelectElement>('#n-scope')?.value;
    if (scope === 'casa' || scope === 'pessoal') note.scope = scope;
    if (base.item !== undefined) note.item = base.item;
    if (canSplit && q<HTMLInputElement>('#n-split')!.checked) {
      const who = q<HTMLInputElement>('#n-with')!.value.trim();
      const mine = parseAmount(q<HTMLInputElement>('#n-mine')!.value);
      if (!who) {
        toast('Diga com quem o gasto foi dividido.', 'error');
        q<HTMLInputElement>('#n-with')!.focus();
        return;
      }
      if (mine === null || mine > t.amount) {
        toast('A sua parte precisa ser um valor entre zero e o total do gasto.', 'error');
        q<HTMLInputElement>('#n-mine')!.focus();
        return;
      }
      note.split = { mine, with: who, settled: q<HTMLInputElement>('#n-settled')!.checked };
    }
    const clean = cleanNote(note);
    data.notes ??= {};
    if (clean) data.notes[t.id] = clean;
    else delete data.notes[t.id];
    finish('Anotações salvas.');
  });
  dlg.addEventListener('close', () => {
    dlg?.remove();
    dlg = null;
  });
  function finish(msg: string) {
    host.persist();
    dlg!.close();
    host.rerender();
    toast(msg);
  }
  dlg.showModal();
  q<HTMLInputElement>('#n-tags')?.focus();
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------

function setSettled(data: AppData, id: string, v: boolean): void {
  const notes = (data.notes ??= {});
  if (notes[id]?.split) {
    notes[id].split!.settled = v || undefined;
    if (!v) delete notes[id].split!.settled;
    return;
  }
  // a divisão veio do lançamento manual conciliado
  for (const [mid, tid] of effectiveNotes(data).matches) {
    if (tid === id && notes[mid]?.split) {
      if (v) notes[mid].split!.settled = true;
      else delete notes[mid].split!.settled;
    }
  }
}

function moneyFrom(id: string): number | null {
  const el = document.getElementById(id) as HTMLInputElement | null;
  return el ? parseAmount(el.value) : null;
}

export function planAction(action: string, el: HTMLElement, host: PlanHost): boolean {
  const data = host.data();
  const value = el.dataset.value ?? '';
  switch (action) {
    case 'q-add':
      addEntry(host);
      return true;
    case 'q-method-chip':
    case 'q-person-chip': {
      if (action === 'q-method-chip') ui.method = value;
      else ui.person = value;
      saveQuickPrefs();
      const group = el.closest('.chip-group');
      for (const b of group?.querySelectorAll<HTMLElement>('.chip') ?? []) b.setAttribute('aria-pressed', String(action === 'q-method-chip' ? b.dataset.value === ui.method : b.dataset.value === ui.person));
      document.getElementById('q-text')?.focus();
      return true;
    }
    case 'tx-note':
      openNoteDialog(host, value);
      return true;
    case 'm-del': {
      const m = data.manual?.find((x) => x.id === value);
      if (!m || !confirm(`Excluir “${m.desc}” (${brl(m.amount)})?`)) return true;
      data.manual = data.manual!.filter((x) => x.id !== value);
      if (data.notes) delete data.notes[value];
      host.persist();
      host.rerender();
      return true;
    }
    case 'm-nomatch':
    case 'm-rematch': {
      const m = data.manual?.find((x) => x.id === value);
      if (!m) return true;
      if (action === 'm-nomatch') m.noMatch = true;
      else delete m.noMatch;
      host.persist();
      host.rerender();
      toast(action === 'm-nomatch' ? 'Separado: agora os dois contam no gasto.' : 'O app vai procurar o lançamento importado de novo.');
      return true;
    }
    case 'rcv-one':
    case 'rcv-undo':
      setSettled(data, value, action === 'rcv-one');
      host.persist();
      host.rerender();
      return true;
    case 'rcv-all': {
      const r = receivables(data).open.filter((x) => norm(x.with) === norm(value));
      for (const x of r) setSettled(data, x.id, true);
      host.persist();
      host.rerender();
      toast(`${value}: ${plural(r.length, 'divisão quitada', 'divisões quitadas')}.`);
      return true;
    }
    case 'g-new':
      ui.newGoal = true;
      ui.editingGoal = null;
      host.rerender();
      document.getElementById('g-name')?.focus();
      return true;
    case 'g-cancel':
      ui.newGoal = false;
      ui.editingGoal = null;
      host.rerender();
      return true;
    case 'g-edit':
      ui.editingGoal = value;
      ui.newGoal = false;
      host.rerender();
      return true;
    case 'g-del': {
      const g = data.goals?.find((x) => x.id === value);
      if (!g || !confirm(`Excluir a meta “${g.name}”? O histórico do que foi guardado também some.`)) return true;
      data.goals = data.goals!.filter((x) => x.id !== value);
      host.persist();
      host.rerender();
      return true;
    }
    case 'g-save': {
      const name = (document.getElementById('g-name') as HTMLInputElement).value.trim();
      const target = moneyFrom('g-target');
      const deadline = (document.getElementById('g-deadline') as HTMLInputElement).value;
      if (!name) {
        toast('Dê um nome para a meta.', 'error');
        return true;
      }
      if (!target) {
        toast('Informe o valor da meta.', 'error');
        return true;
      }
      const goals = (data.goals ??= []);
      const g = goals.find((x) => x.id === value);
      if (g) {
        g.name = name.slice(0, 80);
        g.target = target;
        if (/^\d{4}-\d{2}$/.test(deadline)) g.deadline = deadline;
        else delete g.deadline;
      } else {
        const saved = moneyFrom('g-saved');
        goals.push({
          id: newId('g'),
          name: name.slice(0, 80),
          target,
          createdAt: new Date().toISOString(),
          deposits: saved ? [{ date: today(), amount: saved }] : [],
          ...(/^\d{4}-\d{2}$/.test(deadline) ? { deadline } : {}),
        });
      }
      ui.newGoal = false;
      ui.editingGoal = null;
      host.persist();
      host.rerender();
      toast(g ? 'Meta atualizada.' : 'Meta criada.');
      return true;
    }
    case 'g-dep':
    case 'g-wd': {
      const g = data.goals?.find((x) => x.id === value);
      const v = moneyFrom(`g-amt-${value}`);
      if (!g) return true;
      if (!v) {
        toast('Digite o valor.', 'error');
        document.getElementById(`g-amt-${value}`)?.focus();
        return true;
      }
      g.deposits.push({ date: today(), amount: action === 'g-dep' ? v : -v });
      host.persist();
      host.rerender();
      const s = goalStatus(g, periodOf(today()));
      toast(s.done ? `${g.name}: meta alcançada!` : `${g.name}: ${brl(s.saved)} de ${brl(g.target)}.`);
      return true;
    }
  }
  return false;
}

export function planChange(action: string, el: HTMLInputElement | HTMLSelectElement, host: PlanHost): boolean {
  const data = host.data();
  switch (action) {
    case 'm-cat': {
      const m = data.manual?.find((x) => x.id === el.dataset.key);
      if (!m) return true;
      m.category = el.value;
      host.persist();
      host.rerender();
      return true;
    }
    case 'q-kind': {
      const cat = document.getElementById('q-cat') as HTMLSelectElement | null;
      if (cat) cat.disabled = el.value === 'entrada';
      return true;
    }
  }
  return false;
}

export function planInput(el: HTMLInputElement, host: PlanHost): void {
  if (el.dataset?.action !== 'q-text') return;
  ui.draft = el.value;
  const q = parseQuick(ui.draft, today(), ctxOf(host.data()));
  const p = document.getElementById('q-preview');
  if (p) p.innerHTML = previewText(q);
  fillFields(q);
}

export function planKeydown(e: KeyboardEvent, host: PlanHost): boolean {
  const el = e.target as HTMLElement;
  if (e.key === 'Enter' && !e.isComposing) {
    if (el.closest?.('.quick') && el.tagName === 'INPUT') {
      e.preventDefault();
      addEntry(host);
      return true;
    }
    const goalAmt = (el as HTMLInputElement).dataset?.action === 'g-amt' ? el.dataset.value : undefined;
    if (goalAmt) {
      e.preventDefault();
      planAction('g-dep', el, host);
      return true;
    }
    const form = el.closest?.('.goal-form') as HTMLElement | null;
    if (form && el.tagName === 'INPUT' && form.dataset.goal === undefined) {
      // outros formulários (Guardado, Renda, Contas…): campo que salva sozinho salva no Enter; senão, Enter = botão principal
      e.preventDefault();
      if ((el as HTMLInputElement).dataset.action) (el as HTMLInputElement).blur();
      else form.querySelector<HTMLButtonElement>('.btn.primary')?.click();
      return true;
    }
    if (form && el.tagName === 'INPUT') {
      e.preventDefault();
      const id = form.dataset.goal ?? '';
      const btn = document.createElement('button');
      btn.dataset.value = id;
      planAction('g-save', btn, host);
      return true;
    }
  }
  return false;
}

/** Atalho global "N": vai para a entrada rápida. Devolve true se tratou. */
export function quickShortcut(e: KeyboardEvent): boolean {
  if (e.key !== 'n' && e.key !== 'N') return false;
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  const t = e.target as HTMLElement;
  if (t.closest('input, textarea, select, [contenteditable], dialog')) return false;
  return true;
}

export function focusQuick(): void {
  const el = document.getElementById('q-text') as HTMLInputElement | null;
  el?.focus();
  el?.select();
}

export { manualToTx };
