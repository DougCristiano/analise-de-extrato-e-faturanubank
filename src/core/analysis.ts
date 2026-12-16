import type { AppData, PayRole, Rule, Statement, Tx, TxNote } from './types.ts';
import { effectiveNotes } from './planning.ts';
import { INTERNAL_CAT, isBankTestCent, isInternalTransfer, isSharedSpend, personOf, SHARED_SPEND_CAT } from './people.ts';
import { categorize, DEFAULT_RULES, parseRules, PEOPLE, UNCLASSIFIED } from './categories.ts';
import { amountDue, splitPayments, type PaymentSplit } from './payments.ts';
import { detectSubscription } from './subscriptions.ts';
import { addMonths, norm, sum } from './text.ts';
import { brl, monthLabel, pct, plural } from './format.ts';

export interface TxView extends Tx {
  category: string;
  sub: boolean;
  subReason?: string;
  subName?: string;
  streaming?: boolean;
  payRole?: PayRole;
  payPrev?: number;
  payCur?: number;
  /** etiquetas, nota, categoria do lançamento e divisão */
  note?: TxNote;
  /** pessoa da família ('' = sem pessoa definida) */
  person?: string;
  /** transferência entre contas da família: nem gasto nem renda */
  internal?: boolean;
}

export interface Bar {
  label: string;
  value: number;
  count: number;
  hint?: string;
}

export interface InstRow {
  tx: TxView;
  n: number;
  total: number;
  value: number;
  totalApprox: number;
  remaining: number;
  remainingCount: number;
  endPeriod: string;
  endsNow: boolean;
}

export interface SubRow {
  key: string;
  desc: string;
  value: number;
  annual: number;
  count: number;
  reason: string;
  holders: string[];
  manual: boolean;
  txIds: string[];
}

export interface Check {
  label: string;
  expected: number;
  actual: number;
  ok: boolean;
}

export interface Analysis {
  st: Statement;
  txs: TxView[];
  spendTxs: TxView[];
  spend: number;
  instTotal: number;
  subsMonthly: number;
  futureInst: number;
  byCategory: Bar[];
  byHolder: Bar[];
  byCard: Bar[];
  topMerchants: Bar[];
  byDay: Bar[];
  installments: InstRow[];
  futureSchedule: Bar[];
  subscriptions: SubRow[];
  alerts: string[];
  highlights: string[];
  checks: Check[];
  checksOk: boolean;
  // fatura
  payments: PaymentSplit;
  previousSource: 'fatura' | 'historico' | 'desconhecido';
  previousFrom?: string;
  previousEstimated?: boolean;
  due?: number;
  printedDue?: number;
  dueMatches?: boolean;
  // extrato
  income: number;
  cardBills: number;
  invest: number;
  /** saldo das transferências entre contas da família (positivo = saiu) */
  internal: number;
}

export interface AnalysisContext {
  data: AppData;
  rules?: Rule[];
}

const SPEND_TYPES = new Set(['compra', 'encargo', 'estorno']);

function bars(items: { label: string; value: number }[], limit = Infinity): Bar[] {
  const map = new Map<string, Bar>();
  for (const it of items) {
    const b = map.get(it.label) ?? { label: it.label, value: 0, count: 0 };
    b.value += it.value;
    b.count++;
    map.set(it.label, b);
  }
  return [...map.values()].filter((b) => b.value !== 0).sort((a, b) => b.value - a.value).slice(0, limit);
}

export function previousStatement(st: Statement, all: Statement[]): Statement | undefined {
  const target = addMonths(st.period, -1);
  const cands = all.filter((o) => o.kind === st.kind && o.period === target && o.id !== st.id);
  return cands.find((o) => o.bank === st.bank) ?? cands[0];
}

/**
 * Total a pagar de uma fatura: impresso, ou calculado com o histórico.
 * Se nem o saldo anterior dela for conhecido, estima que os pagamentos dela quitaram
 * exatamente a fatura anterior (caso mais comum) — o total vira o próprio gasto.
 */
export function statementDue(st: Statement, all: Statement[], depth = 0): { value: number; estimated: boolean } | undefined {
  if (st.summary.totalDue !== undefined) return { value: st.summary.totalDue, estimated: false };
  if (st.kind !== 'fatura' || depth > 6) return undefined;
  const spend = sum(st.txs.filter((t) => SPEND_TYPES.has(t.type)).map((t) => t.amount));
  const prev = resolvePrevious(st, all, depth);
  if (prev.value === undefined) return { value: spend, estimated: true };
  const due = amountDue(spend, splitPayments(paymentsOf(st), prev.value));
  return due === undefined ? undefined : { value: due, estimated: !!prev.estimated };
}

function paymentsOf(st: Statement) {
  return st.txs.filter((t) => t.type === 'pagamento').map((t) => ({ id: t.id, date: t.date, amount: -t.amount }));
}

function resolvePrevious(
  st: Statement,
  all: Statement[],
  depth = 0,
): { value?: number; source: Analysis['previousSource']; from?: string; estimated?: boolean } {
  if (st.summary.previousBalance !== undefined) return { value: st.summary.previousBalance, source: 'fatura' };
  // sem o saldo no documento e sem nenhum pagamento nesta fatura (ex.: CSV só com as compras), não dá para saber
  // se a anterior foi paga: supor que não foi somaria todas as faturas anteriores
  if (!paymentsOf(st).length) return { source: 'desconhecido' };
  const prev = previousStatement(st, all);
  if (prev) {
    const v = statementDue(prev, all, depth + 1);
    if (v !== undefined) return { value: v.value, source: 'historico', from: prev.period, estimated: v.estimated };
  }
  return { source: 'desconhecido' };
}

/** Pagamento “A classificar” que bate com o texto da parcela de um carro cadastrado conta como Automóvel (em todas as telas). */
function carLoanCategory(data: AppData, t: Tx, category: string): string {
  if (category !== UNCLASSIFIED || !data.cars?.length) return category;
  const text = norm(`${t.desc} ${t.raw}`);
  const hit = data.cars.some((c) => (c.loan?.match ?? '').split('|').map((x) => norm(x).trim()).filter((x) => x.length >= 3).some((w) => text.includes(w)));
  return hit ? 'Automóvel' : category;
}

export function analyze(st: Statement, ctx: AnalysisContext): Analysis {
  const { data } = ctx;
  const rules = ctx.rules ?? parseRules(data.rulesText).rules;
  const all = data.statements;
  const catCtx = { rules, overrides: data.overrides };
  const notes = effectiveNotes(data).byId;
  const family = data.people ?? [];

  const txs: TxView[] = st.txs.map((t) => {
    const note = notes.get(t.id);
    const fixed = t.type === 'pagamento' || t.type === 'fatura' || t.type === 'investimento';
    const internal = !fixed && !note?.category && isInternalTransfer(family, st, t);
    const category = internal ? INTERNAL_CAT : (!fixed && note?.category) || (isSharedSpend(family, st, t) ? SHARED_SPEND_CAT : carLoanCategory(data, t, categorize(t, catCtx)));
    const info = detectSubscription(t, st, all, data.subs, category, !internal && !fixed && (!!note?.category || data.overrides?.[t.key] !== undefined));
    const v: TxView = { ...t, category, sub: info.sub };
    if (note) v.note = note;
    if (family.length) v.person = personOf(data, st, t, note);
    if (internal) v.internal = true;
    if (info.reason) v.subReason = info.reason;
    if (info.name) v.subName = info.name;
    if (info.streaming) v.streaming = true;
    return v;
  });

  const spendTxs = txs.filter((t) => SPEND_TYPES.has(t.type) && !t.internal && !(st.kind === 'extrato' && isBankTestCent(t)));
  const spend = sum(spendTxs.map((t) => t.amount));
  const instTxs = spendTxs.filter((t) => t.inst && t.type !== 'estorno');
  const instTotal = sum(instTxs.map((t) => t.amount));

  // Parcelas
  const installments: InstRow[] = instTxs
    .map((t) => {
      const { n, total } = t.inst!;
      const remainingCount = total - n;
      return {
        tx: t,
        n,
        total,
        value: t.amount,
        totalApprox: t.amount * total,
        remaining: t.amount * remainingCount,
        remainingCount,
        endPeriod: addMonths(st.period, remainingCount),
        endsNow: remainingCount === 0,
      };
    })
    .sort((a, b) => a.remainingCount - b.remainingCount || b.value - a.value);
  const futureInst = sum(installments.map((i) => i.remaining));
  const maxAhead = Math.max(0, ...installments.map((i) => i.remainingCount));
  const futureSchedule: Bar[] = [];
  for (let k = 1; k <= maxAhead; k++) {
    const rows = installments.filter((i) => i.remainingCount >= k);
    futureSchedule.push({ label: monthLabel(addMonths(st.period, k)), value: sum(rows.map((r) => r.value)), count: rows.length });
  }

  // Assinaturas
  const subTxs = spendTxs.filter((t) => t.sub);
  const subMap = new Map<string, SubRow>();
  for (const t of subTxs) {
    const r = subMap.get(t.key) ?? {
      key: t.key,
      desc: t.subName && !t.desc.toLowerCase().includes(t.subName.toLowerCase().split(' ')[0]) ? `${t.desc} (${t.subName})` : t.desc,
      value: 0,
      annual: 0,
      count: 0,
      reason: t.subReason ?? '',
      holders: [],
      manual: data.subs[t.key] === true,
      txIds: [],
    };
    r.value += t.amount;
    r.count++;
    r.txIds.push(t.id);
    if (t.holder && !r.holders.includes(t.holder)) r.holders.push(t.holder);
    subMap.set(t.key, r);
  }
  const subscriptions = [...subMap.values()].map((r) => ({ ...r, annual: r.value * 12 })).sort((a, b) => b.value - a.value);
  const subsMonthly = sum(subscriptions.map((s) => s.value));

  // Gráficos
  const byCategory = bars(spendTxs.map((t) => ({ label: t.category, value: t.amount })));
  const byHolder = bars(spendTxs.map((t) => ({ label: t.holder ?? (st.kind === 'extrato' ? 'Conta' : 'Titular'), value: t.amount })));
  const byCard = bars(spendTxs.map((t) => ({ label: t.card ? `•••• ${t.card}` : 'Sem cartão', value: t.amount })));
  const topMerchants = bars(
    spendTxs.filter((t) => t.type !== 'estorno').map((t) => ({ label: t.desc, value: t.amount })),
    10,
  );
  const dayTxs = spendTxs.filter((t) => t.type === 'compra' && (!t.inst || t.inst.n === 1));
  const byDay = bars(dayTxs.map((t) => ({ label: t.date, value: t.amount }))).sort((a, b) => (a.label < b.label ? -1 : 1));

  // Pagamentos
  const prev = st.kind === 'fatura' ? resolvePrevious(st, all) : { source: 'desconhecido' as const };
  const split = splitPayments(paymentsOf(st), prev.value);
  const roleById = new Map(split.allocations.map((a) => [a.id, a]));
  for (const t of txs) {
    const a = roleById.get(t.id);
    if (a) {
      t.payRole = a.role;
      t.payPrev = a.toPrevious;
      t.payCur = a.toCurrent;
    }
  }
  const due = st.kind === 'fatura' ? amountDue(spend, split) : undefined;
  const printedDue = st.summary.totalDue;
  const dueMatches = due !== undefined && printedDue !== undefined ? due === printedDue : undefined;

  // Extrato
  const income = -sum(txs.filter((t) => t.type === 'receita' && !t.internal).map((t) => t.amount));
  const internal = sum(txs.filter((t) => t.internal).map((t) => t.amount));
  const cardBills = sum(txs.filter((t) => t.type === 'fatura').map((t) => t.amount));
  const invest = sum(txs.filter((t) => t.type === 'investimento').map((t) => t.amount));

  // Conferências
  const checks: Check[] = st.checks.map((c) => ({ ...c, ok: c.expected === c.actual }));
  if (due !== undefined && printedDue !== undefined) {
    checks.push({ label: 'Total a pagar calculado = impresso', expected: printedDue, actual: due, ok: due === printedDue });
  }
  const checksOk = checks.every((c) => c.ok);

  // Alertas
  const alerts: string[] = [];
  for (const c of checks) {
    if (!c.ok) alerts.push(`Conferência não bateu — ${c.label}: impresso ${brl(c.expected)}, calculado ${brl(c.actual)}.`);
  }
  if (st.kind === 'fatura' && prev.value === undefined && split.allocations.length) {
    alerts.push(
      `Não sei o saldo da fatura anterior (${monthLabel(addMonths(st.period, -1))}). Importe a fatura anterior para separar o pagamento dela dos adiantamentos.`,
    );
  }
  if (st.kind === 'fatura' && 'estimated' in prev && prev.estimated) {
    alerts.push(
      `O saldo da fatura de ${monthLabel(prev.from!)} foi estimado (supondo que ela quitou a anterior). Importe a fatura de ${monthLabel(addMonths(prev.from!, -1))} ou o PDF de ${monthLabel(prev.from!)} para o valor exato.`,
    );
  }
  for (const s of subscriptions) {
    if (s.count > 1) {
      const where = s.holders.length > 1 ? ` em portadores diferentes (${s.holders.join(' e ')})` : ' nesta ' + (st.kind === 'fatura' ? 'fatura' : 'período');
      alerts.push(`Assinatura “${s.desc}” cobrada ${s.count}×${where}: ${brl(s.value)} no total.`);
    }
  }
  for (const t of subTxs) {
    if (t.streaming && t.amount > 15000) {
      alerts.push(`“${t.desc}” custou ${brl(t.amount)} — acima de R$ 150 para streaming. Pode ser plano anual ou cobrança indevida.`);
    }
  }
  const charges = sum(spendTxs.filter((t) => t.type === 'encargo').map((t) => t.amount));
  if (charges > 0) alerts.push(`Há ${brl(charges)} em juros, IOF, multas ou tarifas.`);

  // Destaques
  const highlights: string[] = [];
  const topCat = byCategory.find((b) => b.label !== UNCLASSIFIED);
  if (topCat && spend > 0) {
    highlights.push(`A maior categoria foi ${topCat.label}: ${brl(topCat.value)} (${pct(topCat.value, spend)} do gasto).`);
  }
  const biggest = spendTxs.filter((t) => t.type === 'compra').sort((a, b) => b.amount - a.amount)[0];
  if (biggest) highlights.push(`Maior lançamento: ${biggest.desc} — ${brl(biggest.amount)}${biggest.inst ? ` (parcela ${biggest.inst.n}/${biggest.inst.total})` : ''}.`);
  const prevSt = previousStatement(st, all);
  if (prevSt) {
    const prevSpend = sum(prevSt.txs.filter((t) => SPEND_TYPES.has(t.type)).map((t) => t.amount));
    if (prevSpend > 0) {
      const diff = spend - prevSpend;
      highlights.push(
        `${diff >= 0 ? 'Gasto subiu' : 'Gasto caiu'} ${pct(Math.abs(diff), prevSpend)} em relação a ${monthLabel(prevSt.period)} (${brl(prevSpend)}).`,
      );
    }
  }
  if (instTotal > 0) {
    const ending = installments.filter((i) => i.endsNow);
    highlights.push(
      `Parcelas somam ${brl(instTotal)} (${pct(instTotal, spend)} do gasto)` +
        (ending.length ? `; ${plural(ending.length, 'termina', 'terminam')} nesta fatura, liberando ${brl(sum(ending.map((e) => e.value)))} por mês.` : '.'),
    );
  }
  if (subsMonthly > 0) highlights.push(`${plural(subscriptions.length, 'assinatura')} ${subscriptions.length === 1 ? 'soma' : 'somam'} ${brl(subsMonthly)}/mês (${brl(subsMonthly * 12)}/ano).`);
  const people = byCategory.find((b) => b.label === PEOPLE);
  if (people) highlights.push(`${brl(people.value)} foram para pessoas (Pix/maquininha) em ${plural(people.count, 'lançamento')}.`);
  const unclassified = spendTxs.filter((t) => t.category === UNCLASSIFIED);
  if (unclassified.length) highlights.push(`${plural(unclassified.length, 'lançamento')} ${unclassified.length === 1 ? 'está' : 'estão'} “A classificar” — escolha a categoria na aba Transações.`);
  if (st.kind === 'extrato') {
    highlights.unshift(`Entraram ${brl(income)} e saíram ${brl(spend)} em gastos${cardBills ? ` (+ ${brl(cardBills)} em faturas de cartão, fora da análise)` : ''}.`);
  }

  return {
    st,
    txs,
    spendTxs,
    spend,
    instTotal,
    subsMonthly,
    futureInst,
    byCategory,
    byHolder,
    byCard,
    topMerchants,
    byDay,
    installments,
    futureSchedule,
    subscriptions,
    alerts,
    highlights,
    checks,
    checksOk,
    payments: split,
    previousSource: prev.source,
    previousFrom: 'from' in prev ? prev.from : undefined,
    previousEstimated: 'estimated' in prev ? prev.estimated : undefined,
    due,
    printedDue,
    dueMatches,
    income,
    cardBills,
    invest,
    internal,
  };
}

export interface HistoryRow {
  st: Statement;
  spend: number;
  byCategory: Map<string, number>;
  /** quantos documentos somados nesta coluna (cartões de pessoas diferentes no mesmo mês) */
  docs: number;
}

/** Gasto por documento e categorias mês a mês. */
export function history(data: AppData, kind: Statement['kind']): { rows: HistoryRow[]; categories: string[] } {
  const rules = parseRules(data.rulesText).rules;
  const rows = data.statements
    .filter((s) => s.kind === kind)
    .sort((a, b) => (a.period < b.period ? -1 : a.period > b.period ? 1 : (a.startDate ?? '') < (b.startDate ?? '') ? -1 : 1))
    .map((st) => {
      const a = analyze(st, { data, rules });
      const byCategory = new Map(a.byCategory.map((b) => [b.label, b.value]));
      return { st, spend: a.spend, byCategory, docs: 1 };
    })
    // duas faturas do mesmo mês (cartões de pessoas diferentes) viram uma coluna só: o gasto da casa naquele mês
    .reduce<HistoryRow[]>((acc, r) => {
      const prev = acc[acc.length - 1];
      const same = prev && (kind === 'fatura' ? prev.st.period === r.st.period : prev.st.startDate === r.st.startDate && prev.st.endDate === r.st.endDate);
      if (!same) acc.push(r);
      else {
        prev.spend += r.spend;
        prev.docs++;
        for (const [k, v] of r.byCategory) prev.byCategory.set(k, (prev.byCategory.get(k) ?? 0) + v);
      }
      return acc;
    }, []);
  const totals = new Map<string, number>();
  for (const r of rows) for (const [k, v] of r.byCategory) totals.set(k, (totals.get(k) ?? 0) + v);
  const categories = [...totals.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
  return { rows, categories };
}

export function emptyData(): AppData {
  return { version: 1, statements: [], rulesText: DEFAULT_RULES, overrides: {}, subs: {}, budgets: {}, manual: [], notes: {}, goals: [], people: [], owners: {} };
}
