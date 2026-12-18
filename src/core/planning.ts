// Lançamentos manuais, conciliação com o que foi importado, anotações (etiquetas, nota,
// categoria do lançamento, divisão) e o "a receber" das divisões.
import type { AppData, ManualTx, Statement, Tx, TxNote } from './types.ts';
import { categorize, INCOME_CAT, REFUND_CAT, UNCLASSIFIED, type CategoryContext } from './categories.ts';
import { isoDate, merchantKey, norm, parseMoney, periodOf, sum, titleCase } from './text.ts';

export const CASH = 'Dinheiro';
/** compra no cartão de crédito da casa: entra no limite do cartão até a fatura chegar */
export const CARD = 'Cartão da casa';

/** Formas de pagamento sugeridas no formulário. */
export const METHODS = [CARD, 'Débito', 'Pix', CASH, 'Outro cartão', 'Outro'];

/** Anotações no cartão da casa ainda não achadas na fatura importada, com a data dentro do período. */
export function pendingCardEntries(data: AppData, period: string): { entry: ManualTx; person: string }[] {
  const { matches, byId } = effectiveNotes(data);
  return (data.manual ?? [])
    .filter((m) => m.method === CARD && m.amount > 0 && periodOf(m.date) === period && !matches.has(m.id))
    .map((m) => ({ entry: m, person: byId.get(m.id)?.person ?? '' }));
}

// ---------------------------------------------------------------------------
// Conciliação: um lançamento manual que depois aparece na fatura/extrato não conta duas vezes.
// ---------------------------------------------------------------------------

/** Dias de tolerância: a compra pode aparecer até 1 dia antes ou 6 depois da data digitada. */
const BEFORE = 1;
const AFTER = 6;

function dayNum(iso: string): number {
  return Math.floor(Date.parse(iso + 'T12:00:00Z') / 86400000);
}

function canMatch(m: ManualTx): boolean {
  return !m.noMatch && norm(m.method ?? '') !== norm(CASH);
}

function sameKind(m: ManualTx, t: Tx): boolean {
  if (m.amount > 0) return t.type === 'compra' || t.type === 'encargo';
  return t.type === 'receita';
}

/** id do lançamento manual -> id da transação importada que é o mesmo gasto. */
export function reconcile(data: AppData): Map<string, string> {
  const out = new Map<string, string>();
  const manual = (data.manual ?? []).filter(canMatch);
  if (!manual.length) return out;
  const byAmount = new Map<number, Tx[]>();
  for (const st of data.statements) {
    for (const t of st.txs) {
      const list = byAmount.get(t.amount) ?? [];
      list.push(t);
      byAmount.set(t.amount, list);
    }
  }
  const used = new Set<string>();
  // mais antigos primeiro: cada transação importada casa com um só lançamento
  for (const m of [...manual].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1))) {
    const d = dayNum(m.date);
    let best: Tx | undefined;
    let bestDist = Infinity;
    for (const t of byAmount.get(m.amount) ?? []) {
      if (used.has(t.id) || !sameKind(m, t)) continue;
      const diff = dayNum(t.date) - d;
      if (diff < -BEFORE || diff > AFTER) continue;
      if (Math.abs(diff) < bestDist) {
        best = t;
        bestDist = Math.abs(diff);
      }
    }
    if (best) {
      used.add(best.id);
      out.set(m.id, best.id);
    }
  }
  return out;
}

export interface Notes {
  /** anotações efetivas por id de transação (inclui as herdadas do lançamento manual conciliado) */
  byId: Map<string, TxNote>;
  /** lançamento manual -> transação importada */
  matches: Map<string, string>;
}

const cache = new WeakMap<AppData, { sig: string; notes: Notes }>();

/** Anotações efetivas. O que foi digitado no lançamento manual passa para a transação importada que casou com ele. */
export function effectiveNotes(data: AppData): Notes {
  const sig = `${data.statements.map((s) => `${s.id}:${s.txs.length}`).join('|')}#${JSON.stringify(data.manual ?? [])}#${JSON.stringify(data.notes ?? {})}`;
  const hit = cache.get(data);
  if (hit && hit.sig === sig) return hit.notes;
  const raw = data.notes ?? {};
  const byId = new Map<string, TxNote>(Object.entries(raw));
  for (const m of data.manual ?? []) byId.set(m.id, { category: m.category, ...raw[m.id] });
  const matches = reconcile(data);
  for (const [mid, tid] of matches) {
    const from = byId.get(mid) ?? {};
    const own = raw[tid] ?? {};
    const tags = [...new Set([...(from.tags ?? []), ...(own.tags ?? [])])];
    const merged: TxNote = { ...from, ...own };
    if (tags.length) merged.tags = tags;
    byId.set(tid, merged);
  }
  const notes = { byId, matches };
  cache.set(data, { sig, notes });
  return notes;
}

export function manualToTx(m: ManualTx): Tx {
  return {
    id: m.id,
    date: m.date,
    desc: m.desc,
    raw: m.method ? `${m.method} - ${m.desc}` : m.desc,
    key: merchantKey(m.desc),
    amount: m.amount,
    type: m.amount >= 0 ? 'compra' : 'receita',
  };
}

/** Documento virtual com os lançamentos manuais do mês que não casaram com nada importado. */
export function manualStatement(data: AppData, period: string): Statement | undefined {
  const { matches } = effectiveNotes(data);
  const list = (data.manual ?? []).filter((m) => periodOf(m.date) === period && !matches.has(m.id));
  if (!list.length) return undefined;
  const txs = list.sort((a, b) => (a.date < b.date ? -1 : 1)).map(manualToTx);
  return {
    id: `manual:${period}`,
    kind: 'extrato',
    bank: 'manual',
    source: 'manual',
    fileName: 'Lançamentos manuais',
    importedAt: '',
    period,
    startDate: txs[0].date,
    endDate: txs[txs.length - 1].date,
    summary: {},
    checks: [],
    warnings: [],
    txs,
  };
}

export function manualPeriods(data: AppData): string[] {
  return [...new Set((data.manual ?? []).map((m) => periodOf(m.date)))];
}

export function newId(prefix: string): string {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefix}:${Date.now().toString(36)}${rnd}`;
}

// ---------------------------------------------------------------------------
// Entrada rápida: "35,90 padaria ontem", "+1200 freela 05/11", "uber 23,40 pix"
// ---------------------------------------------------------------------------

export interface QuickEntry {
  amount: number; // centavos, positivo = gasto, negativo = entrada
  desc: string;
  date: string;
  method?: string;
  category: string;
}

const DAY_WORDS: Record<string, number> = { hoje: 0, ontem: -1, anteontem: -2 };
const INCOME_WORDS = /^(recebi|receb\w*|entrada|ganhei)$/;
/** Ficam na descrição e marcam entrada; reembolso/estorno não é renda (abate o gasto). */
const INCOME_DESC_WORDS = /^(salario)$/;
const REFUND_WORDS = /^(reembolso|estorno|devolucao)$/;
const METHOD_WORDS: [RegExp, string][] = [
  [/^(dinheiro|especie|cash)$/, CASH],
  [/^pix$/, 'Pix'],
  [/^debito$/, 'Débito'],
  [/^(cartao|credito|cc)$/, CARD],
];
const FILLER = /^(no|na|em|de|do|da|com|pra|para|o|a|reais|rs|r\$)$/;

function shiftDays(iso: string, n: number): string {
  const d = new Date(dayNum(iso) * 86400000 + n * 86400000);
  return isoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** Interpreta uma linha digitada. `today` em AAAA-MM-DD. Devolve null se não achar valor. */
export function parseQuick(text: string, today: string, ctx?: CategoryContext): QuickEntry | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  let amount: number | null = null;
  let income = false;
  let date = today;
  let method: string | undefined;
  let refund = false;
  const rest: string[] = [];
  for (const w of words) {
    const n = norm(w).replace(/[.,;:!]+$/, '');
    if (w === '+' || w === '-') {
      if (w === '+') income = true;
      continue;
    }
    if (REFUND_WORDS.test(n)) refund = income = true;
    else if (INCOME_DESC_WORDS.test(n)) income = true;
    if (amount === null && /^[+-]?(r\$)?\d[\d.]*(,\d{1,2})?$|^[+-]?(r\$)?\d+(\.\d{1,2})$/i.test(w)) {
      let s = w.replace(/^r\$/i, '');
      if (s.startsWith('+')) {
        income = true;
        s = s.slice(1);
      } else if (s.startsWith('-')) s = s.slice(1);
      // "12.50" é decimal; "1.200" é milhar
      if (/^\d+\.\d{1,2}$/.test(s)) s = s.replace('.', ',');
      const v = parseMoney(s);
      if (v !== null && v > 0) {
        amount = v;
        continue;
      }
    }
    if (n in DAY_WORDS) {
      date = shiftDays(today, DAY_WORDS[n]);
      continue;
    }
    const dm = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(n);
    if (dm) {
      const [ty, tm] = today.split('-').map(Number);
      const d = +dm[1];
      const mo = +dm[2];
      let y = dm[3] ? +dm[3] : ty;
      if (y < 100) y += 2000;
      if (!dm[3] && mo > tm) y--; // "28/12" digitado em janeiro é do ano passado
      if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
        date = isoDate(y, mo, d);
        continue;
      }
    }
    if (INCOME_WORDS.test(n)) {
      income = true;
      continue;
    }
    const meth = METHOD_WORDS.find(([re]) => re.test(n));
    if (meth && !method) {
      method = meth[1];
      continue;
    }
    rest.push(w);
  }
  if (amount === null) return null;
  // tira palavras de ligação nas pontas ("em dinheiro", "no mercado")
  while (rest.length && FILLER.test(norm(rest[0]))) rest.shift();
  while (rest.length && FILLER.test(norm(rest[rest.length - 1]))) rest.pop();
  const descRaw = rest.join(' ');
  const desc = descRaw ? descRaw.charAt(0).toUpperCase() + descRaw.slice(1) : income ? 'Entrada' : 'Gasto';
  const signed = income ? -amount : amount;
  let category = refund ? REFUND_CAT : income ? INCOME_CAT : UNCLASSIFIED;
  if (ctx && !income && descRaw) {
    const c = categorize(manualToTx({ id: '', date, desc, amount: signed, category: '', createdAt: '' }), ctx);
    category = c;
  }
  return { amount: signed, desc: titleIfShouting(desc), date, method, category };
}

function titleIfShouting(s: string): string {
  return s.length > 3 && s === s.toUpperCase() && /[A-Z]/.test(s) ? titleCase(s) : s;
}

// ---------------------------------------------------------------------------
// Divisões: quem deve o quê
// ---------------------------------------------------------------------------

export interface ReceivableRow {
  id: string;
  date: string;
  desc: string;
  total: number;
  mine: number;
  owed: number;
  with: string;
  settled: boolean;
}

export interface Receivables {
  open: ReceivableRow[];
  settled: ReceivableRow[];
  /** pessoa -> total em aberto */
  byPerson: { name: string; owed: number; count: number }[];
  totalOpen: number;
}

export function receivables(data: AppData): Receivables {
  const { byId, matches } = effectiveNotes(data);
  const matchedManual = new Set(matches.keys());
  const txs: Tx[] = [...data.statements.flatMap((s) => s.txs), ...(data.manual ?? []).filter((m) => !matchedManual.has(m.id)).map(manualToTx)];
  const rows: ReceivableRow[] = [];
  for (const t of txs) {
    const sp = byId.get(t.id)?.split;
    if (!sp || t.amount <= 0) continue;
    const mine = Math.min(Math.max(0, sp.mine), t.amount);
    rows.push({ id: t.id, date: t.date, desc: t.desc, total: t.amount, mine, owed: t.amount - mine, with: sp.with, settled: !!sp.settled });
  }
  rows.sort((a, b) => (a.date < b.date ? 1 : -1));
  const open = rows.filter((r) => !r.settled && r.owed > 0);
  const people = new Map<string, { name: string; owed: number; count: number }>();
  for (const r of open) {
    const k = norm(r.with);
    const p = people.get(k) ?? { name: r.with, owed: 0, count: 0 };
    p.owed += r.owed;
    p.count++;
    people.set(k, p);
  }
  return {
    open,
    settled: rows.filter((r) => r.settled || r.owed === 0),
    byPerson: [...people.values()].sort((a, b) => b.owed - a.owed),
    totalOpen: sum(open.map((r) => r.owed)),
  };
}

/** Parte de terceiros de um gasto (0 se não estiver dividido). */
export function othersShare(amount: number, note: TxNote | undefined): number {
  const sp = note?.split;
  if (!sp || amount <= 0) return 0;
  return amount - Math.min(Math.max(0, sp.mine), amount);
}

/** Todas as etiquetas e pessoas já usadas (para sugestões). */
export function knownTags(data: AppData): string[] {
  const set = new Set<string>();
  for (const n of Object.values(data.notes ?? {})) for (const t of n.tags ?? []) set.add(t);
  return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

export function knownPeople(data: AppData): string[] {
  const map = new Map<string, string>();
  for (const n of Object.values(data.notes ?? {})) if (n.split?.with) map.set(norm(n.split.with), n.split.with);
  return [...map.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** "viagem, Casa ,viagem" -> ["viagem", "Casa"] */
export function parseTags(s: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of s.split(/[,;#]/)) {
    const t = raw.trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!t || seen.has(norm(t))) continue;
    seen.add(norm(t));
    out.push(t);
  }
  return out.slice(0, 12);
}

/** Remove campos vazios; devolve undefined se a anotação ficou vazia. */
export function cleanNote(n: TxNote): TxNote | undefined {
  const out: TxNote = {};
  if (n.tags?.length) out.tags = n.tags;
  if (n.note?.trim()) out.note = n.note.trim().slice(0, 500);
  if (n.category) out.category = n.category;
  if (n.person) out.person = n.person;
  if (n.item) out.item = n.item;
  if (n.scope) out.scope = n.scope;
  if (n.split && n.split.with.trim()) out.split = { mine: Math.max(0, Math.round(n.split.mine)), with: n.split.with.trim().slice(0, 60), ...(n.split.settled ? { settled: true } : {}) };
  return Object.keys(out).length ? out : undefined;
}
