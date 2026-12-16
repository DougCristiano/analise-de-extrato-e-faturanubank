// Dinheiro pessoal de cada um: o que é gasto "da casa" e o que é "pessoal" (lazer, restaurante, roupa…),
// quanto depositar para cada pessoa no mês e como fica o cartão da casa (obrigatório × pessoal de cada um).
//
// Regras:
// - Um gasto é pessoal quando a categoria está marcada como pessoal (Household.personalCats, ou a lista padrão)
//   ou quando o lançamento foi marcado como pessoal; marcado como "casa", nunca é pessoal.
// - O gasto pessoal é da pessoa do lançamento (portador do cartão, dono do documento ou escolha manual).
// - "Pago pelo dinheiro da casa": o documento é de uma das contas da casa (Household.houseAccounts), ou é de
//   outra pessoa (a Tainara usando o cartão do Douglas). Gasto no próprio cartão/conta, que não é da casa, já
//   saiu do dinheiro dela.
// - Depósito do mês = combinado − pessoal dela pago pelo dinheiro da casa (o cartão da casa já vai pagar isso).
import type { AppData, Household, Rule, Statement } from './types.ts';
import type { TxView } from './analysis.ts';
import { parseRules } from './categories.ts';
import { houseOf, NOT_SPEND } from './house.ts';
import { basePeriods, monthView } from './month.ts';
import { NO_PERSON, personName, SHARED_SPEND_CAT } from './people.ts';
import { othersShare } from './planning.ts';
import { addMonths, sum } from './text.ts';
import { effectiveAllowances } from './split.ts';

/** Categorias que começam como pessoais (cada casa ajusta em Divisão do salário). */
export const DEFAULT_PERSONAL_CATS = ['Restaurantes e delivery', 'Lazer', 'Vestuário', 'Beleza', 'Games', 'Transporte'];

/** Há áreas marcadas como "dinheiro de cada um"? Então as categorias pessoais são as dessas áreas. */
export function personalAreas(house: Household) {
  return house.areas.filter((a) => a.personal);
}

export function personalCats(house: Household): string[] {
  const pa = personalAreas(house);
  if (pa.length) return pa.flatMap((a) => a.categories);
  return house.personalCats ?? DEFAULT_PERSONAL_CATS;
}

export function isPersonal(house: Household, t: TxView): boolean {
  if (t.note?.scope === 'casa') return false;
  if (t.note?.scope === 'pessoal') return true;
  return t.category === SHARED_SPEND_CAT || personalCats(house).includes(t.category);
}

/**
 * O documento é dinheiro da casa? Com as contas da casa marcadas: só os documentos dessas pessoas (e os sem dono).
 * Sem marcação: todos (não dá para saber).
 */
export function isHouseDoc(data: AppData, st: Statement): boolean {
  const ha = houseOf(data).houseAccounts ?? [];
  const owner = data.owners?.[st.id] ?? NO_PERSON;
  return !ha.length || !owner || ha.includes(owner);
}

/** O gasto desta pessoa neste documento sai do dinheiro da casa? */
export function paidByHouse(data: AppData, st: Statement, person: string): boolean {
  const owner = data.owners?.[st.id] ?? NO_PERSON;
  if (!owner) return true;
  // sem as contas da casa marcadas: o que foi gasto no documento de outra pessoa (ex.: no cartão de quem paga a casa)
  if (!(houseOf(data).houseAccounts ?? []).length) return owner !== person;
  return isHouseDoc(data, st);
}

export interface PersonalTx {
  tx: TxView;
  st: Statement;
  person: string;
  value: number;
  personal: boolean;
  byHouse: boolean;
}

/** Gastos do mês (mês da compra), cada um com pessoa, se é pessoal e se o dinheiro da casa paga. */
export function personalTxs(data: AppData, period: string, rules: Rule[]): PersonalTx[] {
  const house = houseOf(data);
  const out: PersonalTx[] = [];
  for (const a of monthView(data, period, rules).docs) {
    for (const t of a.spendTxs) {
      if (NOT_SPEND.has(t.category)) continue;
      const value = t.amount - othersShare(t.amount, t.note);
      if (!value) continue;
      const person = t.person ?? NO_PERSON;
      out.push({ tx: t, st: a.st, person, value, personal: isPersonal(house, t), byHouse: paidByHouse(data, a.st, person) });
    }
  }
  return out;
}

export interface PersonalRow {
  person: string;
  name: string;
  /** combinado do mês (centavos), se houver */
  allowance?: number;
  allowanceId?: string;
  /** gasto pessoal no mês, em qualquer cartão ou conta */
  spent: number;
  /** pessoal pago pelo dinheiro da casa NESTE mês de pagamento (fatura que vence no mês + extrato do mês) */
  byHouse: number;
  /** a parte de byHouse que veio em fatura de cartão (já está nas contas da casa, pela fatura) */
  byHouseCard: number;
  /** a depositar = combinado − byHouse (nunca negativo) */
  deposit?: number;
  /** combinado − gasto pessoal */
  left?: number;
  /** quanto passou do combinado só no cartão/conta da casa (vem a mais na fatura) */
  overOnHouse: number;
  /** média do gasto pessoal nos meses anteriores com dados (sugestão de combinado) */
  avg?: number;
  avgMonths: number;
  byCategory: { label: string; value: number }[];
}

export interface CardSplit {
  /** documento (fatura ou extrato) da casa */
  st: Statement;
  total: number;
  /** obrigatório / da casa */
  house: number;
  /** pessoal por pessoa */
  personal: { person: string; name: string; value: number }[];
  /** média do total deste cartão nos meses anteriores */
  avg?: number;
  /** média só da parte da casa (sem o pessoal) nos meses anteriores */
  houseAvg?: number;
}

export interface PersonalView {
  period: string;
  rows: PersonalRow[];
  /** gasto pessoal sem pessoa definida */
  noPerson: number;
  depositTotal: number;
  cards: CardSplit[];
  cats: string[];
}

function prevPeriods(data: AppData, period: string, n: number): string[] {
  const have = basePeriods(data);
  const out: string[] = [];
  for (let k = 1; k <= 24 && out.length < n; k++) {
    const p = addMonths(period, -k);
    if (have.has(p)) out.push(p);
  }
  return out;
}

/** Um "cartão" = mesmo tipo de documento e mesmo dono (as faturas de cada mês são documentos diferentes). */
const cardKey = (data: AppData, st: Statement) => `${st.kind}|${data.owners?.[st.id] ?? ''}|${st.bank}`;

export function personalView(data: AppData, period: string, rules: Rule[] = parseRules(data.rulesText).rules): PersonalView {
  const house = houseOf(data);
  const txs = personalTxs(data, period, rules);
  const prev = prevPeriods(data, period, 3);
  const prevTxs = prev.map((p) => personalTxs(data, p, rules));
  const people = data.people ?? [];
  const allowances = effectiveAllowances(data, period);
  const ids = [...new Set([...people.map((p) => p.id)])];
  // o que a casa paga neste mês: faturas pelo VENCIMENTO (compras do mês anterior) e extratos pelo mês
  const dueFaturas = data.statements.filter((st) => st.kind === 'fatura' && st.dueDate?.slice(0, 7) === period);
  const cashTxs = [
    ...txs.filter((t) => t.st.kind !== 'fatura' || !t.st.dueDate),
    ...[...new Set(dueFaturas.map((st) => st.period))].flatMap((p) => (p === period ? txs : personalTxs(data, p, rules)).filter((t) => dueFaturas.some((st) => st.id === t.st.id))),
  ];
  // quem gasta o pessoal no cartão da casa não recebe depósito: o dinheiro dela fica no saldo para a fatura
  const onCard = new Set(house.personalOnCard ?? []);
  const rows: PersonalRow[] = ids
    .map((id) => {
      const mine = txs.filter((t) => t.personal && t.person === id);
      const spent = sum(mine.map((t) => t.value));
      const paid = cashTxs.filter((t) => t.personal && t.person === id && t.byHouse);
      const byHouse = sum(paid.map((t) => t.value));
      const byHouseCard = sum(paid.filter((t) => t.st.kind === 'fatura').map((t) => t.value));
      const al = allowances.find((a) => a.person === id);
      const hist = prevTxs.map((list) => sum(list.filter((t) => t.personal && t.person === id).map((t) => t.value)));
      const withData = hist.filter((x) => x > 0);
      const cats = new Map<string, number>();
      for (const t of mine) cats.set(t.tx.category, (cats.get(t.tx.category) ?? 0) + t.value);
      return {
        person: id,
        name: personName(data, id),
        ...(al ? { allowance: al.amount, allowanceId: al.id, deposit: onCard.has(id) ? 0 : Math.max(0, al.amount - byHouse), left: al.amount - spent } : {}),
        spent,
        byHouse,
        byHouseCard,
        overOnHouse: al ? Math.max(0, byHouse - al.amount) : 0,
        ...(withData.length ? { avg: Math.round(sum(withData) / withData.length) } : {}),
        avgMonths: withData.length,
        byCategory: [...cats.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
      };
    }); // todos da casa aparecem (quem ainda não tem combinado ganha o botão de combinar)
  const noPerson = sum(txs.filter((t) => t.personal && !t.person).map((t) => t.value));

  // cartões e contas da casa: o que é obrigatório e o que é pessoal de cada um
  const houseDocs = new Map<string, Statement>();
  for (const t of txs) if (isHouseDoc(data, t.st) && (t.st.kind === 'fatura' || t.personal)) houseDocs.set(t.st.id, t.st);
  const cards: CardSplit[] = [...houseDocs.values()].map((st) => {
    const mine = txs.filter((t) => t.st.id === st.id);
    const per = new Map<string, number>();
    for (const t of mine.filter((x) => x.personal)) per.set(t.person, (per.get(t.person) ?? 0) + t.value);
    const key = cardKey(data, st);
    const hist = prevTxs.map((list) => sum(list.filter((t) => cardKey(data, t.st) === key).map((t) => t.value))).filter((x) => x > 0);
    const houseHist = prevTxs.map((list) => sum(list.filter((t) => cardKey(data, t.st) === key && !t.personal).map((t) => t.value))).filter((x) => x > 0);
    return {
      st,
      total: sum(mine.map((t) => t.value)),
      house: sum(mine.filter((t) => !t.personal).map((t) => t.value)),
      personal: [...per.entries()].map(([person, value]) => ({ person, name: person ? personName(data, person) : 'Sem pessoa definida', value })).sort((a, b) => b.value - a.value),
      ...(hist.length ? { avg: Math.round(sum(hist) / hist.length) } : {}),
      ...(houseHist.length ? { houseAvg: Math.round(sum(houseHist) / houseHist.length) } : {}),
    };
  });
  return { period, rows, noPerson, depositTotal: sum(rows.map((r) => r.deposit ?? 0)), cards, cats: personalCats(house) };
}
