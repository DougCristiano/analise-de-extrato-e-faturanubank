// Divisão do salário por área e por pessoa.
//
// A meta de cada área (% da renda) vale igual para todos: cada pessoa põe essa % da própria renda na área,
// então cada uma contribui com um valor diferente. Ex.: Moradia 40% → Tainara (R$ 17.000) põe R$ 6.800,
// Douglas (R$ 1.092) põe R$ 436,80.
// - Área da casa: as partes de todos juntam e pagam o gasto da área; o gasto real de cada pessoa é a parte
//   dela no gasto (proporcional à renda, porque a % é a mesma).
// - Área "dinheiro de cada um" (personal): cada pessoa gasta a própria parte. Dessa parte saem as contas
//   pessoais que ela paga (academia, plano…); o que sobra é o que depositar para ela.
// - Guardar (saveTarget) também é % da renda de cada um.
// - Teto do cartão: contas que vêm no cartão + outros gastos da casa no cartão + o dinheiro pessoal de quem
//   gasta no cartão da casa.
import type { Allowance, AppData, Area, Bill, Rule } from './types.ts';
import { parseRules } from './categories.ts';
import { houseOf, houseView, OTHER_AREA, SAVE_NAME } from './house.ts';
import { billActive } from './houseplan.ts';
import { personName } from './people.ts';
import { addMonths, sum } from './text.ts';

/** Renda cadastrada da pessoa (soma das fontes: salário, aposentadoria, pensão…). */
export function incomeOf(data: AppData, person: string): number {
  return sum(houseOf(data).incomes.filter((i) => i.person === person).map((i) => i.amount));
}

/** Entradas extras da pessoa no mês (13º, bônus), por destino. */
export function extrasOf(data: AppData, person: string, period: string): { dividir: number; investir: number; pessoal: number } {
  const ex = (houseOf(data).extras ?? []).filter((e) => e.person === person && e.period === period);
  const by = (u: string) => sum(ex.filter((e) => e.use === u).map((e) => e.amount));
  return { dividir: by('dividir'), investir: by('investir'), pessoal: by('pessoal') };
}

const part = (income: number, pct: number) => Math.round((income * pct) / 100);

export interface SplitPerson {
  person: string;
  name: string;
  /** renda cadastrada (base da divisão) */
  income: number;
  /** parte desta pessoa na renda da casa (0–1): é também a parte dela no gasto das áreas da casa */
  share: number;
  /** soma das áreas "dinheiro de cada um" */
  personal: number;
  /** contas pessoais que saem do dinheiro pessoal dela */
  bills: Bill[];
  billsTotal: number;
  /** pessoal − contas pessoais: o que depositar / gastar */
  free: number;
  /** contas pessoais passam do dinheiro pessoal */
  short: number;
  /** o dinheiro pessoal dela é gasto no cartão da casa */
  onCard: boolean;
  /** entradas extras do mês: "dividir" já está em income; investir e pessoal vão direto */
  extra: { dividir: number; investir: number; pessoal: number };
}

export interface SplitLine {
  /** id da área, ou 'guardar' / 'sem-destino' */
  id: string;
  name: string;
  area?: Area;
  pct: number;
  personal: boolean;
  /** quanto cada pessoa põe (na ordem de people) */
  values: number[];
  total: number;
  /** gasto real do mês na área (mês da compra) */
  real?: number;
  /** gasto real de cada pessoa: na área da casa, a parte dela; na pessoal, o que ela gastou */
  realBy?: number[];
}

export interface CeilingItem {
  label: string;
  value: number;
}

export interface SplitView {
  people: SplitPerson[];
  /** renda cadastrada da casa */
  income: number;
  lines: SplitLine[];
  /** soma das % (áreas + guardar) */
  pctTotal: number;
  /** alguma área tem %? */
  any: boolean;
  /** teto do cartão da casa (só com algo que vem no cartão) */
  ceiling: number;
  ceilingItems: CeilingItem[];
}

export function splitView(data: AppData, period: string, rules: Rule[] = parseRules(data.rulesText).rules): SplitView {
  const house = houseOf(data);
  const bills = (house.bills ?? []).filter((b) => billActive(data, b, period));
  const onCard = new Set(house.personalOnCard ?? []);
  // renda do mês = cadastrada + extras "dividir pelas %"
  const monthIncome = (id: string) => incomeOf(data, id) + extrasOf(data, id, period).dividir;
  const ppl = (data.people ?? []).filter((p) => monthIncome(p.id) > 0 || bills.some((b) => b.payer === p.id));
  const income = sum(ppl.map((p) => monthIncome(p.id)));
  const personalPct = sum(house.areas.filter((a) => a.personal).map((a) => a.target ?? 0));
  const people: SplitPerson[] = ppl.map((p) => {
    const inc = monthIncome(p.id);
    const extra = extrasOf(data, p.id, period);
    const mine = bills.filter((b) => b.payer === p.id);
    const billsTotal = sum(mine.map((b) => b.amount));
    const personal = part(inc, personalPct) + extra.pessoal;
    return { person: p.id, name: personName(data, p.id), income: inc, share: income ? inc / income : 0, personal, bills: mine, billsTotal, free: Math.max(0, personal - billsTotal), short: Math.max(0, billsTotal - personal), onCard: onCard.has(p.id), extra };
  });

  const v = houseView(data, period, rules);
  const hasData = v.txs.length > 0;
  const lines: SplitLine[] = house.areas.map((a) => {
      const pct = a.target ?? 0;
      const values = people.map((p) => part(p.income, pct));
      const real = v.areas.find((x) => x.area.id === a.id)?.value ?? 0;
      const realBy = a.personal
        ? people.map((p) => sum(v.txs.filter((t) => t.area === a.id && t.tx.person === p.person).map((t) => t.value)))
        : people.map((p) => Math.round(real * p.share));
      return { id: a.id, name: a.name, area: a, pct, personal: !!a.personal, values, total: sum(values), ...(hasData ? { real, realBy } : {}) };
    });
  {
    const pct = house.saveTarget ?? 0;
    const values = people.map((p) => part(p.income, pct) + p.extra.investir);
    lines.push({ id: 'guardar', name: SAVE_NAME, pct, personal: false, values, total: sum(values), ...(hasData ? { real: Math.max(0, v.saved), realBy: people.map((p) => Math.round(Math.max(0, v.saved) * p.share)) } : {}) });
  }
  const pctTotal = sum(lines.map((l) => l.pct));
  if (pctTotal !== 100 && pctTotal > 0) {
    const rest = 100 - pctTotal;
    const values = people.map((p) => part(p.income, rest));
    lines.push({ id: 'sem-destino', name: rest < 0 ? 'Passou de 100%' : 'Sem área', pct: rest, personal: false, values, total: sum(values) });
  }

  const ceilingItems: CeilingItem[] = [];
  // contas que vêm no cartão (as pessoais de quem gasta no cartão já estão no dinheiro pessoal dela)
  for (const b of bills.filter((x) => x.onCard && !(x.payer && onCard.has(x.payer)))) ceilingItems.push({ label: b.payer ? `${b.name} (${personName(data, b.payer)})` : b.name, value: b.amount });
  if (house.cardExtra) ceilingItems.push({ label: 'Outros gastos da casa no cartão (mercado, farmácia…)', value: house.cardExtra });
  for (const p of people.filter((x) => x.onCard)) {
    // contas pessoais dela pagas fora do cartão não vêm na fatura
    const offCard = sum(p.bills.filter((b) => !b.onCard).map((b) => b.amount));
    const val = Math.max(0, p.personal - offCard);
    if (val) ceilingItems.push({ label: `Dinheiro pessoal de ${p.name}`, value: val });
  }
  return { people, income, lines, pctTotal, any: house.areas.some((a) => a.target), ceiling: sum(ceilingItems.map((i) => i.value)), ceilingItems };
}

/**
 * Combinado de dinheiro pessoal de cada pessoa: com área "dinheiro de cada um" com meta, é calculado
 * (a % da renda dela − as contas pessoais que ela paga); sem, é o digitado.
 */
export function effectiveAllowances(data: AppData, period: string): Allowance[] {
  const house = houseOf(data);
  if (!house.areas.some((a) => a.personal && a.target)) return house.allowances ?? [];
  const bills = (house.bills ?? []).filter((b) => billActive(data, b, period));
  const pct = sum(house.areas.filter((a) => a.personal).map((a) => a.target ?? 0));
  return (data.people ?? [])
    .filter((p) => incomeOf(data, p.id) + extrasOf(data, p.id, period).dividir > 0)
    .map((p) => {
      const ex = extrasOf(data, p.id, period);
      const amount = Math.max(0, part(incomeOf(data, p.id) + ex.dividir, pct) + ex.pessoal - sum(bills.filter((b) => b.payer === p.id).map((b) => b.amount)));
      return { id: `auto:${p.id}`, person: p.id, amount, areas: [] };
    });
}

/** O combinado das pessoas é calculado pelas áreas (não dá para digitar)? */
export function autoAllowances(data: AppData): boolean {
  return houseOf(data).areas.some((a) => a.personal && a.target);
}

export type BufferChoice = 'investir' | 'acumular';

export interface BufferView {
  /** separado no mês para despesas aleatórias (a % de todos) */
  budget: number;
  /** sobra de meses anteriores que ficou para este mês */
  carry: number;
  /** gasto real na área */
  real: number;
  /** budget + carry − real (negativo = passou) */
  left: number;
  /** o que fazer com a sobra: investir (padrão) ou deixar para o mês seguinte */
  choice: BufferChoice;
}

/**
 * Despesas aleatórias: dinheiro de imprevisto do mês. O que não for gasto vai para investimento (padrão) ou fica
 * para o mês seguinte (escolha de cada mês). Só existe com meta na área e documentos no mês.
 */
export function bufferView(data: AppData, period: string, rules: Rule[] = parseRules(data.rulesText).rules, depth = 0): BufferView | undefined {
  const house = houseOf(data);
  if (!house.areas.find((a) => a.id === OTHER_AREA)?.target) return undefined;
  const line = splitView(data, period, rules).lines.find((l) => l.id === OTHER_AREA);
  if (!line || line.real === undefined) return undefined;
  const prev = addMonths(period, -1);
  // a sobra do mês anterior só passa se lá a escolha foi "fica para o mês seguinte" (até 24 meses para trás)
  const before = depth < 24 && house.bufferChoice?.[prev] === 'acumular' ? bufferView(data, prev, rules, depth + 1) : undefined;
  const carry = before ? Math.max(0, before.left) : 0;
  const left = line.total + carry - line.real;
  return { budget: line.total, carry, real: line.real, left, choice: house.bufferChoice?.[period] === 'acumular' ? 'acumular' : 'investir' };
}
