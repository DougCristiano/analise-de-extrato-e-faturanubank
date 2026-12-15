// Divisão do salário por pessoa (o modelo da planilha da casa):
// cada salário se divide nas mesmas porcentagens — casa / pessoal / investir / imprevistos (ex.: 40/40/15/5).
// - A parte da casa de todos junta paga as contas e o mercado (pensado × real = folga da casa).
// - Do dinheiro pessoal saem primeiro as contas pessoais que a pessoa paga (academia, plano…);
//   o que sobra é o lazer, que é depositado (ou gasto no cartão da casa, aí sai do depósito).
// - Teto do cartão: o que pode vir na fatura do cartão da casa (contas que vêm no cartão, outros gastos da
//   casa no cartão e o dinheiro pessoal de quem gasta no cartão da casa).
import type { Allowance, AppData, Bill, Household, SalarySplit } from './types.ts';
import { houseOf } from './house.ts';
import { billActive } from './houseplan.ts';
import { personName } from './people.ts';
import { sum } from './text.ts';

export const DEFAULT_SPLIT: SalarySplit = { casa: 40, pessoal: 40, investir: 15, aleatorio: 5 };

export const SPLIT_PARTS: { key: keyof SalarySplit; label: string; hint: string }[] = [
  { key: 'casa', label: 'Casa', hint: 'contas, aluguel, mercado' },
  { key: 'pessoal', label: 'Pessoal', hint: 'lazer, comer fora, roupa, transporte e contas pessoais' },
  { key: 'investir', label: 'Investir', hint: 'guardar' },
  { key: 'aleatorio', label: 'Imprevistos', hint: 'despesas aleatórias' },
];

export function splitTotal(s: SalarySplit): number {
  return s.casa + s.pessoal + s.investir + s.aleatorio;
}

/** Divisão que vale para a pessoa (a exceção dela ou a da casa). */
export function splitOf(house: Household, person: string): SalarySplit | undefined {
  return house.splitPeople?.[person] ?? house.split;
}

/** Renda cadastrada da pessoa (soma das fontes: salário, aposentadoria, pensão…). */
export function incomeOf(house: Household, person: string): number {
  return sum(house.incomes.filter((i) => i.person === person).map((i) => i.amount));
}

const part = (income: number, pct: number) => Math.round((income * pct) / 100);

export interface SplitRow {
  person: string;
  name: string;
  income: number;
  split: SalarySplit;
  /** a divisão é uma exceção desta pessoa */
  own: boolean;
  casa: number;
  pessoal: number;
  investir: number;
  aleatorio: number;
  /** contas pessoais que saem do dinheiro pessoal dela */
  bills: Bill[];
  billsTotal: number;
  /** lazer = pessoal − contas pessoais (o que dá para depositar / gastar) */
  lazer: number;
  /** as contas pessoais passam do dinheiro pessoal */
  short: number;
  /** parte desta pessoa no total da casa (0–1) */
  share: number;
  /** o dinheiro pessoal dela é gasto no cartão da casa */
  onCard: boolean;
}

export interface CeilingItem {
  label: string;
  value: number;
}

export interface SplitView {
  rows: SplitRow[];
  /** pensado para a casa (soma das partes da casa) */
  casa: number;
  investir: number;
  aleatorio: number;
  lazer: number;
  /** teto do cartão da casa: o máximo que deveria vir na fatura */
  ceiling: number;
  ceilingItems: CeilingItem[];
}

/** Há divisão do salário configurada? */
export function hasSplit(data: AppData): boolean {
  return !!houseOf(data).split;
}

export function splitView(data: AppData, period: string): SplitView | undefined {
  const house = houseOf(data);
  if (!house.split) return undefined;
  const bills = (house.bills ?? []).filter((b) => billActive(data, b, period));
  const onCard = new Set(house.personalOnCard ?? []);
  const people = (data.people ?? []).filter((p) => incomeOf(house, p.id) > 0 || bills.some((b) => b.payer === p.id));
  const rows: SplitRow[] = people.map((p) => {
    const split = splitOf(house, p.id)!;
    const income = incomeOf(house, p.id);
    const mine = bills.filter((b) => b.payer === p.id);
    const billsTotal = sum(mine.map((b) => b.amount));
    const pessoal = part(income, split.pessoal);
    return {
      person: p.id,
      name: personName(data, p.id),
      income,
      split,
      own: !!house.splitPeople?.[p.id],
      casa: part(income, split.casa),
      pessoal,
      investir: part(income, split.investir),
      aleatorio: part(income, split.aleatorio),
      bills: mine,
      billsTotal,
      lazer: Math.max(0, pessoal - billsTotal),
      short: Math.max(0, billsTotal - pessoal),
      share: 0,
      onCard: onCard.has(p.id),
    };
  });
  const casa = sum(rows.map((r) => r.casa));
  for (const r of rows) r.share = casa > 0 ? r.casa / casa : 0;

  const ceilingItems: CeilingItem[] = [];
  // contas que vêm no cartão (as pessoais de quem gasta no cartão já estão no dinheiro pessoal dela)
  for (const b of bills.filter((x) => x.onCard && !(x.payer && onCard.has(x.payer)))) ceilingItems.push({ label: b.payer ? `${b.name} (${personName(data, b.payer)})` : b.name, value: b.amount });
  if (house.cardExtra) ceilingItems.push({ label: 'Outros gastos da casa no cartão (mercado, farmácia…)', value: house.cardExtra });
  for (const r of rows.filter((x) => x.onCard)) {
    // o dinheiro pessoal e os imprevistos dela vêm no cartão; contas pessoais pagas fora do cartão não
    const offCard = sum(r.bills.filter((b) => !b.onCard).map((b) => b.amount));
    const v = Math.max(0, r.pessoal - offCard) + r.aleatorio;
    if (v) ceilingItems.push({ label: `Pessoal e imprevistos de ${r.name}`, value: v });
  }
  return {
    rows,
    casa,
    investir: sum(rows.map((r) => r.investir)),
    aleatorio: sum(rows.map((r) => r.aleatorio)),
    lazer: sum(rows.map((r) => r.lazer)),
    ceiling: sum(ceilingItems.map((i) => i.value)),
    ceilingItems,
  };
}

/** Combinado de dinheiro pessoal de cada pessoa: com divisão do salário, é o lazer calculado; sem, o digitado. */
export function effectiveAllowances(data: AppData, period: string): Allowance[] {
  const sv = splitView(data, period);
  if (!sv) return houseOf(data).allowances ?? [];
  return sv.rows.map((r) => ({ id: `auto:${r.person}`, person: r.person, amount: r.lazer, areas: [] }));
}
