// Projeção dos próximos meses: o que já está comprometido (parcelas + assinaturas)
// e uma estimativa do gasto variável, a partir do mês de referência.
import type { AppData, Rule } from './types.ts';
import type { InstRow } from './analysis.ts';
import { parseRules } from './categories.ts';
import { monthPeriods, monthView } from './month.ts';
import { addMonths, sum } from './text.ts';

export interface ProjectionRow {
  period: string;
  installments: number;
  instCount: number;
  subscriptions: number;
  variable: number;
  committed: number;
  total: number;
  /** renda média estimada − total previsto (só se houver extrato) */
  leftover?: number;
  /** compras cuja última parcela cai neste mês */
  ending: InstRow[];
}

export interface Projection {
  from: string;
  rows: ProjectionRow[];
  subscriptions: number;
  variable: number;
  income?: number;
  /** meses usados para estimar gasto variável e renda */
  basis: string[];
}

export function projection(data: AppData, period: string, months = 6, rules: Rule[] = parseRules(data.rulesText).rules): Projection {
  const cur = monthView(data, period, rules);
  const insts = cur.docs.flatMap((a) => a.installments);
  const subscriptions = cur.subsMonthly;

  // Base: o mês de referência e até 2 meses anteriores com dados
  const have = new Set(monthPeriods(data));
  const basis = [period];
  for (let k = 1; k <= 24 && basis.length < 3; k++) {
    const p = addMonths(period, -k);
    if (have.has(p)) basis.push(p);
  }
  const views = basis.map((p) => (p === period ? cur : monthView(data, p, rules)));
  const variable = Math.max(0, Math.round(sum(views.map((v) => v.spend - v.instTotal - v.subsMonthly)) / views.length));
  const withIncome = views.filter((v) => v.docs.some((d) => d.st.kind === 'extrato' && d.st.source !== 'manual') && v.income > 0);
  const income = withIncome.length ? Math.round(sum(withIncome.map((v) => v.income)) / withIncome.length) : undefined;

  const rows: ProjectionRow[] = [];
  for (let k = 1; k <= months; k++) {
    const active = insts.filter((i) => i.remainingCount >= k);
    const installments = sum(active.map((i) => i.value));
    const committed = installments + subscriptions;
    const total = committed + variable;
    rows.push({
      period: addMonths(period, k),
      installments,
      instCount: active.length,
      subscriptions,
      variable,
      committed,
      total,
      leftover: income !== undefined ? income - total : undefined,
      ending: insts.filter((i) => i.remainingCount === k),
    });
  }
  return { from: period, rows, subscriptions, variable, income, basis };
}
