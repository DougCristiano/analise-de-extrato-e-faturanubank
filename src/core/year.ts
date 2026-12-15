// Visão do ano: todos os meses lado a lado, por área ou por categoria, para enxergar padrões.
// Meses sem documento ficam "sem dados" (não viram zero). Uma área que só começou no meio do ano
// (ex.: Crianças) tem a média contada a partir do primeiro mês em que aparece.
import type { AppData, Rule } from './types.ts';
import { parseRules } from './categories.ts';
import { hasPeriod, monthPeriods } from './month.ts';
import { houseOf, houseView, type HouseView } from './house.ts';
import { pad2, sum } from './text.ts';
import { brl } from './format.ts';

export interface YearCell {
  period: string;
  /** undefined = mês sem dados */
  value?: number;
  ofIncome?: number;
  /** 'antes' = mês com dados, mas antes da linha existir */
  /** 'parcial' = mês sem fatura (num ano que tem faturas): aparece, mas fica fora da média e das marcas */
  mark?: 'alto' | 'baixo' | 'antes' | 'parcial';
}

export interface YearRow {
  id: string;
  name: string;
  /** área da categoria (só nas linhas de categoria) */
  area?: string;
  cells: YearCell[];
  total: number;
  /** primeiro mês com gasto nesta linha */
  since?: string;
  /** meses com dados desde `since` */
  months: number;
  /** média por mês desde `since` (só meses com dados) */
  avg: number;
  /** total / renda dos mesmos meses */
  ofIncome?: number;
  peak?: { period: string; value: number };
  /** média dos últimos 3 meses com dados ÷ média dos anteriores − 1 */
  trend?: number;
  /** média mensal no ano anterior (undefined = não existia no ano anterior) */
  prevAvg?: number;
  /** meses (ativos) que têm renda: a % da renda vale só para eles */
  incomeMonths: number;
}

export interface Coverage {
  period: string;
  faturas: number;
  extratos: number;
  manual: number;
}

export interface YearTotals {
  income: number;
  spend: number;
  /** gasto só dos meses que têm renda (para a % da renda) */
  spendWithIncome: number;
  savedWithIncome: number;
  saved: number;
  fixed: number;
  /** meses com dados */
  months: number;
  /** meses com renda (para a média da renda) */
  incomeMonths: number;
  /** média do gasto por mês (sem os meses parciais) e da renda por mês (só meses com renda) */
  avgSpend: number;
  avgIncome: number;
  avgSaved: number;
}

export interface YearView {
  year: string;
  periods: string[];
  coverage: Coverage[];
  /** meses sem fatura num ano que tem faturas (fora das médias) */
  partial: boolean[];
  /** renda, gasto, guardado por mês (undefined = sem dados) */
  income: (number | undefined)[];
  /** quanto da renda do mês ainda é só o previsto (não achado no extrato nem digitado) */
  incomePending: number[];
  spend: (number | undefined)[];
  saved: (number | undefined)[];
  areas: YearRow[];
  categories: YearRow[];
  totals: YearTotals;
  prev?: { year: string; totals: YearTotals };
  insights: string[];
}

/** Anos com algum documento ou lançamento, do mais recente para o mais antigo. */
export function yearsWithData(data: AppData): string[] {
  return [...new Set(monthPeriods(data).map((p) => p.slice(0, 4)))].sort().reverse();
}

export function yearPeriods(year: string): string[] {
  return Array.from({ length: 12 }, (_, i) => `${year}-${pad2(i + 1)}`);
}

/** Variação "alta/baixa": 30% acima ou abaixo da média e pelo menos R$ 50 de diferença. */
const HIGH = 1.3;
const LOW = 0.7;
const MIN_DIFF = 5000;

function partialOf(data: AppData, periods: string[], views: (HouseView | undefined)[]): boolean[] {
  const hasFatura = periods.map((p) => data.statements.some((s) => s.kind === 'fatura' && s.period === p));
  const any = hasFatura.some(Boolean);
  return periods.map((_, i) => any && !!views[i] && !hasFatura[i]);
}

function avgIncomeOf(views: (HouseView | undefined)[]): number {
  const inc = views.filter((v): v is HouseView => !!v && v.income.total > 0).map((v) => v.income.total);
  return inc.length ? sum(inc) / inc.length : 0;
}

function buildRow(id: string, name: string, periods: string[], views: (HouseView | undefined)[], valueOf: (v: HouseView) => number, area?: string, partial: boolean[] = []): YearRow {
  const vals = views.map((v) => (v ? valueOf(v) : undefined));
  const sinceIdx = vals.findIndex((x, i) => x !== undefined && x > 0 && !partial[i]);
  const since = sinceIdx >= 0 ? periods[sinceIdx] : undefined;
  const active = vals.map((x, i) => (sinceIdx >= 0 && i >= sinceIdx && x !== undefined && !partial[i] ? x : undefined));
  const used = active.filter((x): x is number => x !== undefined);
  const total = sum(vals.filter((x): x is number => x !== undefined));
  const avg = used.length ? Math.round(sum(used) / used.length) : 0;
  // % da renda: só meses que têm renda (mês sem extrato nem renda cadastrada não entra na conta)
  const withIncome = views.map((v, i) => (active[i] !== undefined && v && v.income.total > 0 ? i : -1)).filter((i) => i >= 0);
  const incomeAvg = avgIncomeOf(views);
  const cells: YearCell[] = periods.map((p, i) => {
    const v = views[i];
    const value = vals[i];
    if (!v || value === undefined) return { period: p };
    const cell: YearCell = { period: p, value, ...(v.income.total > 0 ? { ofIncome: value / v.income.total } : {}) };
    if (partial[i]) cell.mark = 'parcial';
    else if (sinceIdx < 0 || i < sinceIdx) cell.mark = 'antes';
    else if (used.length >= 3 && value > avg * HIGH && value - avg >= MIN_DIFF) cell.mark = 'alto';
    else if (used.length >= 3 && value < avg * LOW && avg - value >= MIN_DIFF) cell.mark = 'baixo';
    return cell;
  });
  let peak: YearRow['peak'];
  active.forEach((x, i) => {
    if (x !== undefined && (!peak || x > peak.value)) peak = { period: periods[i], value: x };
  });
  let trend: number | undefined;
  if (used.length >= 5) {
    const last = used.slice(-3);
    const before = used.slice(0, -3);
    const a = sum(before) / before.length;
    if (a > 0) trend = sum(last) / last.length / a - 1;
  }
  return {
    id,
    name,
    ...(area ? { area } : {}),
    cells,
    total,
    ...(since ? { since } : {}),
    months: used.length,
    avg,
    // % da renda = média do gasto por mês ÷ média da renda por mês (meses com renda): bate com a coluna Média/mês
    ...(incomeAvg > 0 ? { ofIncome: avg / incomeAvg } : {}),
    incomeMonths: withIncome.length,
    ...(peak && used.length >= 2 ? { peak } : {}),
    ...(trend !== undefined ? { trend } : {}),
  };
}

function totalsOf(views: (HouseView | undefined)[], partial: boolean[] = []): YearTotals {
  const vs = views.filter((v): v is HouseView => !!v);
  const full = views.filter((v, i): v is HouseView => !!v && !partial[i]);
  return {
    avgSpend: full.length ? sum(full.map((v) => v.spend)) / full.length : 0,
    avgSaved: full.length ? sum(full.map((v) => v.saved)) / full.length : 0,
    avgIncome: avgIncomeOf(views),
    income: sum(vs.map((v) => v.income.total)),
    spend: sum(vs.map((v) => v.spend)),
    spendWithIncome: sum(vs.filter((v) => v.income.total > 0).map((v) => v.spend)),
    savedWithIncome: sum(vs.filter((v) => v.income.total > 0).map((v) => v.saved)),
    saved: sum(vs.map((v) => v.saved)),
    fixed: sum(vs.map((v) => v.fixed)),
    months: vs.length,
    incomeMonths: vs.filter((v) => v.income.total > 0).length,
  };
}

function viewsOf(data: AppData, periods: string[], rules: Rule[]): (HouseView | undefined)[] {
  return periods.map((p) => (hasPeriod(data, p) ? houseView(data, p, rules) : undefined));
}

const pctTxt = (r: number) => `${Math.round(Math.abs(r) * 100)}%`;

export function yearView(data: AppData, year: string, rules: Rule[] = parseRules(data.rulesText).rules, monthName: (p: string) => string = (p) => p): YearView {
  const periods = yearPeriods(year);
  const views = viewsOf(data, periods, rules);
  const house = houseOf(data);

  const partial = partialOf(data, periods, views);
  const areas = house.areas.map((a) => buildRow(a.id, a.name, periods, views, (v) => v.areas.find((x) => x.area.id === a.id)?.value ?? 0, undefined, partial));
  const catNames = new Map<string, string>();
  for (const v of views) for (const t of v?.txs ?? []) catNames.set(t.tx.category, t.area);
  const categories = [...catNames]
    .map(([cat, area]) => buildRow(cat, cat, periods, views, (v) => sum(v.txs.filter((t) => t.tx.category === cat).map((t) => t.value)), area, partial))
    .filter((r) => r.total !== 0)
    .sort((a, b) => b.total - a.total);

  // ano anterior: média mensal por linha (só meses com dados desde que a linha existe)
  const prevYear = String(+year - 1);
  const prevPeriods = yearPeriods(prevYear);
  const prevViews = prevPeriods.some((p) => hasPeriod(data, p)) ? viewsOf(data, prevPeriods, rules) : undefined;
  if (prevViews) {
    for (const r of areas) {
      const pr = buildRow(r.id, r.name, prevPeriods, prevViews, (v) => v.areas.find((x) => x.area.id === r.id)?.value ?? 0);
      if (pr.since) r.prevAvg = pr.avg;
    }
    for (const r of categories) {
      const pr = buildRow(r.id, r.name, prevPeriods, prevViews, (v) => sum(v.txs.filter((t) => t.tx.category === r.id).map((t) => t.value)));
      if (pr.since) r.prevAvg = pr.avg;
    }
  }

  const coverage = periods.map((p) => ({
    period: p,
    faturas: data.statements.filter((s) => s.kind === 'fatura' && s.period === p).length,
    extratos: data.statements.filter((s) => s.kind === 'extrato' && s.period === p).length,
    manual: (data.manual ?? []).filter((m) => m.date.slice(0, 7) === p).length,
  }));

  // padrões em frases
  const insights: string[] = [];
  const first = periods.find((_, i) => views[i]);
  const withData = views.filter(Boolean).length;
  const missing = coverage.filter((c, i) => views[i] && (!c.faturas || !c.extratos)).map((c) => `${monthName(c.period)} (${!c.faturas && !c.extratos ? 'só lançamentos' : !c.faturas ? 'sem fatura' : 'sem extrato'})`);
  if (missing.length) insights.push(`Meses incompletos: ${missing.join(', ')}. Sem a fatura faltam as compras no cartão; sem o extrato faltam a renda que caiu na conta e o que foi pago por Pix, boleto ou débito. Importe o que falta para o mês ficar completo.`);
  // tendências e picos só com meses completos (fatura e extrato), quando há pelo menos 3 deles:
  // um mês sem extrato parece "gasto menor" e gera um padrão falso
  const complete = coverage.map((c, i) => !!views[i] && c.faturas > 0 && c.extratos > 0);
  const nComplete = complete.filter(Boolean).length;
  const insightRows = missing.length && nComplete >= 3 ? house.areas.map((a) => buildRow(a.id, a.name, periods, views.map((v, i) => (complete[i] ? v : undefined)), (v) => v.areas.find((x) => x.area.id === a.id)?.value ?? 0)) : missing.length ? [] : areas;
  if (missing.length && nComplete < 3 && withData >= 3) insights.push('Ainda não dá para ver tendências: são precisos pelo menos 3 meses com fatura e extrato.');
  for (const r of areas) {
    if (!r.since || !r.months) continue;
    // "começou" só se algum mês antes estava completo (fatura e extrato): senão pode ser só falta de documento
    const before = coverage.filter((c, i) => views[i] && c.period < r.since! && c.faturas && c.extratos);
    if (first && r.since > first && before.length) insights.push(`${r.name} começou em ${monthName(r.since)}: a média (${brl(r.avg)}/mês) conta só a partir daí.`);
  }
  for (const r0 of insightRows) {
    const r = { ...r0, prevAvg: areas.find((a) => a.id === r0.id)?.prevAvg };
    if (!r.since || !r.months) continue;
    if (!r.since || !r.months) continue;
    // "começou" só se algum mês antes estava completo (fatura e extrato): senão pode ser só falta de documento
    if (r.peak && r.months >= 3 && r.peak.value > r.avg * HIGH && r.peak.value - r.avg >= MIN_DIFF) insights.push(`${r.name}: ${monthName(r.peak.period)} foi o mês mais alto, ${pctTxt(r.peak.value / r.avg - 1)} acima da média.`);
    if (r.trend !== undefined && Math.abs(r.trend) >= 0.2 && r.avg >= MIN_DIFF) insights.push(`${r.name} ${r.trend > 0 ? 'subiu' : 'caiu'} ${pctTxt(r.trend)} nos últimos 3 meses em relação aos meses anteriores.`);
    if (r.prevAvg !== undefined && r.prevAvg > 0 && Math.abs(r.avg / r.prevAvg - 1) >= 0.2 && Math.abs(r.avg - r.prevAvg) >= MIN_DIFF) insights.push(`${r.name}: média de ${pctTxt(r.avg / r.prevAvg - 1)} ${r.avg > r.prevAvg ? 'a mais' : 'a menos'} por mês que em ${prevYear}.`);
    else if (prevViews && r.prevAvg === undefined && r.total > 0) insights.push(`${r.name} não tinha gasto em ${prevYear}.`);
  }
  // categoria que aparece todo mês com valor parecido = provável gasto fixo
  for (const c of categories) {
    if (c.months >= 4 && withData >= 4 && c.cells.every((x) => x.value === undefined || x.mark === 'antes' || (x.value >= c.avg * 0.9 && x.value <= c.avg * 1.1)) && c.avg >= MIN_DIFF) {
      insights.push(`${c.name} é quase igual todo mês (≈ ${brl(c.avg)}): parece gasto fixo.`);
    }
  }

  return {
    year,
    periods,
    coverage,
    income: views.map((v) => v?.income.total),
    incomePending: views.map((v) => v?.income.pending ?? 0),
    spend: views.map((v) => v?.spend),
    saved: views.map((v) => v?.saved),
    areas,
    categories,
    totals: totalsOf(views, partial),
    partial,
    ...(prevViews ? { prev: { year: prevYear, totals: totalsOf(prevViews) } } : {}),
    insights,
  };
}
