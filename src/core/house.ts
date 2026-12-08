// Gestão da casa: a renda do mês é a base, e cada gasto cai em uma área (Moradia, Alimentação…)
// mostrada em R$ e em % da renda.
import type { AppData, Area, Household, IncomeSource, Rule } from './types.ts';
import type { Bar, TxView } from './analysis.ts';
import { INCOME_CAT, INVEST_CAT, PAYMENT_CAT, PEOPLE, REFUND_CAT, UNCLASSIFIED, parseRules } from './categories.ts';
import { INTERNAL_CAT, personName } from './people.ts';
import { monthView, type MonthView } from './month.ts';
import { sum } from './text.ts';

/** Marca de uma entrada do extrato que não conta como renda (reembolso, venda de algo…). */
export const OUT_OF_INCOME = 'fora';
/** Área que recebe as categorias sem área. */
export const OTHER_AREA = 'outros';

/** Categorias que não são gasto (ficam fora das áreas). */
const NOT_SPEND = new Set([PAYMENT_CAT, INVEST_CAT, INCOME_CAT, INTERNAL_CAT]);

export function defaultAreas(): Area[] {
  return [
    { id: 'moradia', name: 'Moradia', categories: ['Aluguel e condomínio', 'Luz, água e gás', 'Internet e telefone', 'Casa', 'Contas e telefonia'] },
    { id: 'alimentacao', name: 'Alimentação', categories: ['Mercado', 'Restaurantes e delivery'] },
    { id: 'saude', name: 'Saúde', categories: ['Saúde e farmácia', 'Academia'] },
    { id: 'criancas', name: 'Crianças', categories: ['Crianças'] },
    { id: 'automoveis', name: 'Automóveis e transporte', categories: ['Automóvel', 'Combustível', 'Transporte'] },
    { id: 'assinaturas', name: 'Assinaturas e serviços', categories: ['Streaming e apps', 'Seguros'] },
    { id: 'pessoal', name: 'Pessoal e lazer', categories: ['Beleza', 'Vestuário', 'Lazer', 'Viagem', 'Games', 'Educação', 'Pets e veterinário', 'Compras online'] },
    { id: OTHER_AREA, name: 'Outros', categories: ['Encargos e IOF', PEOPLE, UNCLASSIFIED, REFUND_CAT] },
  ];
}

export function emptyHousehold(): Household {
  return { areas: defaultAreas(), incomes: [], incomeKeys: {}, received: {} };
}

/** Configuração da casa (sem gravar nada nos dados). */
export function houseOf(data: AppData): Household {
  return data.house ?? emptyHousehold();
}

/** Configuração da casa, criada nos dados se ainda não existir (para editar). */
export function ensureHouse(data: AppData): Household {
  return (data.house ??= emptyHousehold());
}

/** Área de cada categoria; categorias sem área caem em "Outros". */
export function areaOf(areas: Area[], category: string): Area {
  for (const a of areas) if (a.categories.includes(category)) return a;
  return areas.find((a) => a.id === OTHER_AREA) ?? areas[areas.length - 1];
}

// ---------------------------------------------------------------------------
// Renda
// ---------------------------------------------------------------------------

export type IncomeStatus = 'digitado' | 'extrato' | 'previsto';

export interface IncomeRow {
  source: IncomeSource;
  personName: string;
  planned: number;
  /** o que entrou de fato (digitado ou achado no extrato) */
  real?: number;
  /** o que conta na base do mês: real, ou o previsto se ainda não chegou */
  value: number;
  status: IncomeStatus;
  txs: TxView[];
}

export interface IncomeGroup {
  key: string;
  desc: string;
  value: number;
  count: number;
  txs: TxView[];
}

export interface HouseIncome {
  rows: IncomeRow[];
  /** entradas do extrato que não são de nenhuma renda cadastrada (contam na renda) */
  others: IncomeGroup[];
  /** entradas marcadas como "não é renda" */
  outside: IncomeGroup[];
  /** base do mês: rendas (real ou previsto) + outras entradas */
  total: number;
  planned: number;
  /** quanto da base ainda é só previsão */
  pending: number;
}

function groupByKey(txs: TxView[]): IncomeGroup[] {
  const map = new Map<string, IncomeGroup>();
  for (const t of txs) {
    const g = map.get(t.key) ?? { key: t.key, desc: t.desc, value: 0, count: 0, txs: [] };
    g.value += -t.amount;
    g.count++;
    g.txs.push(t);
    map.set(t.key, g);
  }
  return [...map.values()].sort((a, b) => b.value - a.value);
}

/** Entradas do mês que podem ser renda (no extrato ou digitadas): não contam transferências entre vocês. */
export function incomeTxs(m: MonthView): TxView[] {
  return m.docs.flatMap((a) => a.txs).filter((t) => t.type === 'receita' && !t.internal && t.amount < 0);
}

export function houseIncome(data: AppData, period: string, m: MonthView): HouseIncome {
  const house = houseOf(data);
  const ids = new Set(house.incomes.map((s) => s.id));
  const bySource = new Map<string, TxView[]>();
  const others: TxView[] = [];
  const outside: TxView[] = [];
  for (const t of incomeTxs(m)) {
    const tag = house.incomeKeys[t.key];
    if (tag === OUT_OF_INCOME) outside.push(t);
    else if (tag && ids.has(tag)) bySource.set(tag, [...(bySource.get(tag) ?? []), t]);
    else others.push(t);
  }
  const typed = house.received[period] ?? {};
  const rows: IncomeRow[] = house.incomes.map((source) => {
    const txs = bySource.get(source.id) ?? [];
    const found = -sum(txs.map((t) => t.amount));
    const real = source.id in typed ? typed[source.id] : txs.length ? found : undefined;
    const status: IncomeStatus = source.id in typed ? 'digitado' : txs.length ? 'extrato' : 'previsto';
    return { source, personName: personName(data, source.person), planned: source.amount, real, value: real ?? source.amount, status, txs };
  });
  const otherGroups = groupByKey(others);
  const total = sum(rows.map((r) => r.value)) + sum(otherGroups.map((g) => g.value));
  return {
    rows,
    others: otherGroups,
    outside: groupByKey(outside),
    total,
    planned: sum(house.incomes.map((s) => s.amount)),
    pending: sum(rows.filter((r) => r.status === 'previsto').map((r) => r.value)),
  };
}

// ---------------------------------------------------------------------------
// Áreas
// ---------------------------------------------------------------------------

export type AreaLevel = 'ok' | 'warn' | 'over';

export interface AreaRow {
  area: Area;
  value: number;
  count: number;
  /** parte da renda do mês (0..1); undefined sem renda */
  ofIncome?: number;
  /** parte do gasto do mês (0..1) */
  ofSpend: number;
  cats: Bar[];
  level?: AreaLevel;
}

export interface HouseView {
  period: string;
  month: MonthView;
  income: HouseIncome;
  spend: number;
  areas: AreaRow[];
  /** renda − gasto */
  left: number;
}

/** A partir de quanto da meta a área fica em alerta. */
export const AREA_WARN_AT = 0.9;

export function areaLevel(ofIncome: number | undefined, target: number | undefined): AreaLevel | undefined {
  if (!target || ofIncome === undefined) return undefined;
  const t = target / 100;
  if (ofIncome > t) return 'over';
  if (ofIncome >= t * AREA_WARN_AT) return 'warn';
  return 'ok';
}

export function houseView(data: AppData, period: string, rules: Rule[] = parseRules(data.rulesText).rules): HouseView {
  const house = houseOf(data);
  const m = monthView(data, period, rules);
  const income = houseIncome(data, period, m);
  const rows = new Map<string, AreaRow>(house.areas.map((a) => [a.id, { area: a, value: 0, count: 0, ofSpend: 0, cats: [] }]));
  for (const b of m.byCategory) {
    if (NOT_SPEND.has(b.label)) continue;
    const r = rows.get(areaOf(house.areas, b.label).id)!;
    r.value += b.value;
    r.count += b.count;
    r.cats.push(b);
  }
  const spend = sum([...rows.values()].map((r) => r.value));
  const areas = [...rows.values()].map((r) => {
    const ofIncome = income.total > 0 ? r.value / income.total : undefined;
    return { ...r, ofIncome, ofSpend: spend ? r.value / spend : 0, level: areaLevel(ofIncome, r.area.target) };
  });
  return { period, month: m, income, spend, areas, left: income.total - spend };
}

/** Categorias usadas (nos dados ou nas regras) que não estão em nenhuma área e caem em "Outros". */
export function unmappedCategories(areas: Area[], categories: string[]): string[] {
  const mapped = new Set(areas.flatMap((a) => a.categories));
  return categories.filter((c) => !mapped.has(c) && !NOT_SPEND.has(c));
}

/** Move a categoria para a área (tira de qualquer outra). */
export function setCategoryArea(house: Household, category: string, areaId: string): void {
  for (const a of house.areas) a.categories = a.categories.filter((c) => c !== category);
  const a = house.areas.find((x) => x.id === areaId);
  if (a) a.categories.push(category);
}
