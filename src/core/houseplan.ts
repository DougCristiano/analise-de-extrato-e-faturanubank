// Gestão da casa, parte 2: contas da casa (paga / a pagar), divisão do salário, reserva (guardado)
// e comparação com meses anteriores.
//
// Dois "meses" convivem aqui:
// - mês do GASTO (competência): a fatura que vence em dezembro tem compras de novembro → gasto de novembro;
// - mês do PAGAMENTO (caixa): o salário de dezembro paga as contas que vencem em dezembro, inclusive essa fatura.
// Contas da casa e divisão do salário usam o mês do pagamento.
import type { Allowance, AppData, Bill, Car, Household, Reserve, Rule, Statement } from './types.ts';
import type { TxView } from './analysis.ts';
import { statementDue } from './analysis.ts';
import { parseRules } from './categories.ts';
import { avgSinceFirst, basePeriods, hasPeriod, monthPeriods, monthView } from './month.ts';
import { personName } from './people.ts';
import { addMonths, norm, pad2, sum } from './text.ts';
import { loanRange } from './car.ts';
import { expectedDate } from './businessday.ts';
import { isHouseDoc, personalView } from './personal.ts';
import { effectiveAllowances, splitView } from './split.ts';
import { billMatches, ensureHouse, houseOf, houseView, type HouseIncome, type HouseView } from './house.ts';

// ---------------------------------------------------------------------------
// Contas da casa
// ---------------------------------------------------------------------------

/** 'sem extrato': venceu, mas não há extrato do mês para saber se foi paga (não acusa atraso sem prova) */
export type BillState = 'paga' | 'a pagar' | 'atrasada' | 'sem extrato';

/** Quanto esperar de uma conta no mês: o valor fixo, ou (conta variável) a média do que foi pago nos últimos meses. */
export interface BillExpected {
  value: number;
  /** pagamentos usados na média (mais recente primeiro); vazio = sem histórico, vale o valor digitado */
  history: { period: string; value: number }[];
}

export function billExpected(data: AppData, bill: Bill, period: string, rules: Rule[] = parseRules(data.rulesText).rules): BillExpected {
  if (!bill.variable) return { value: bill.amount, history: [] };
  const history: { period: string; value: number }[] = [];
  // até 3 pagamentos achados nos 6 meses anteriores
  for (let k = 1; k <= 6 && history.length < 3; k++) {
    const p = addMonths(period, -k);
    if (!hasPeriod(data, p)) continue;
    const v = sum(txsDatedIn(data, p, rules).filter((t) => billMatches(bill, t)).map((t) => t.amount));
    if (v > 0) history.push({ period: p, value: v });
  }
  if (!history.length) return { value: bill.amount, history };
  return { value: Math.round(sum(history.map((h) => h.value)) / history.length), history };
}

export interface BillRow {
  bill: Bill;
  /** previsto do mês (conta variável: média dos últimos pagamentos) */
  expected: BillExpected;
  state: BillState;
  /** quanto foi pago no mês (achado nos documentos) */
  paid: number;
  txs: TxView[];
  /** marcado à mão */
  manual: boolean;
  dueDate?: string;
  /** valor que conta no plano: o pago, se pagou; senão o previsto */
  value: number;
}

export interface CardBillRow {
  st: Statement;
  due: number;
  estimated: boolean;
  paid: number;
  state: BillState;
  dueDate: string;
  /** marcada à mão (paga ou não paga) */
  manual: boolean;
}

export interface BillsView {
  period: string;
  rows: BillRow[];
  cards: CardBillRow[];
  total: number;
  paid: number;
  open: number;
  /** há faturas de meses anteriores, mas a que vence neste mês ainda não foi importada */
  missingCard: boolean;
}

function lastDay(period: string): number {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function dueDateOf(period: string, day: number | undefined): string | undefined {
  if (!day) return undefined;
  return `${period}-${pad2(Math.min(day, lastDay(period)))}`;
}

/** Todos os lançamentos com data no mês, de qualquer documento (a fatura de um mês tem compras do outro). */
export function txsDatedIn(data: AppData, period: string, rules: Rule[]): TxView[] {
  const seen = new Set<string>();
  const out: TxView[] = [];
  for (const p of [addMonths(period, -1), period, addMonths(period, 1)]) {
    if (!hasPeriod(data, p)) continue;
    for (const t of monthView(data, p, rules).docs.flatMap((a) => a.txs)) {
      if (t.date.slice(0, 7) !== period || seen.has(t.id)) continue;
      seen.add(t.id);
      out.push(t);
    }
  }
  return out;
}

export { billMatches };

/** A conta vale neste mês? Respeita o “de/até” da conta; a parcela do carro só vale da 1ª à última. */
const loanWords = (s?: string) => (s ?? '').split('|').map((x) => norm(x).trim()).filter((x) => x.length >= 3);

/** Conta que é a parcela de um carro: ligada pelo botão ou pelo texto/valor (conta cadastrada à mão antes do carro). */
export function billCar(data: AppData, b: Bill): Car | undefined {
  const cars = (data.cars ?? []).filter((c) => c.loan?.amount);
  if (b.car) return data.cars?.find((c) => c.id === b.car);
  const bw = [...loanWords(b.match), norm(b.name)];
  return cars.find((c) => {
    const lw = loanWords(c.loan!.match);
    return lw.some((w) => bw.some((x) => x.includes(w) || w.includes(x))) || (!lw.length && b.amount === c.loan!.amount);
  });
}

export function billActive(data: AppData, b: Bill, period: string): boolean {
  if ((b.from && period < b.from) || (b.until && period > b.until)) return false;
  const car = billCar(data, b);
  if (!car) return true;
  if (!car?.loan) return true;
  const r = loanRange(car);
  return (!r.from || period >= r.from) && (!r.until || period <= r.until);
}

/** Nome de conta que costuma variar todo mês (luz, água, gás). */
export const VARIABLE_BILL = /^(luz|energia|enel|light|cemig|copel|celesc|agua|água|saneamento|sabesp|cedae|gas|gás|comgas|comgás)\b/i;

/** chave da marcação à mão de uma fatura do cartão em billPaid */
export const cardMarkKey = (stId: string) => `card:${stId}`;

export function billsView(data: AppData, period: string, today: string, rules: Rule[] = parseRules(data.rulesText).rules): BillsView {
  const house = houseOf(data);
  const txs = txsDatedIn(data, period, rules);
  const hasExtrato = data.statements.some((s) => s.kind === 'extrato' && s.period === period);
  const marks = house.billPaid?.[period] ?? {};
  const used = new Set<string>();
  const rows: BillRow[] = (house.bills ?? []).filter((b) => billActive(data, b, period)).map((bill) => {
    const found = txs.filter((t) => !used.has(t.id) && billMatches(bill, t));
    for (const t of found) used.add(t.id);
    const paid = sum(found.map((t) => t.amount));
    // parcela do carro sem dia: vence no dia da 1ª parcela
    const loanFirst = bill.day ? undefined : billCar(data, bill)?.loan?.first;
    // dia fixo em fim de semana ou feriado vence no próximo dia útil; ou a regra "N-ésimo / último dia útil"
    const dueDate = expectedDate(period, bill.day ?? (loanFirst ? Number(loanFirst.slice(8, 10)) : undefined), bill.dayRule, true);
    const mark = marks[bill.id];
    let state: BillState;
    if (mark === true || (mark !== false && found.length)) state = 'paga';
    // no mês do cadastro não acusa atraso: a conta pode ter sido paga antes de existir no app
    else state = dueDate && today > dueDate && bill.created !== period ? (hasExtrato ? 'atrasada' : 'sem extrato') : 'a pagar';
    const expected = billExpected(data, bill, period, rules);
    const value = state === 'paga' && paid > 0 ? paid : expected.value;
    return { bill, expected, state, paid, txs: found, manual: mark !== undefined, dueDate, value };
  });
  // faturas do cartão que vencem neste mês
  const cardPay = txs.filter((t) => t.type === 'fatura').reduce((s, t) => s + t.amount, 0);
  const cardPayInFatura = -txs.filter((t) => t.type === 'pagamento').reduce((s, t) => s + t.amount, 0);
  let pool = Math.max(cardPay, cardPayInFatura);
  const cards: CardBillRow[] = data.statements
    // fatura de quem não é dono do dinheiro da casa: paga com o dinheiro da própria pessoa, não é conta da casa
    .filter((s) => s.kind === 'fatura' && s.dueDate?.slice(0, 7) === period && isHouseDoc(data, s))
    .sort((a, b) => (a.dueDate! < b.dueDate! ? -1 : 1))
    .map((st) => {
      const d = statementDue(st, data.statements);
      const due = Math.max(0, d?.value ?? 0);
      // marcada à mão: "paga" vale o valor todo (o extrato pode não ter chegado); "não paga" ignora o extrato
      const mark = marks[cardMarkKey(st.id)];
      const found = Math.min(pool, due);
      if (mark === undefined) pool -= found;
      const paid = mark === true ? due : mark === false ? 0 : found;
      const state: BillState = mark === true || (mark !== false && (due === 0 || paid >= due - 100)) ? 'paga' : today > st.dueDate! ? (hasExtrato || cardPayInFatura > 0 ? 'atrasada' : 'sem extrato') : 'a pagar';
      return { st, due, estimated: !!d?.estimated, paid, state, dueDate: st.dueDate!, manual: mark !== undefined };
    });
  // conta que vem no cartão já está dentro da fatura: não soma de novo
  const own = rows.filter((r) => !r.bill.onCard);
  const total = sum(own.map((r) => r.value)) + sum(cards.map((c) => c.due));
  const paid = sum(own.filter((r) => r.state === 'paga').map((r) => r.value)) + sum(cards.map((c) => Math.min(c.paid, c.due)));
  const faturas = data.statements.filter((s) => s.kind === 'fatura' && s.dueDate);
  const missingCard = !cards.length && faturas.some((s) => s.dueDate!.slice(0, 7) < period) && period <= addMonths(today.slice(0, 7), 1);
  return { period, rows, cards, total, paid, open: total - paid, missingCard };
}

export interface BillSuggestion {
  key: string;
  name: string;
  amount: number;
  day: number;
  /** veio de fatura de cartão: a conta nasce como “vem no cartão” */
  card?: boolean;
  category?: string;
}

/** Nome curto para a conta: no extrato, o que vem depois de "Pagamento de boleto efetuado - " / "Pix - ". */
export function billName(t: TxView): string {
  if (t.subName) return t.subName;
  const parts = t.desc.split(' - ');
  const name = parts.length > 1 ? parts[1] : t.desc;
  return name.trim().slice(0, 60) || t.desc.slice(0, 60);
}

/** Gastos fixos do mês que ainda não são conta da casa (para virar conta com um clique). */
export function suggestBills(data: AppData, v: HouseView): BillSuggestion[] {
  const bills = houseOf(data).bills ?? [];
  const names = new Set(bills.map((b) => norm(b.name)));
  const no = new Set(houseOf(data).notBills ?? []);
  const cardKeys = new Set(v.month.docs.filter((a) => a.st.kind === 'fatura').flatMap((a) => a.spendTxs.map((t) => t.key)));
  const map = new Map<string, BillSuggestion>();
  for (const h of v.txs) {
    // já é conta (pelo trecho/loja ou pelo nome): não sugere de novo
    if (!h.fixed || no.has(h.tx.key) || bills.some((b) => billMatches(b, h.tx)) || names.has(norm(billName(h.tx)))) continue;
    const s = map.get(h.tx.key) ?? { key: h.tx.key, name: billName(h.tx), amount: 0, day: +h.tx.date.slice(8, 10), category: h.tx.category, ...(cardKeys.has(h.tx.key) ? { card: true } : {}) };
    s.amount += h.value;
    map.set(h.tx.key, s);
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount);
}

// ---------------------------------------------------------------------------
// Divisão do salário
// ---------------------------------------------------------------------------

export interface AllowanceRow {
  allowance: Allowance;
  personName: string;
  /** gasto pessoal da pessoa no mês (mês da compra), em qualquer cartão ou conta */
  spent: number;
  left: number;
  /** parte do gasto pessoal paga pelo dinheiro da casa (cartão/conta da casa) */
  byHouse: number;
  /** quanto do combinado já está nas contas, pela fatura do cartão da casa */
  inBills: number;
  /** a depositar: combinado − pago pela casa */
  deposit: number;
}

export interface PlanView {
  period: string;
  income: HouseIncome;
  bills: BillsView;
  /** meta de guardar em R$ (saveTarget % da renda) */
  saveGoal: number;
  /** guardado de fato no mês */
  saved: number;
  allowances: AllowanceRow[];
  allowanceTotal: number;
  /** soma do que depositar (combinado − o que a casa já paga no cartão) */
  depositTotal: number;
  /** o que sai do Livre pelo dinheiro pessoal: combinado − o que já está na fatura do cartão da casa */
  personalOut: number;
  /** renda − contas − guardar − depósitos de cada pessoa (o pessoal pago pela casa já está nas contas) */
  free: number;
  /** contas pessoais (academia, plano…) incluídas nas contas: saem do dinheiro pessoal de quem paga */
  personalBills: number;
  /** teto do cartão × faturas do cartão da casa que vencem no mês */
  card?: { ceiling: number; due: number; over: number };
}

export function planView(data: AppData, period: string, today: string, rules: Rule[] = parseRules(data.rulesText).rules): PlanView {
  const house = houseOf(data);
  const v = houseView(data, period, rules);
  const bills = billsView(data, period, today, rules);
  // extra marcado para investir vai inteiro para o guardar do mês
  const saveGoal = Math.round((v.income.total * (house.saveTarget ?? 0)) / 100) + sum((house.extras ?? []).filter((e) => e.period === period && e.use === 'investir').map((e) => e.amount));
  const pv = personalView(data, period, rules);
  const allowances = effectiveAllowances(data, period).map((a) => {
    const r = pv.rows.find((x) => x.person === a.person);
    const spent = r?.spent ?? 0;
    const byHouse = r?.byHouse ?? 0;
    const inBills = Math.min(a.amount, r?.byHouseCard ?? 0);
    return { allowance: a, personName: personName(data, a.person), spent, left: a.amount - spent, byHouse, inBills, deposit: (house.personalOnCard ?? []).includes(a.person) ? 0 : Math.max(0, a.amount - byHouse) };
  });
  const allowanceTotal = sum(allowances.map((a) => a.allowance.amount));
  const depositTotal = sum(allowances.map((a) => a.deposit));
  // o pessoal no cartão da casa já está na fatura (nas contas); o resto do combinado (depósito + débito/Pix na conta da casa) sai aqui
  const personalOut = sum(allowances.map((a) => a.allowance.amount - a.inBills));
  const personalBills = sum(bills.rows.filter((r) => r.bill.payer && !r.bill.onCard).map((r) => r.value));
  const sv = splitView(data, period, rules);
  const due = sum(bills.cards.map((c) => c.due));
  return {
    period, income: v.income, bills, saveGoal, saved: v.saved, allowances, allowanceTotal, depositTotal, personalOut, personalBills,
    free: v.income.total - bills.total - saveGoal - personalOut,
    ...(sv.ceiling ? { card: { ceiling: sv.ceiling, due, over: Math.max(0, due - sv.ceiling) } } : {}),
  };
}

// ---------------------------------------------------------------------------
// Reserva (guardado acumulado)
// ---------------------------------------------------------------------------

export interface ReserveMonth {
  period: string;
  income: number;
  saved: number;
  /** saldo da reserva no fim do mês */
  balance: number;
  /** guardado / renda */
  rate?: number;
}

export interface ReserveView {
  reserve: Reserve;
  months: ReserveMonth[];
  balance: number;
  goal?: number;
  /** mês em que o saldo chegou na meta (o primeiro) */
  reachedAt?: string;
  left?: number;
}

export function emptyReserve(): Reserve {
  return { initial: 0, fromStatements: true, entries: [] };
}

export function reserveView(data: AppData, rules: Rule[] = parseRules(data.rulesText).rules): ReserveView {
  const reserve = houseOf(data).reserve ?? emptyReserve();
  const periods = [...new Set([...monthPeriods(data), ...reserve.entries.map((e) => e.date.slice(0, 7))])].sort();
  let balance = reserve.initial;
  let reachedAt: string | undefined = reserve.goal && balance >= reserve.goal ? periods[0] : undefined;
  const months = periods.map((p) => {
    const v = houseView(data, p, rules);
    balance += v.saved;
    if (reserve.goal && !reachedAt && balance >= reserve.goal) reachedAt = p;
    return { period: p, income: v.income.total, saved: v.saved, balance, ...(v.income.total > 0 ? { rate: v.saved / v.income.total } : {}) };
  });
  if (reserve.goal && balance < reserve.goal) reachedAt = undefined;
  return { reserve, months, balance, goal: reserve.goal, reachedAt, ...(reserve.goal ? { left: Math.max(0, reserve.goal - balance) } : {}) };
}

// ---------------------------------------------------------------------------
// Comparação com meses anteriores
// ---------------------------------------------------------------------------

export interface AreaCompare {
  prev?: number;
  prevOfIncome?: number;
  avg?: number;
  avgOfIncome?: number;
}

export interface HouseCompare {
  prevPeriod?: string;
  /** meses usados na média */
  periods: string[];
  byArea: Map<string, AreaCompare>;
  spend: { prev?: number; avg?: number };
  income: { prev?: number; avg?: number };
  saved: { prev?: number; avg?: number };
}

/** Compara com o mês anterior e a média dos até `n` meses anteriores que têm dados. */
export function houseCompare(data: AppData, period: string, n = 3, rules: Rule[] = parseRules(data.rulesText).rules): HouseCompare {
  const have = basePeriods(data);
  const periods: string[] = [];
  for (let k = 1; k <= 24 && periods.length < n; k++) {
    const p = addMonths(period, -k);
    if (have.has(p)) periods.push(p);
  }
  const views = periods.map((p) => houseView(data, p, rules));
  const prevPeriod = addMonths(period, -1);
  const prev = views.find((v) => v.period === prevPeriod);
  const avg = (xs: number[]) => (xs.length ? Math.round(sum(xs) / xs.length) : undefined);
  const byArea = new Map<string, AreaCompare>();
  for (const a of houseOf(data).areas) {
    const vals = views.map((v) => v.areas.find((x) => x.area.id === a.id)?.value ?? 0);
    const rates = views.filter((v) => v.income.total > 0).map((v) => (v.areas.find((x) => x.area.id === a.id)?.value ?? 0) / v.income.total);
    const p = prev?.areas.find((x) => x.area.id === a.id);
    byArea.set(a.id, {
      ...(prev ? { prev: p?.value ?? 0, prevOfIncome: p?.ofIncome } : {}),
      ...(views.length ? { avg: avgSinceFirst([...vals].reverse()) } : {}),
      ...(rates.length ? { avgOfIncome: sum(rates) / rates.length } : {}),
    });
  }
  return {
    ...(prev ? { prevPeriod } : {}),
    periods,
    byArea,
    spend: { prev: prev?.spend, avg: avg(views.map((v) => v.spend)) },
    income: { prev: prev?.income.total, avg: avg(views.map((v) => v.income.total)) },
    saved: { prev: prev?.saved, avg: avg(views.map((v) => v.saved)) },
  };
}

export interface HistoryCell {
  value: number;
  ofIncome?: number;
}

/** Últimos `n` meses com dados (do mais antigo ao mais novo): cada área em R$ e % da renda. */
export function houseHistory(data: AppData, upTo: string, n = 6, rules: Rule[] = parseRules(data.rulesText).rules): { periods: string[]; empty: boolean[]; rows: { id: string; name: string; cells: HistoryCell[] }[]; totals: { income: number; spend: number; saved: number }[] } {
  const known = monthPeriods(data).filter((p) => p <= upTo);
  const oldest = known[known.length - 1];
  const periods: string[] = [];
  for (let p = upTo; oldest && p >= oldest && periods.length < n; p = addMonths(p, -1)) periods.unshift(p);
  const empty = periods.map((p) => !hasPeriod(data, p));
  const views = periods.map((p) => houseView(data, p, rules));
  const rows = houseOf(data).areas.map((a) => ({
    id: a.id,
    name: a.name,
    cells: views.map((v) => {
      const r = v.areas.find((x) => x.area.id === a.id);
      return { value: r?.value ?? 0, ...(r?.ofIncome !== undefined ? { ofIncome: r.ofIncome } : {}) };
    }),
  }));
  return { periods, empty, rows, totals: views.map((v) => ({ income: v.income.total, spend: v.spend, saved: v.saved })) };
}

/** Parcelas de carro cadastradas que não estão nas Contas da casa (não saem do Livre na Divisão). */
export function loansWithoutBill(data: AppData, house: Household): { carId: string; name: string; amount: number; match?: string; day?: number }[] {
  return (data.cars ?? [])
    .filter((c) => c.loan?.amount)
    .filter((c) => !(house.bills ?? []).some((b) => billCar(data, b)?.id === c.id))
    .map((c) => ({ carId: c.id, name: `Parcela do carro${c.name ? ` (${c.name})` : ''}`, amount: c.loan!.amount, ...(c.loan!.match ? { match: c.loan!.match } : {}), ...(c.loan!.first ? { day: Number(c.loan!.first.slice(8, 10)) } : {}) }));
}

/** Põe a parcela do carro nas Contas da casa; devolve o nome da conta (ou null se já estava). */
export function addLoanBill(data: AppData, carId: string, created: string): string | null {
  const house = ensureHouse(data);
  const l = loansWithoutBill(data, house).find((x) => x.carId === carId);
  if (!l) return null;
  (house.bills ??= []).push({ id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: l.name.slice(0, 60), amount: l.amount, keys: [], created, car: l.carId, ...(l.day && l.day >= 1 && l.day <= 31 ? { day: l.day } : {}), ...(l.match ? { match: l.match.slice(0, 80) } : {}) });
  return l.name;
}

/** Metas sugeridas pelo gasto real: média da % da renda de cada área nos últimos meses com fatura e renda. */
export function targetsFromReal(data: AppData, rules: Rule[] = parseRules(data.rulesText).rules, max = 6): { targets: Record<string, number>; months: string[]; saved?: number } {
  const faturas = new Set(data.statements.filter((s) => s.kind === 'fatura').map((s) => s.period));
  const months: string[] = [];
  const shares = new Map<string, number[]>();
  const saved: number[] = [];
  for (const p of monthPeriods(data)) {
    if (months.length >= max) break;
    if (!faturas.has(p)) continue;
    const v = houseView(data, p, rules);
    if (v.income.total <= 0) continue;
    months.push(p);
    for (const a of v.areas) shares.set(a.area.id, [...(shares.get(a.area.id) ?? []), Math.max(0, a.value) / v.income.total]);
    saved.push(Math.max(0, v.saved) / v.income.total);
  }
  const targets: Record<string, number> = {};
  if (!months.length) return { targets, months };
  for (const [id, xs] of shares) {
    const avg = (sum(xs) / months.length) * 100;
    if (avg >= 0.5) targets[id] = Math.max(1, Math.round(avg));
  }
  const s = Math.round((sum(saved) / months.length) * 100);
  return { targets, months, ...(s > 0 ? { saved: s } : {}) };
}

export interface IncomeWhen {
  /** data esperada no mês (dia fixo, N-ésimo ou último dia útil) */
  date: string;
  /** já passou da data, o extrato do mês cobre essa data e a renda não apareceu nele nem foi digitada */
  late: boolean;
}

/** Quando cada renda cadastrada cai no mês e se está atrasada (só acusa com extrato que cobre a data). */
export function incomeWhen(data: AppData, period: string, inc: HouseIncome, today: string): Map<string, IncomeWhen> {
  const extratos = data.statements.filter((s) => s.kind === 'extrato' && s.period === period && s.source !== 'manual');
  const covered = extratos.reduce((m, s) => {
    const end = s.endDate ?? s.txs.reduce((x, t) => (t.date > x ? t.date : x), '');
    return end > m ? end : m;
  }, '');
  const out = new Map<string, IncomeWhen>();
  for (const r of inc.rows) {
    const date = expectedDate(period, r.source.day, r.source.dayRule);
    if (!date) continue;
    out.set(r.source.id, { date, late: r.status === 'previsto' && today > date && covered >= date });
  }
  return out;
}
