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
  /** meses usados para estimar o gasto variável */
  basis: string[];
  /** mês de onde vêm parcelas e assinaturas (a última fatura até o mês escolhido) */
  ref: string;
  /** meses com extrato usados na renda média */
  incomeMonths: string[];
}

export function projection(data: AppData, period: string, months = 6, rules: Rule[] = parseRules(data.rulesText).rules): Projection {
  // Parcelas e assinaturas vêm da fatura: se o mês escolhido ainda não tem fatura, usa a última que tem.
  const faturaMonths = new Set(data.statements.filter((s) => s.kind === 'fatura').map((s) => s.period));
  let ref = period;
  if (faturaMonths.size && !faturaMonths.has(ref)) ref = [...faturaMonths].filter((p) => p < period).sort().pop() ?? period;
  const cur = monthView(data, ref, rules);
  const insts = cur.docs.flatMap((a) => a.installments);
  const subscriptions = cur.subsMonthly;

  // Base: até 3 meses com dados, de preferência completos (com fatura): mês sem fatura deixaria o variável menor ou distorcido
  const have = new Set(monthPeriods(data).filter((p) => !faturaMonths.size || faturaMonths.has(p)));
  const basis: string[] = [];
  for (let k = 0; k <= 24 && basis.length < 3; k++) {
    const p = addMonths(period, -k);
    if (have.has(p)) basis.push(p);
  }
  if (!basis.length) basis.push(period);
  const allViews = new Map<string, ReturnType<typeof monthView>>([[ref, cur]]);
  const viewOf = (p: string) => allViews.get(p) ?? allViews.set(p, monthView(data, p, rules)).get(p)!;
  const views = basis.map(viewOf);
  const variable = Math.max(0, Math.round(sum(views.map((v) => v.spend - v.instTotal - v.subsMonthly)) / views.length));
  // renda: meses com extrato entre os 3 últimos com dados (com ou sem fatura)
  const incomeMonths = monthPeriods(data).filter((p) => p <= period).slice(0, 3).map(viewOf);
  const withIncome = incomeMonths.filter((v) => v.docs.some((d) => d.st.kind === 'extrato' && d.st.source !== 'manual') && v.income > 0);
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
  return { from: period, ref, rows, subscriptions, variable, income, incomeMonths: withIncome.map((v) => v.period), basis };
}
