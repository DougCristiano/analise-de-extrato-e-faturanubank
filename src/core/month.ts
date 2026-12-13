// Visão do mês: junta a fatura do cartão e o extrato da conta de um mesmo mês de referência.
// Não há dupla contagem: no extrato, o pagamento da fatura fica fora do gasto (tipo 'fatura').
import type { AppData, Rule, Statement } from './types.ts';
import { analyze, type Analysis, type Bar } from './analysis.ts';
import { parseRules, UNCLASSIFIED } from './categories.ts';
import { addMonths, sum } from './text.ts';
import { manualPeriods, manualStatement, othersShare } from './planning.ts';
import { byPerson, type PersonMonth } from './people.ts';

export interface MonthView {
  period: string;
  docs: Analysis[];
  spend: number;
  income: number;
  instTotal: number;
  futureInst: number;
  subsMonthly: number;
  byCategory: Bar[];
  alerts: string[];
  unclassified: number;
  /** parte de terceiros nos gastos divididos (já descontada de spend e byCategory) */
  shared: number;
  /** gasto (sua parte) por etiqueta */
  byTag: Bar[];
  /** gasto e entradas por pessoa da família (vazio se não houver pessoas cadastradas) */
  people: PersonMonth[];
  /** dinheiro que mudou de conta entre pessoas da família (não é gasto nem renda) */
  internal: number;
}

/** Meses de referência com algum documento, do mais recente para o mais antigo. */
export function monthPeriods(data: AppData): string[] {
  return [...new Set([...data.statements.map((s) => s.period), ...manualPeriods(data)])].sort().reverse();
}

/** O mês tem algum documento importado ou lançamento manual? */
export function hasPeriod(data: AppData, period: string): boolean {
  return data.statements.some((s) => s.period === period) || manualPeriods(data).includes(period);
}

function mergeBars(lists: Bar[][]): Bar[] {
  const map = new Map<string, Bar>();
  for (const list of lists) {
    for (const b of list) {
      const m = map.get(b.label) ?? { label: b.label, value: 0, count: 0 };
      m.value += b.value;
      m.count += b.count;
      map.set(b.label, m);
    }
  }
  return [...map.values()].filter((b) => b.value !== 0).sort((a, b) => b.value - a.value);
}

export function monthView(data: AppData, period: string, rules: Rule[] = parseRules(data.rulesText).rules): MonthView {
  const sts: Statement[] = data.statements
    .filter((s) => s.period === period)
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'fatura' ? -1 : 1));
  const manual = manualStatement(data, period);
  if (manual) sts.push(manual);
  const docs = sts.map((st) => analyze(st, { data, rules }));
  // divisões: só a sua parte conta como gasto do mês
  const shareByCat = new Map<string, number>();
  const tags = new Map<string, Bar>();
  let shared = 0;
  for (const t of docs.flatMap((a) => a.spendTxs)) {
    const other = othersShare(t.amount, t.note);
    if (other) {
      shared += other;
      shareByCat.set(t.category, (shareByCat.get(t.category) ?? 0) + other);
    }
    for (const tag of t.note?.tags ?? []) {
      const b = tags.get(tag) ?? { label: tag, value: 0, count: 0 };
      b.value += t.amount - other;
      b.count++;
      tags.set(tag, b);
    }
  }
  const byCategory = mergeBars(docs.map((a) => a.byCategory))
    .map((b) => ({ ...b, value: b.value - (shareByCat.get(b.label) ?? 0) }))
    .filter((b) => b.value !== 0)
    .sort((a, b) => b.value - a.value);
  return {
    period,
    docs,
    spend: sum(docs.map((a) => a.spend)) - shared,
    income: sum(docs.map((a) => a.income)),
    instTotal: sum(docs.map((a) => a.instTotal)),
    futureInst: sum(docs.map((a) => a.futureInst)),
    subsMonthly: sum(docs.map((a) => a.subsMonthly)),
    byCategory,
    alerts: docs.flatMap((a) => a.alerts),
    unclassified: sum(docs.map((a) => a.spendTxs.filter((t) => t.category === UNCLASSIFIED).length)),
    shared,
    byTag: [...tags.values()].sort((a, b) => b.value - a.value),
    people: (data.people ?? []).length ? byPerson(data, docs, (t) => t.amount - othersShare(t.amount, t.note)) : [],
    internal: sum(docs.flatMap((a) => a.txs).filter((t) => t.internal && t.amount > 0).map((t) => t.amount)),
  };
}

export interface MonthBaseline {
  /** meses anteriores usados na média (só os que têm documentos) */
  periods: string[];
  spend: number;
  byCategory: Map<string, number>;
}

/** Média dos até `n` meses anteriores a `period` que têm dados. */
/** Meses que servem de base para médias: com documentos e, havendo faturas, só os que têm a fatura (mês sem fatura sai menor). */
export function basePeriods(data: AppData): Set<string> {
  const faturas = new Set(data.statements.filter((s) => s.kind === 'fatura').map((s) => s.period));
  return new Set(monthPeriods(data).filter((p) => !faturas.size || faturas.has(p)));
}

/** Média de valores em ordem cronológica, contando só a partir do primeiro mês com gasto (antes a categoria não existia). */
export function avgSinceFirst(chrono: number[]): number {
  const i = chrono.findIndex((x) => x > 0);
  if (i < 0) return 0;
  const used = chrono.slice(i);
  return Math.round(used.reduce((s, x) => s + x, 0) / used.length);
}

export function baseline(data: AppData, period: string, n = 3, rules: Rule[] = parseRules(data.rulesText).rules): MonthBaseline {
  const have = basePeriods(data);
  const periods: string[] = [];
  for (let k = 1; k <= 24 && periods.length < n; k++) {
    const p = addMonths(period, -k);
    if (have.has(p)) periods.push(p);
  }
  const views = [...periods].reverse().map((p) => monthView(data, p, rules)); // mais antigo primeiro
  const cats = new Set(views.flatMap((v) => v.byCategory.map((b) => b.label)));
  const byCategory = new Map<string, number>();
  for (const c of cats) byCategory.set(c, avgSinceFirst(views.map((v) => v.byCategory.find((b) => b.label === c)?.value ?? 0)));
  const k = periods.length || 1;
  return { periods, spend: Math.round(views.reduce((s, v) => s + v.spend, 0) / k), byCategory };
}
