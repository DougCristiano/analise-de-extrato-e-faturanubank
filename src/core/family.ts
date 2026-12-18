// Saldo família (conta da casa): quem colocou quanto, para onde saiu, o dia do salário e quanto ainda dá
// para passar no cartão.
//
// Fluxo da casa: o salário de todos entra no saldo família; dele saem o investimento de cada um, o depósito do
// pessoal de quem paga no débito com o próprio dinheiro e as contas (inclusive a fatura do mês anterior). O que
// fica é a reserva da fatura deste mês: o que se passa no cartão não pode passar disso, senão o mesmo dinheiro é
// gasto duas vezes (no cartão e no saldo).
import type { AppData, Rule, Statement } from './types.ts';
import type { TxView } from './analysis.ts';
import { INCOME_CAT, parseRules, PAYMENT_CAT } from './categories.ts';
import { billMatches, houseOf } from './house.ts';
import { billActive } from './houseplan.ts';
import { billsView, planView } from './houseplan.ts';
import { monthView } from './month.ts';
import { pendingCardEntries } from './planning.ts';
import { isOpenFatura } from './openbill.ts';
import { internalCounterpart, isBankTestCent, isSharedBalanceMove, personName, sharedMovePerson, SHARED_SPEND_CAT } from './people.ts';
import { isHouseDoc, personalView } from './personal.ts';
import { bufferView, splitView } from './split.ts';
import { addMonths, norm, sum } from './text.ts';
import { brl, monthLabel } from './format.ts';

export interface FlowPerson {
  person: string;
  name: string;
  value: number;
  /** parte desta pessoa no total que as pessoas colocaram (0–1) */
  share: number;
  /** parte pela renda cadastrada (a mesma % da Divisão) */
  byIncome?: number;
}

export interface FlowOut {
  person: string;
  name: string;
  /** Pix/transferências para a pessoa (depósito do pessoal) */
  sent: number;
  /** das transferências, as marcadas como investimento (caixinha da pessoa) */
  invest: number;
  /** gastos que ela fez pelo app dela com o saldo família */
  app: number;
  txs: TxView[];
}

export interface FamilyFlow {
  period: string;
  docs: Statement[];
  /** o banco puxa da conta de cada um na hora de pagar ("Movimento automático … compartilhada") */
  shared: boolean;
  inPeople: FlowPerson[];
  /** Pix e créditos de fora da casa */
  inOutside: number;
  inTotal: number;
  outCard: number;
  outSpend: number;
  outInvest: number;
  toPeople: FlowOut[];
  outTotal: number;
  /** Pix que parecem ser para alguém da casa cadastrado só com o primeiro nome */
  maybe: { person: string; name: string; value: number; incoming: boolean }[];
}

const counterpart = (data: AppData, t: TxView) => sharedMovePerson(data.people ?? [], t.raw) ?? internalCounterpart(data.people ?? [], t.raw);

/** Extratos da conta da casa no mês (mês do extrato). */
function houseExtratos(data: AppData, period: string, rules: Rule[]) {
  return monthView(data, period, rules).docs.filter((a) => a.st.kind === 'extrato' && a.st.source !== 'manual' && isHouseDoc(data, a.st));
}

export function familyFlow(data: AppData, period: string, rules: Rule[] = parseRules(data.rulesText).rules): FamilyFlow {
  const house = houseOf(data);
  const kinds = house.transferKind ?? {};
  const docs = houseExtratos(data, period, rules);
  const inBy = new Map<string, number>();
  const out = new Map<string, FlowOut>();
  const outOf = (id: string) => {
    let o = out.get(id);
    if (!o) out.set(id, (o = { person: id, name: personName(data, id), sent: 0, invest: 0, app: 0, txs: [] }));
    return o;
  };
  let inOutside = 0, outCard = 0, outSpend = 0, outInvest = 0, shared = false;
  for (const a of docs) {
    for (const t of a.txs) {
      if (isSharedBalanceMove(t)) shared = true;
      if (isBankTestCent(t)) continue;
      const who = t.internal || t.category === SHARED_SPEND_CAT ? counterpart(data, t) : undefined;
      if (t.amount < 0) {
        // entrada (no extrato, entrada tem valor negativo)
        if (t.internal && who) inBy.set(who.id, (inBy.get(who.id) ?? 0) - t.amount);
        else if (t.type !== 'investimento') inOutside -= t.amount;
        continue;
      }
      if (t.type === 'fatura' || t.category === PAYMENT_CAT) outCard += t.amount;
      else if (t.type === 'investimento') outInvest += t.amount;
      else if (t.category === SHARED_SPEND_CAT && who) {
        const o = outOf(who.id);
        o.app += t.amount;
        o.txs.push(t);
      } else if (t.internal && who) {
        const o = outOf(who.id);
        o.sent += t.amount;
        if (kinds[t.id] === 'investimento') o.invest += t.amount;
        o.txs.push(t);
      } else if (t.category !== INCOME_CAT) outSpend += t.amount;
    }
  }
  const sv = splitView(data, period, rules);
  const peopleIn = sum([...inBy.values()]);
  const inPeople = [...inBy.entries()]
    .map(([person, value]) => {
      const sp = sv.people.find((p) => p.person === person);
      return { person, name: personName(data, person), value, share: peopleIn ? value / peopleIn : 0, ...(sp ? { byIncome: sp.share } : {}) };
    })
    .sort((a, b) => b.value - a.value);
  // quem tem renda e não colocou nada também aparece (com R$ 0,00), para a parte dela não sumir
  if (inPeople.length) for (const sp of sv.people) if (sp.income > 0 && !inBy.has(sp.person)) inPeople.push({ person: sp.person, name: sp.name, value: 0, share: 0, byIncome: sp.share });
  // Pix para alguém que tem o primeiro nome de uma pessoa da casa cadastrada só com o primeiro nome:
  // provavelmente é da casa, mas sem o sobrenome o app não arrisca (pode ser outra pessoa)
  const single = (data.people ?? []).filter((p) => p.name.trim().split(/\s+/).length === 1 && !p.aliases.length);
  const maybe: { person: string; name: string; value: number; incoming: boolean }[] = [];
  for (const a of docs)
    for (const t of a.txs) {
      if (t.internal || !/\b(pix|transferencia)\b/.test(norm(t.raw))) continue;
      const field = norm(t.raw.split(/\s+-\s+/)[1] ?? '');
      const p = single.find((x) => field.split(' ')[0] === norm(x.name));
      if (p) maybe.push({ person: p.id, name: (t.raw.split(/\s+-\s+/)[1] ?? '').trim(), value: Math.abs(t.amount), incoming: t.amount < 0 });
    }
  const toPeople = [...out.values()].sort((a, b) => b.sent + b.app - (a.sent + a.app));
  const outTotal = outCard + outSpend + outInvest + sum(toPeople.map((o) => o.sent + o.app));
  return { period, docs: docs.map((a) => a.st), shared, maybe, inPeople, inOutside, inTotal: peopleIn + inOutside, outCard, outSpend, outInvest, toPeople, outTotal };
}

/** Transferências para pessoas da casa marcadas como investimento (caixinha de cada um) contam como guardado. */
export function investTransfers(data: AppData, period: string, rules: Rule[] = parseRules(data.rulesText).rules): number {
  return sum(familyFlow(data, period, rules).toPeople.map((o) => o.invest));
}

// ---------------------------------------------------------------------------
// Dia do salário
// ---------------------------------------------------------------------------

export type StepKey = 'investir' | `deposito:${string}` | 'contas' | 'reserva';

export interface SalaryStep {
  key: StepKey;
  label: string;
  /** quanto deveria sair (ou ficar, na reserva) */
  expected: number;
  /** quanto já saiu, pelo que está nos extratos */
  done: number;
  /** feito: pelos extratos ou marcado à mão */
  ok: boolean;
  manual: boolean;
  hint: string;
}

export interface SalaryDay {
  period: string;
  investWhen: 'inicio' | 'fim';
  steps: SalaryStep[];
}

/**
 * Ordem do dia do salário. Investir primeiro (padrão) ou por último ("no fim do mês"): primeiro garante o
 * guardado; por último evita resgatar antes de 30 dias quando o mês aperta.
 */
export function salaryDay(data: AppData, period: string, today: string, rules: Rule[] = parseRules(data.rulesText).rules): SalaryDay {
  const house = houseOf(data);
  const sv = splitView(data, period, rules);
  const p = planView(data, period, today, rules);
  const flow = familyFlow(data, period, rules);
  const marked = new Set(house.salaryDone?.[period] ?? []);
  const investWhen = house.investWhen ?? 'inicio';
  const step = (key: StepKey, label: string, expected: number, done: number, hint: string): SalaryStep => {
    const manual = marked.has(key);
    return { key, label, expected, done, ok: manual || (expected > 0 && done >= expected - 100), manual, hint };
  };
  const invest = sv.lines.find((l) => l.id === 'guardar');
  // a sobra das despesas aleatórias do mês passado (se a escolha foi investir) entra no investimento deste mês
  const prev = addMonths(period, -1);
  const buf = bufferView(data, prev, rules);
  const leftover = buf && buf.choice === 'investir' && buf.left > 0 && prev < today.slice(0, 7) ? buf.left : 0;
  const investTotal = (invest?.total ?? 0) + leftover;
  const investHint = [invest && invest.total > 0 ? sv.people.map((x, i) => `${x.name} ${brl(invest.values[i])}`).join(' · ') : '', leftover ? `+ ${brl(leftover)} que sobrou das despesas aleatórias de ${monthLabel(prev)}` : ''].filter(Boolean).join(' · ');
  const investStep = investTotal > 0 ? step('investir', 'Investimento de cada um', investTotal, p.saved, investHint) : undefined;
  const onCard = new Set(house.personalOnCard ?? []);
  const deposits = p.allowances
    .filter((a) => !onCard.has(a.allowance.person) && a.deposit > 0)
    .map((a) => {
      const o = flow.toPeople.find((x) => x.person === a.allowance.person);
      return step(`deposito:${a.allowance.person}`, `Pessoal de ${a.personName}`, a.deposit, o ? o.sent - o.invest : 0, 'Pix para a conta dela (ela paga no débito)');
    });
  const bills = step('contas', 'Contas do mês', p.bills.total, p.bills.paid, 'fatura do mês passado, aluguel, luz…');
  const steps = [...(investWhen === 'inicio' && investStep ? [investStep] : []), ...deposits, ...(p.bills.total > 0 ? [bills] : []), ...(investWhen === 'fim' && investStep ? [investStep] : [])];
  if (sv.ceiling) steps.push({ ...step('reserva', 'Fica no saldo: reserva da fatura', sv.ceiling, 0, 'é o limite do que passar no cartão no mês'), ok: marked.has('reserva'), done: 0 });
  return { period, investWhen, steps };
}

// ---------------------------------------------------------------------------
// Quanto ainda dá para passar no cartão
// ---------------------------------------------------------------------------

export interface CardRoom {
  period: string;
  ceiling: number;
  /** compras do mês nos cartões da casa */
  used: number;
  left: number;
  /** fatura do mês ainda aberta (ou nem importada): o usado é parcial */
  partial: boolean;
  /** contas que vêm no cartão e ainda não apareceram nas compras do mês (já reservadas no teto) */
  pending: { name: string; value: number }[];
  /** parte do usado que foi anotada à mão no cartão e ainda não está na fatura */
  noted: number;
  /** compras até esta data */
  until?: string;
  people: { person: string; name: string; budget: number; used: number }[];
}

export function cardRoom(data: AppData, period: string, today: string, rules: Rule[] = parseRules(data.rulesText).rules): CardRoom | undefined {
  const sv = splitView(data, period, rules);
  if (!sv.ceiling) return undefined;
  const pv = personalView(data, period, rules);
  const cards = pv.cards.filter((c) => c.st.kind === 'fatura');
  const used = sum(cards.map((c) => c.total));
  // conta que vem no cartão (escola, assinatura) e ainda não caiu: já está no teto, então reserva o valor
  const faturasNow = data.statements.filter((s) => s.kind === 'fatura' && s.period === period && isHouseDoc(data, s));
  const partialNow = !faturasNow.length || faturasNow.some((s) => isOpenFatura(s, today));
  const onCardPeople = new Set(houseOf(data).personalOnCard ?? []);
  const cardTxs = cards.flatMap((c) => c.st.txs as TxView[]);
  const pending = (houseOf(data).bills ?? [])
    .filter((b) => b.onCard && billActive(data, b, period) && !(b.payer && onCardPeople.has(b.payer)))
    // sem chave nem trecho não dá para achar na fatura: com a fatura fechada, conta como já lançada
    .filter((b) => (b.keys.length || (b.match ?? '').length >= 3 ? !cardTxs.some((t) => billMatches(b, t)) : partialNow))
    .map((b) => ({ name: b.name, value: b.amount }));
  const faturas = data.statements.filter((s) => s.kind === 'fatura' && s.period === period && isHouseDoc(data, s));
  const partial = !faturas.length || faturas.some((s) => isOpenFatura(s, today));
  const last = faturas.flatMap((s) => s.txs.map((t) => t.date)).sort().at(-1);
  // anotado no cartão e ainda não visto na fatura: já gasto, baixa o limite
  const noted = pendingCardEntries(data, period);
  const notedTotal = sum(noted.map((x) => x.entry.amount));
  const people = sv.people
    .filter((p) => p.onCard)
    .map((p) => {
      const offCard = sum(p.bills.filter((b) => !b.onCard).map((b) => b.amount));
      const onFatura = sum(cards.flatMap((c) => c.personal.filter((x) => x.person === p.person).map((x) => x.value)));
      return { person: p.person, name: p.name, budget: Math.max(0, p.personal - offCard), used: onFatura + sum(noted.filter((x) => x.person === p.person).map((x) => x.entry.amount)) };
    });
  return { period, ceiling: sv.ceiling, used: used + notedTotal, noted: notedTotal, left: sv.ceiling - used - notedTotal - sum(pending.map((x) => x.value)), partial, pending, ...(last ? { until: last } : {}), people };
}

// ---------------------------------------------------------------------------
// Conferência do saldo
// ---------------------------------------------------------------------------

export interface BalanceCheck {
  /** saldo no fim do último extrato da conta da casa */
  balance: number;
  date: string;
  /** fatura aberta (compras ainda não pagas) */
  openCard: number;
  /** contas do mês ainda a pagar */
  openBills: number;
  need: number;
  /** o banco puxa da conta de cada um na hora: o saldo da conta da casa fica perto de zero */
  shared: boolean;
}

export function balanceCheck(data: AppData, today: string, rules: Rule[] = parseRules(data.rulesText).rules): BalanceCheck | undefined {
  const ext = data.statements
    .filter((s) => s.kind === 'extrato' && s.source !== 'manual' && s.summary.closingBalance !== undefined && s.endDate && isHouseDoc(data, s))
    .sort((a, b) => (a.endDate! < b.endDate! ? 1 : -1))[0];
  if (!ext) return undefined;
  const period = ext.endDate!.slice(0, 7);
  const openCard = sum(data.statements.filter((s) => isOpenFatura(s, today) && isHouseDoc(data, s)).map((s) => sum(s.txs.filter((t) => t.type === 'compra' || t.type === 'encargo').map((t) => t.amount)) - sum(s.txs.filter((t) => t.type === 'estorno').map((t) => Math.abs(t.amount)))));
  const openBills = Math.max(0, billsView(data, today.slice(0, 7), today, rules).open);
  const shared = ext.txs.some((t) => isSharedBalanceMove(t)) || familyFlow(data, period, rules).shared;
  return { balance: ext.summary.closingBalance!, date: ext.endDate!, openCard, openBills, need: openCard + openBills, shared };
}

// ---------------------------------------------------------------------------
// Quanto precisa ficar no saldo família agora
// ---------------------------------------------------------------------------

export interface KeepView {
  lines: { label: string; value: number }[];
  need: number;
  /** saldo conhecido: digitado (deste mês) ou o do último extrato, quando a conta não é compartilhada */
  have?: { value: number; date: string; typed: boolean };
}

/**
 * O envelope do mês: o que ainda vai sair do saldo (contas, fatura que vence, compras do mês no cartão,
 * o que ainda dá para passar no cartão, investir e depositar). Se o saldo de agora for menor, parte desse
 * dinheiro já foi gasta em outra coisa.
 */
export function keepInBalance(data: AppData, today: string, rules: Rule[] = parseRules(data.rulesText).rules): KeepView {
  const month = today.slice(0, 7);
  const lines: { label: string; value: number }[] = [];
  const b = billsView(data, month, today, rules);
  // conta pessoal (academia de alguém) sai do dinheiro pessoal da pessoa, que já está no depósito
  const personalOpen = sum(b.rows.filter((r) => r.bill.payer && !r.bill.onCard && r.state !== 'paga').map((r) => r.value));
  const billsOpen = b.open - personalOpen;
  if (billsOpen > 0) lines.push({ label: 'Contas que faltam pagar (com a fatura que vence no mês)', value: billsOpen });
  const room = cardRoom(data, month, today, rules);
  if (room) {
    if (room.used > 0) lines.push({ label: 'Compras do mês no cartão (vão para a próxima fatura)', value: room.used });
    const pend = sum(room.pending.map((x) => x.value));
    if (pend > 0) lines.push({ label: 'Contas que ainda vêm no cartão', value: pend });
    if (room.left > 0) lines.push({ label: 'O que ainda dá para passar no cartão', value: room.left });
  }
  for (const st of salaryDay(data, month, today, rules).steps) {
    if (st.ok || st.key === 'contas' || st.key === 'reserva') continue;
    const left = Math.max(0, st.expected - st.done);
    if (left > 0) lines.push({ label: `${st.label} (ainda não saiu)`, value: left });
  }
  const need = sum(lines.map((l) => l.value));
  const typed = houseOf(data).balanceNow;
  let have: KeepView['have'];
  if (typed && typed.date.slice(0, 7) === month && typed.date <= today) have = { value: typed.value, date: typed.date, typed: true };
  else {
    const bc = balanceCheck(data, today, rules);
    if (bc && !bc.shared && bc.date.slice(0, 7) === month) have = { value: bc.balance, date: bc.date, typed: false };
  }
  return { lines, need, ...(have ? { have } : {}) };
}
