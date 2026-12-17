// Ritmo do mês: o gasto do dia a dia acumulado ao longo dos dias e a previsão (amanhã e fim do mês).
// "Dia a dia" = compras (cartão, débito, Pix e anotadas), sem as contas cadastradas, sem parcelas antigas
// e sem transferências entre pessoas da casa. As contas entram à parte, no dia em que vencem.
import type { AppData, Rule } from './types.ts';
import type { TxView } from './analysis.ts';
import { parseRules } from './categories.ts';
import { billMatches, houseOf } from './house.ts';
import { hasPeriod, monthView } from './month.ts';
import { addMonths } from './text.ts';

export interface Pace {
  period: string;
  /** dias do mês */
  days: number;
  /** acumulado do mês, dia 1..último dia com dado (índice 0 = dia 1) */
  cum: number[];
  /** último dia com dado neste mês (0 = nenhum) */
  dataDay: number;
  /** dia de hoje dentro do mês */
  todayDay: number;
  /** acumulado do mês anterior, dia a dia (completo), se houver */
  prev?: number[];
  prevTotal?: number;
  /** média por dia da semana (0 = domingo), pelos últimos dias com dado */
  weekday: number[];
  dailyAvg: number;
  /** quantos dias de histórico a média usa */
  basisDays: number;
  /** projeção do dia a dia até o fim do mês (o real + o estimado nos dias sem dado) */
  projected: number;
  /** acumulado estimado dia a dia, do dia dataDay até o fim */
  projCum: number[];
  tomorrow: { date: string; value: number };
}

const DAY = 86400000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const parse = (d: string) => Date.parse(`${d}T00:00:00Z`);
const weekdayOf = (d: string) => new Date(parse(d)).getUTCDay();

function daysIn(period: string): number {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** É gasto do dia a dia? */
export function isDaily(data: AppData, t: TxView): boolean {
  if (t.type !== 'compra' || t.amount <= 0 || t.internal) return false;
  if (t.inst && t.inst.n > 1) return false;
  return !(houseOf(data).bills ?? []).some((b) => billMatches(b, t));
}

/** Gasto do dia a dia por data, entre from e to (inclusive). */
export function dailySpend(data: AppData, from: string, to: string, rules: Rule[] = parseRules(data.rulesText).rules): Map<string, number> {
  const out = new Map<string, number>();
  const seen = new Set<string>();
  const first = addMonths(from.slice(0, 7), -1);
  const last = addMonths(to.slice(0, 7), 1);
  for (let p = first; p <= last; p = addMonths(p, 1)) {
    if (!hasPeriod(data, p)) continue;
    for (const t of monthView(data, p, rules).docs.flatMap((a) => a.txs)) {
      if (t.date < from || t.date > to || seen.has(t.id)) continue;
      seen.add(t.id);
      if (!isDaily(data, t)) continue;
      out.set(t.date, (out.get(t.date) ?? 0) + t.amount);
    }
  }
  return out;
}

/** Até que dia os documentos importados cobrem (as anotações sozinhas não dizem que o dia está completo). */
function lastDataDate(data: AppData): string | undefined {
  let last: string | undefined;
  for (const s of data.statements) {
    const end = s.endDate ?? s.txs.map((t) => t.date).sort().at(-1);
    if (end && (!last || end > last)) last = end;
  }
  if (!last) for (const m of data.manual ?? []) if (!last || m.date > last) last = m.date;
  return last;
}

export function pace(data: AppData, today: string, rules: Rule[] = parseRules(data.rulesText).rules): Pace | undefined {
  const lastData = lastDataDate(data);
  if (!lastData) return undefined;
  const period = today.slice(0, 7);
  const days = daysIn(period);
  const todayDay = Number(today.slice(8, 10));
  const covered = lastData < today ? lastData : today;
  // histórico: até 8 semanas antes do último dia com dado
  const firstData = [...data.statements.map((s) => s.startDate ?? s.txs.map((t) => t.date).sort()[0]), ...(data.manual ?? []).map((m) => m.date)].filter((x): x is string => !!x).sort()[0] ?? covered;
  const histFrom = iso(Math.max(parse(firstData), parse(covered) - 55 * DAY));
  const hist = dailySpend(data, histFrom, covered, rules);
  const basisDays = Math.round((parse(covered) - parse(histFrom)) / DAY) + 1;
  const wSum = [0, 0, 0, 0, 0, 0, 0];
  const wCnt = [0, 0, 0, 0, 0, 0, 0];
  for (let t = parse(histFrom); t <= parse(covered); t += DAY) {
    const d = iso(t);
    const w = weekdayOf(d);
    wSum[w] += hist.get(d) ?? 0;
    wCnt[w]++;
  }
  const total = wSum.reduce((a, b) => a + b, 0);
  const dailyAvg = basisDays > 0 ? Math.round(total / basisDays) : 0;
  // com menos de 4 semanas, a média por dia da semana engana: usa a média geral
  const weekday = wSum.map((s, i) => (basisDays >= 28 && wCnt[i] ? Math.round(s / wCnt[i]) : dailyAvg));
  // este mês
  const start = `${period}-01`;
  const dataDay = covered >= start ? Number(covered.slice(8, 10)) : 0;
  // o mês inteiro até hoje: depois do que os documentos cobrem, só o que foi anotado
  const month = dailySpend(data, start, today, rules);
  const cum: number[] = [];
  let acc = 0;
  for (let d = 1; d <= dataDay; d++) {
    acc += month.get(`${period}-${String(d).padStart(2, '0')}`) ?? 0;
    cum.push(acc);
  }
  const projCum: number[] = [acc];
  let proj = acc;
  for (let d = dataDay + 1; d <= days; d++) {
    const date = `${period}-${String(d).padStart(2, '0')}`;
    // dia sem documento: a média do dia da semana, ou o anotado, se passou da média
    proj += Math.max(weekday[weekdayOf(date)], month.get(date) ?? 0);
    projCum.push(proj);
  }
  // mês anterior, se os documentos cobrem
  const pp = addMonths(period, -1);
  let prev: number[] | undefined;
  if (firstData <= `${pp}-05` && lastData >= `${pp}-${String(daysIn(pp) - 3).padStart(2, '0')}`) {
    const pm = dailySpend(data, `${pp}-01`, `${pp}-${String(daysIn(pp)).padStart(2, '0')}`, rules);
    prev = [];
    let a = 0;
    for (let d = 1; d <= daysIn(pp); d++) {
      a += pm.get(`${pp}-${String(d).padStart(2, '0')}`) ?? 0;
      prev.push(a);
    }
  }
  const tDate = iso(parse(today) + DAY);
  return {
    period,
    days,
    cum,
    dataDay,
    todayDay,
    ...(prev ? { prev, prevTotal: prev.at(-1) } : {}),
    weekday,
    dailyAvg,
    basisDays,
    projected: proj,
    projCum,
    tomorrow: { date: tDate, value: weekday[weekdayOf(tDate)] },
  };
}
