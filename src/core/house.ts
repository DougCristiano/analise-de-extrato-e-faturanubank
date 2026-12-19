// Gestão da casa: a renda do mês é a base, e cada gasto cai em uma área (Moradia, Alimentação…)
// mostrada em R$ e em % da renda.
import type { AppData, Area, Bill, Household, IncomeSource, Rule } from './types.ts';
import type { Bar, TxView } from './analysis.ts';
import { INCOME_CAT, INVEST_CAT, PAYMENT_CAT, PEOPLE, REFUND_CAT, UNCLASSIFIED, parseRules } from './categories.ts';
import { INTERNAL_CAT, personName, SHARED_SPEND_CAT } from './people.ts';
import { monthView, type MonthView } from './month.ts';
import { othersShare } from './planning.ts';
import { norm, sum } from './text.ts';

/** Marca de uma entrada do extrato que não conta como renda (reembolso, venda de algo…). */
export const OUT_OF_INCOME = 'fora';
/** entrada confirmada como renda extra (não é nenhuma renda cadastrada, mas conta) */
export const EXTRA_INCOME = 'extra';
/** Área que recebe as categorias sem área. */
export const OTHER_AREA = 'outros';

/** Categorias que não são gasto (ficam fora das áreas). */
export const NOT_SPEND = new Set([PAYMENT_CAT, INVEST_CAT, INCOME_CAT, INTERNAL_CAT]);

export function defaultAreas(): Area[] {
  // 4 grandes áreas (as categorias são as subáreas): Casa, Lazer (de cada um), Despesas aleatórias
  // (dinheiro de imprevisto do mês) e Investimento (a linha de guardar, saveTarget).
  return [
    {
      id: 'casa',
      name: 'Casa',
      categories: ['Aluguel e condomínio', 'Luz, água e gás', 'Internet e telefone', 'Casa', 'Contas e telefonia', 'Mercado', 'Saúde e farmácia', 'Crianças', 'Automóvel', 'Combustível', 'Transporte', 'Streaming e apps', 'Seguros', 'Educação', 'Pets e veterinário'],
    },
    { id: 'lazer', name: 'Lazer', personal: true, categories: ['Restaurantes e delivery', 'Beleza', 'Vestuário', 'Lazer', 'Viagem', 'Games', 'Compras online', 'Academia'] },
    { id: OTHER_AREA, name: BUFFER_NAME, categories: ['Encargos e IOF', PEOPLE, UNCLASSIFIED, REFUND_CAT] },
  ];
}

/** Nome da área de imprevistos (a "Outros" de antes): recebe também o que não tem área. */
export const BUFFER_NAME = 'Despesas aleatórias';
/** Nome da linha de guardar na divisão. */
export const SAVE_NAME = 'Investimento';

/** A casa ainda está com as áreas antigas (mais que Casa, Lazer e Despesas aleatórias)? */
export function needsMerge(house: Household): boolean {
  return house.areas.some((a) => a.id !== OTHER_AREA && a.id !== 'casa' && a.id !== 'lazer');
}

export interface MergePlan {
  casa: Area[];
  lazer: Area[];
}

/** Quais áreas vão para Casa e quais para Lazer ("de cada um" e a antiga Pessoal e lazer). */
export function mergePlan(house: Household): MergePlan {
  const rest = house.areas.filter((a) => a.id !== OTHER_AREA);
  const isLazer = (a: Area) => !!a.personal || a.id === 'pessoal' || a.id === 'lazer';
  return { casa: rest.filter((a) => !isLazer(a)), lazer: rest.filter(isLazer) };
}

/**
 * Junta as áreas em 4 (Casa, Lazer, Despesas aleatórias + Investimento): soma as metas, junta as categorias
 * e leva os itens (cada carro, cada criança) e os combinados para a área nova. Lançamentos e anotações não mudam
 * (seguem a categoria).
 */
export function mergeToFour(house: Household): void {
  const plan = mergePlan(house);
  const join = (id: string, name: string, from: Area[], personal: boolean): Area => {
    const targets = from.filter((a) => a.target !== undefined).map((a) => a.target!);
    const a: Area = { id, name, categories: [...new Set(from.flatMap((x) => x.categories))] };
    if (targets.length) a.target = Math.min(100, sum(targets));
    if (personal) a.personal = true;
    return a;
  };
  const casa = join('casa', plan.casa.find((a) => a.id === 'casa')?.name ?? 'Casa', plan.casa, plan.casa.some((a) => a.personal));
  const lazer = join('lazer', plan.lazer.find((a) => a.id === 'lazer')?.name ?? 'Lazer', plan.lazer, plan.lazer.length ? plan.lazer.some((a) => a.personal) : true);
  const other = house.areas.find((a) => a.id === OTHER_AREA) ?? { id: OTHER_AREA, name: BUFFER_NAME, categories: [] };
  if (norm(other.name) === 'outros') other.name = BUFFER_NAME;
  const map = new Map<string, string>([...plan.casa.map((a): [string, string] => [a.id, 'casa']), ...plan.lazer.map((a): [string, string] => [a.id, 'lazer'])]);
  for (const it of house.items ?? []) it.area = map.get(it.area) ?? it.area;
  for (const al of house.allowances ?? []) al.areas = [...new Set(al.areas.map((x) => map.get(x) ?? x))];
  house.areas = [casa, lazer, other];
}

/** Categorias que contam como gasto fixo, até o usuário mudar. */
export const DEFAULT_FIXED_CATS = ['Aluguel e condomínio', 'Luz, água e gás', 'Internet e telefone', 'Contas e telefonia', 'Seguros', 'Streaming e apps', 'Academia'];

/** Item "nenhum" escolhido num lançamento (vence o item do estabelecimento). */
export const NO_ITEM = '-';

/** Metas sugeridas (% da renda) para começar; o resto (20%) vai para investimento. */
export const SUGGESTED_TARGETS: Record<string, number> = { casa: 50, lazer: 20, outros: 10 };
export const SUGGESTED_SAVE = 20;
/** Metas sugeridas para quem ainda está com as áreas antigas (somam 90%, guardar 10%). */
const LEGACY_TARGETS: Record<string, number> = { moradia: 30, alimentacao: 15, saude: 8, criancas: 10, automoveis: 10, assinaturas: 5, pessoal: 10, outros: 2 };

/** Sugestão de metas para as áreas que a casa tem (as 4 áreas ou as antigas). */
export function suggestedTargets(house: Household): { targets: Record<string, number>; save: number } {
  return house.areas.some((a) => a.id === 'casa') ? { targets: SUGGESTED_TARGETS, save: SUGGESTED_SAVE } : { targets: LEGACY_TARGETS, save: 10 };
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
  // gasto pelo app de cada um com o saldo família: é pessoal, cai na área "de cada um"
  if (category === SHARED_SPEND_CAT) {
    const p = areas.find((a) => a.personal);
    if (p) return p;
  }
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
  /** entradas sem dono enquanto alguma renda cadastrada ainda não apareceu: podem ser ela, então não contam até o usuário dizer */
  unconfirmed: IncomeGroup[];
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
  // entrada sem dono com o valor exato de uma renda cadastrada que ainda não apareceu (e só uma tem esse valor): é ela
  for (const t of [...others]) {
    if (house.incomeKeys[t.key]) continue;
    const cands = house.incomes.filter((s) => s.amount > 0 && s.amount === -t.amount && !bySource.has(s.id));
    if (cands.length !== 1 || others.filter((x) => x.amount === t.amount && !house.incomeKeys[x.key]).length !== 1) continue;
    bySource.set(cands[0].id, [t]);
    others.splice(others.indexOf(t), 1);
  }
  // entrada anotada à mão ("+500 bônus") já é renda extra: quem digitou sabe o que é
  const isExtra = (t: TxView) => house.incomeKeys[t.key] === EXTRA_INCOME || (!house.incomeKeys[t.key] && t.id.startsWith('m:'));
  const confirmed = others.filter(isExtra);
  const loose = others.filter((t) => !isExtra(t));
  const typed = house.received[period] ?? {};
  const rows: IncomeRow[] = house.incomes.map((source) => {
    const txs = bySource.get(source.id) ?? [];
    const found = -sum(txs.map((t) => t.amount));
    const real = source.id in typed ? typed[source.id] : txs.length ? found : undefined;
    const status: IncomeStatus = source.id in typed ? 'digitado' : txs.length ? 'extrato' : 'previsto';
    return { source, personName: personName(data, source.person), planned: source.amount, real, value: real ?? source.amount, status, txs };
  });
  // uma entrada sem dono pode ser justamente a renda prevista que "não apareceu": não soma as duas.
  // Só espera (e pergunta) a que tem valor de salário: entre metade e 1,5× de uma renda que ainda não caiu.
  // Pix pequenos de outras pessoas contam como entrada, como quando não falta renda nenhuma.
  const waiting = rows.filter((r) => r.status === 'previsto' && r.planned > 0).map((r) => r.planned);
  const looseGroups = groupByKey(loose);
  const couldBeSalary = (g: IncomeGroup) => waiting.some((a) => g.value >= a * 0.5 && g.value <= a * 1.5);
  const unconfirmed = looseGroups.filter(couldBeSalary);
  const otherGroups = [...groupByKey(confirmed), ...looseGroups.filter((g) => !couldBeSalary(g))].sort((a, b) => b.value - a.value);
  const total = sum(rows.map((r) => r.value)) + sum(otherGroups.map((g) => g.value));
  return {
    rows,
    others: otherGroups,
    unconfirmed,
    outside: groupByKey(outside),
    total,
    planned: sum(house.incomes.map((s) => s.amount)),
    pending: sum(rows.filter((r) => r.status === 'previsto').map((r) => r.value)),
  };
}

// ---------------------------------------------------------------------------
// Fixo × variável e itens
// ---------------------------------------------------------------------------

export function fixedCats(house: Household): string[] {
  return house.fixedCats ?? DEFAULT_FIXED_CATS;
}

/** Gasto fixo: marcado no estabelecimento, assinatura detectada ou categoria fixa. */
/** O lançamento paga esta conta? Pela chave do estabelecimento ou pelo trecho da descrição. */
export function billMatches(bill: Bill, t: TxView): boolean {
  if (t.internal || !(t.type === 'compra' || t.type === 'encargo')) return false;
  if (bill.keys.includes(t.key)) return true;
  const m = norm(bill.match ?? '');
  return m.length >= 3 && norm(`${t.raw} ${t.desc}`).includes(m);
}

export function isFixed(house: Household, t: TxView, subs?: Record<string, boolean>): boolean {
  const k = house.fixedKeys?.[t.key];
  if (k !== undefined) return k;
  if (t.sub) return true;
  if ((house.bills ?? []).some((b) => billMatches(b, t))) return true;
  // desmarcado como assinatura pela pessoa: não vira fixo só pela categoria
  if (subs?.[t.key] === false) return false;
  return fixedCats(house).includes(t.category);
}

/** Item da área (carro, criança…) de um lançamento, ou undefined. */
export function itemOf(house: Household, area: string, t: TxView): string | undefined {
  const items = (house.items ?? []).filter((i) => i.area === area);
  if (!items.length) return undefined;
  const chosen = t.note?.item;
  if (chosen === NO_ITEM) return undefined;
  const id = chosen ?? house.itemKeys?.[t.key];
  return items.some((i) => i.id === id) ? id : undefined;
}

// ---------------------------------------------------------------------------
// Áreas
// ---------------------------------------------------------------------------

export type AreaLevel = 'ok' | 'warn' | 'over';

export interface AreaRow {
  area: Area;
  value: number;
  count: number;
  /** parte fixa do gasto da área */
  fixed: number;
  /** parte da renda do mês (0..1); undefined sem renda */
  ofIncome?: number;
  /** parte do gasto do mês (0..1) */
  ofSpend: number;
  cats: Bar[];
  /** gasto por item da área (só se a área tiver itens); "" = sem item */
  items: Bar[];
  level?: AreaLevel;
}

/** Lançamento de gasto com a área, a parte que é sua e se é fixo. */
export interface HouseTx {
  tx: TxView;
  area: string;
  /** sua parte (sem a parte de terceiros nos gastos divididos) */
  value: number;
  fixed: boolean;
  item?: string;
}

export interface HouseView {
  period: string;
  month: MonthView;
  income: HouseIncome;
  spend: number;
  fixed: number;
  variable: number;
  areas: AreaRow[];
  txs: HouseTx[];
  /** aplicações − resgates do mês (guardado pelo extrato) e lançamentos da reserva */
  saved: number;
  /** renda − gasto */
  left: number;
  /** renda − gasto − guardado */
  free: number;
  /** lançamentos que continuam “A classificar” (a parcela do carro reconhecida vai para Automóvel) */
  unclassified: number;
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

function addBar(list: Bar[], label: string, value: number): void {
  const b = list.find((x) => x.label === label);
  if (b) {
    b.value += value;
    b.count++;
  } else list.push({ label, value, count: 1 });
}

/** Guardado no mês: aplicações − resgates dos extratos (se ligado) + lançamentos da reserva. */
export function savedIn(data: AppData, period: string, m: MonthView): { auto: number; manual: number; total: number; txs: TxView[] } {
  const r = houseOf(data).reserve;
  const kinds = houseOf(data).transferKind ?? {};
  // aplicações do extrato + Pix para a caixinha de alguém da casa marcado como investimento
  const txs = r?.fromStatements === false ? [] : m.docs.flatMap((a) => a.txs).filter((t) => (t.type === 'investimento' || (t.internal && t.amount > 0 && kinds[t.id] === 'investimento')) && t.date.slice(0, 7) === period);
  const auto = sum(txs.map((t) => t.amount));
  const manual = sum((r?.entries ?? []).filter((e) => e.date.slice(0, 7) === period).map((e) => e.amount));
  return { auto, manual, total: auto + manual, txs };
}

export function houseView(data: AppData, period: string, rules: Rule[] = parseRules(data.rulesText).rules): HouseView {
  const house = houseOf(data);
  const m = monthView(data, period, rules);
  const income = houseIncome(data, period, m);
  const rows = new Map<string, AreaRow>(house.areas.map((a) => [a.id, { area: a, value: 0, count: 0, fixed: 0, ofSpend: 0, cats: [], items: [] }]));
  const txs: HouseTx[] = [];
  let unclassified = 0;
  for (const t0 of m.docs.flatMap((a) => a.spendTxs)) {
    if (NOT_SPEND.has(t0.category)) continue;
    const t = t0;
    if (t.category === UNCLASSIFIED) unclassified++;
    const value = t.amount - othersShare(t.amount, t.note);
    if (!value) continue;
    const area = areaOf(house.areas, t.category).id;
    const fixed = isFixed(house, t, data.subs);
    const item = itemOf(house, area, t);
    txs.push({ tx: t, area, value, fixed, ...(item ? { item } : {}) });
    const r = rows.get(area)!;
    r.value += value;
    r.count++;
    if (fixed) r.fixed += value;
    addBar(r.cats, t.category, value);
    if ((house.items ?? []).some((i) => i.area === area)) addBar(r.items, item ?? '', value);
  }
  const spend = sum(txs.map((t) => t.value));
  const fixed = sum(txs.filter((t) => t.fixed).map((t) => t.value));
  const areas = [...rows.values()].map((r) => {
    const ofIncome = income.total > 0 ? r.value / income.total : undefined;
    r.cats.sort((a, b) => b.value - a.value);
    r.items.sort((a, b) => b.value - a.value);
    return { ...r, ofIncome, ofSpend: spend ? r.value / spend : 0, level: areaLevel(ofIncome, r.area.target) };
  });
  const saved = savedIn(data, period, m).total;
  const left = income.total - spend;
  return { period, month: m, income, spend, fixed, variable: spend - fixed, areas, txs, saved, left, free: left - saved, unclassified };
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
