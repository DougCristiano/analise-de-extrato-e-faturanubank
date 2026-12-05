// Visão do mês: junta a fatura do cartão e o extrato da conta de um mesmo mês de referência.
// Não há dupla contagem: no extrato, o pagamento da fatura fica fora do gasto (tipo 'fatura').
import type { AppData, Rule, Statement } from './types.ts';
import { analyze, type Analysis, type Bar } from './analysis.ts';
import { parseRules, UNCLASSIFIED } from './categories.ts';
import { addMonths, sum } from './text.ts';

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
}

/** Meses de referência com algum documento, do mais recente para o mais antigo. */
export function monthPeriods(data: AppData): string[] {
  return [...new Set(data.statements.map((s) => s.period))].sort().reverse();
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
  const docs = sts.map((st) => analyze(st, { data, rules }));
  return {
    period,
    docs,
    spend: sum(docs.map((a) => a.spend)),
    income: sum(docs.map((a) => a.income)),
    instTotal: sum(docs.map((a) => a.instTotal)),
    futureInst: sum(docs.map((a) => a.futureInst)),
    subsMonthly: sum(docs.map((a) => a.subsMonthly)),
    byCategory: mergeBars(docs.map((a) => a.byCategory)),
    alerts: docs.flatMap((a) => a.alerts),
    unclassified: sum(docs.map((a) => a.spendTxs.filter((t) => t.category === UNCLASSIFIED).length)),
  };
}

export interface MonthBaseline {
  /** meses anteriores usados na média (só os que têm documentos) */
  periods: string[];
  spend: number;
  byCategory: Map<string, number>;
}

/** Média dos até `n` meses anteriores a `period` que têm dados. */
export function baseline(data: AppData, period: string, n = 3, rules: Rule[] = parseRules(data.rulesText).rules): MonthBaseline {
  const have = new Set(data.statements.map((s) => s.period));
  const periods: string[] = [];
  for (let k = 1; k <= 24 && periods.length < n; k++) {
    const p = addMonths(period, -k);
    if (have.has(p)) periods.push(p);
  }
  const byCategory = new Map<string, number>();
  let spend = 0;
  for (const p of periods) {
    const v = monthView(data, p, rules);
    spend += v.spend;
    for (const b of v.byCategory) byCategory.set(b.label, (byCategory.get(b.label) ?? 0) + b.value);
  }
  const k = periods.length || 1;
  for (const [c, v] of byCategory) byCategory.set(c, Math.round(v / k));
  return { periods, spend: Math.round(spend / k), byCategory };
}
