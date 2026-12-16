// Projeção dos próximos meses: o que já está comprometido (parcelas + assinaturas)
// e uma estimativa do gasto variável, a partir do mês de referência.
import type { AppData, Rule } from './types.ts';
import type { InstRow } from './analysis.ts';
import { parseRules } from './categories.ts';
import { monthPeriods, monthView } from './month.ts';
import { addMonths, sum } from './text.ts';
import { costPlanned, loanPlanned } from './car.ts';
import { billMatches, houseOf } from './house.ts';
import { billActive, billCar, billExpected } from './houseplan.ts';

/** Categorias que o previsto do carro cobre (saem do variável para não contar duas vezes). */
const CAR_CATS = ['Automóvel'];

/** Previsto do carro no mês: parcela + custos de mês certo que não são do dia a dia (IPVA, licenciamento, revisão). */
export function carPlannedMonth(data: AppData, p: string): number {
  let v = 0;
  for (const car of data.cars ?? []) {
    v += loanPlanned(car, p)?.value ?? 0;
    for (const c of car.costs) {
      if (c.every <= 1) continue;
      const pl = costPlanned(car, c, p);
      if (pl && !pl.provision) v += pl.value;
    }
  }
  return v;
}

export interface ProjectionRow {
  period: string;
  installments: number;
  instCount: number;
  subscriptions: number;
  variable: number;
  /** carro: parcela do financiamento e custos com mês (IPVA, licenciamento, revisão) */
  car: number;
  /** Contas da casa que valem no mês (aluguel, escola…), fora a parcela do carro e as que já são assinatura */
  bills: number;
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
  /** de onde veio a renda: o cadastro em Renda (previsto) ou a média dos extratos */
  incomeFrom?: 'cadastro' | 'extrato';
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
  const hasCar = (data.cars ?? []).some((c) => c.loan?.amount || c.costs.some((x) => x.every > 1));
  const carHist = (v: ReturnType<typeof monthView>) => (hasCar ? sum(v.byCategory.filter((b) => CAR_CATS.includes(b.label)).map((b) => b.value)) : 0);
  // Contas da casa: o previsto de cada uma entra no comprometido; o que elas já pagaram nas faturas/extratos sai do variável
  const subTxs = cur.docs.flatMap((a) => a.spendTxs).filter((t) => t.sub);
  // conta que vem no cartão já está no gasto do cartão (variável/assinaturas): não soma de novo
  const bills = (houseOf(data).bills ?? []).filter((b) => !b.onCard && !billCar(data, b) && !subTxs.some((t) => billMatches(b, t)));
  // conta variável (luz, água): projeta a média dos últimos pagamentos
  const billAmt = new Map(bills.map((b) => [b.id, b.variable ? billExpected(data, b, addMonths(period, 1), rules).value : b.amount]));
  const billHist = (v: ReturnType<typeof monthView>) => sum(v.docs.flatMap((a) => a.spendTxs).filter((t) => !t.sub && bills.some((b) => billMatches(b, t))).map((t) => t.amount));
  const variable = Math.max(0, Math.round(sum(views.map((v) => v.spend - v.instTotal - v.subsMonthly - carHist(v) - billHist(v))) / views.length));
  // renda: meses com extrato entre os 3 últimos com dados (com ou sem fatura)
  const incomeMonths = monthPeriods(data).filter((p) => p <= period).slice(0, 3).map(viewOf);
  const withIncome = incomeMonths.filter((v) => v.docs.some((d) => d.st.kind === 'extrato' && d.st.source !== 'manual') && v.income > 0);
  const fromDocs = withIncome.length ? Math.round(sum(withIncome.map((v) => v.income)) / withIncome.length) : undefined;
  // renda cadastrada (Renda): é a mesma base do Painel, da Divisão e da Visão do ano; o extrato só substitui quando não há cadastro
  const planned = sum(houseOf(data).incomes.map((x) => x.amount));
  const income = planned > 0 ? planned : fromDocs;
  const incomeFrom: 'cadastro' | 'extrato' | undefined = planned > 0 ? 'cadastro' : fromDocs !== undefined ? 'extrato' : undefined;

  const rows: ProjectionRow[] = [];
  for (let k = 1; k <= months; k++) {
    const active = insts.filter((i) => i.remainingCount >= k);
    const installments = sum(active.map((i) => i.value));
    const p = addMonths(period, k);
    const car = carPlannedMonth(data, p);
    const billsP = sum(bills.filter((b) => billActive(data, b, p)).map((b) => billAmt.get(b.id) ?? b.amount));
    const committed = installments + subscriptions + car + billsP;
    const total = committed + variable;
    rows.push({
      period: p,
      car,
      bills: billsP,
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
  return { from: period, ref, rows, subscriptions, variable, income, incomeFrom, incomeMonths: withIncome.map((v) => v.period), basis };
}
