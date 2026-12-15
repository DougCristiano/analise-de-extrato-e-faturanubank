// Meu carro: financiamento, custos previstos (IPVA, seguro, revisão…) e o real de cada mês, vindo dos
// documentos importados ou digitado. É registro e projeção: nada de juros; tudo pode ser preenchido depois.
import type { AppData, Car, CarCost, Rule } from './types.ts';
import { parseRules } from './categories.ts';
import { houseView, type HouseTx } from './house.ts';
import { monthPeriods } from './month.ts';
import { addMonths, norm, sum } from './text.ts';

export const LOAN_ID = 'parcela';
export const OTHER_ID = 'outros';
/** categorias que contam como gasto do carro mesmo sem custo previsto (pedágio, estacionamento, lavagem…) */
export const CAR_CATS = ['Automóvel', 'Combustível'];

/** Diferença em meses entre dois AAAA-MM (b − a). */
export function monthDiff(a: string, b: string): number {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

/** Carro novo com os custos de sempre, sem valores: o usuário preenche quando souber. */
export function newCar(id: string, name: string, created?: string): Car {
  return {
    id,
    name,
    ...(created ? { created } : {}),
    warrantyYears: 3,
    costs: [
      { id: 'ipva', name: 'IPVA', pct: 4, every: 12, splits: 1, cats: ['Automóvel'], match: 'ipva' },
      { id: 'seguro', name: 'Seguro', every: 1, cats: ['Seguros'] },
      { id: 'combustivel', name: 'Combustível', every: 1, cats: ['Combustível'] },
      { id: 'revisao', name: 'Revisão', every: 12, afterPickup: 12, cats: [], match: 'revisao' },
      { id: 'licenciamento', name: 'Licenciamento', every: 12, cats: ['Automóvel'], match: 'licenciamento|detran' },
    ],
    oneOffs: [],
  };
}

const pickupMonth = (car: Car) => car.pickup?.slice(0, 7);

/** Mês em que o carro passa a custar: retirada, 1ª parcela ou, sem elas, o mês do cadastro. */
export function beginMonth(car: Car): string | undefined {
  return [pickupMonth(car), car.loan?.first?.slice(0, 7)].filter((x): x is string => !!x).sort()[0] ?? car.created;
}

/** Meses em que a parcela do financiamento vale: da 1ª (ou do início do carro) até a última, se souber o número. */
export function loanRange(car: Car): { from?: string; until?: string } {
  const l = car.loan;
  if (!l) return {};
  const from = l.first?.slice(0, 7) ?? beginMonth(car);
  return { ...(from ? { from } : {}), ...(l.first && l.count ? { until: addMonths(l.first.slice(0, 7), l.count - 1) } : {}) };
}

/** Valor de uma ocorrência do custo (undefined = ainda sem valor). */
export function costAmount(car: Car, c: CarCost): number | undefined {
  // o valor fixo digitado vence a % do preço
  if (c.amount !== undefined) return c.amount;
  if (c.pct && car.price) return Math.round((car.price * c.pct) / 100);
  if (c.min !== undefined && c.max !== undefined) return Math.round((c.min + c.max) / 2);
  return c.min ?? c.max;
}

/** Primeiro mês do custo (dado ou calculado pela retirada). */
export function costStart(car: Car, c: CarCost): string | undefined {
  if (c.start) return c.start;
  const pm = pickupMonth(car);
  return c.afterPickup !== undefined && pm ? addMonths(pm, c.afterPickup) : undefined;
}

export interface Planned {
  value: number;
  /** sem mês definido: valor dividido por mês, como reserva */
  provision?: boolean;
  /** cota k de n (IPVA em 3x) */
  part?: [number, number];
}

/** Previsto do custo no mês. */
export function costPlanned(car: Car, c: CarCost, p: string): Planned | undefined {
  const amount = costAmount(car, c);
  if (!amount) return undefined;
  const begin = beginMonth(car);
  if (begin && p < begin) return undefined;
  const every = Math.max(1, c.every);
  if (every === 1) return { value: amount };
  const start = costStart(car, c);
  if (!start) return { value: Math.round(amount / every), provision: true };
  const d = monthDiff(start, p);
  if (d < 0) return undefined;
  const k = d % every;
  const n = Math.min(Math.max(1, c.splits ?? 1), every);
  if (k >= n) return undefined;
  const base = Math.floor(amount / n);
  return { value: k === n - 1 ? amount - base * (n - 1) : base, ...(n > 1 ? { part: [k + 1, n] as [number, number] } : {}) };
}

/** Parcela do financiamento no mês: número dela (se há data da 1ª) e valor. */
export function loanPlanned(car: Car, p: string): (Planned & { n?: number }) | undefined {
  const l = car.loan;
  if (!l?.amount) return undefined;
  if (!l.first) {
    const begin = beginMonth(car);
    if (begin && (p < begin || (l.count > 0 && monthDiff(begin, p) >= l.count))) return undefined;
    return { value: l.amount, provision: true };
  }
  const n = monthDiff(l.first.slice(0, 7), p) + 1;
  return n >= 1 && (!l.count || n <= l.count) ? { value: l.amount, n } : undefined;
}

function matches(text: string, pattern: string | undefined): boolean {
  if (!pattern?.trim()) return false;
  const t = norm(text);
  return pattern
    .split('|')
    .map((x) => norm(x).trim())
    .filter(Boolean)
    .some((w) => t.includes(w));
}

const txText = (h: HouseTx) => `${h.tx.desc} ${h.tx.raw} ${h.tx.note?.note ?? ''}`;

/** Separa os gastos do mês entre parcela, cada custo e "outros do carro". */
export function assignTxs(car: Car, txs: HouseTx[]): Map<string, HouseTx[]> {
  const out = new Map<string, HouseTx[]>();
  const push = (id: string, h: HouseTx) => out.set(id, [...(out.get(id) ?? []), h]);
  const withMatch = car.costs.filter((c) => c.match?.trim());
  const byCat = car.costs.filter((c) => !c.match?.trim());
  for (const h of txs) {
    const text = txText(h);
    const cat = h.tx.category;
    if (car.loan && matches(text, car.loan.match)) push(LOAN_ID, h);
    else {
      const c = withMatch.find((x) => matches(text, x.match) && (!x.cats.length || x.cats.includes(cat))) ?? byCat.find((x) => x.cats.includes(cat));
      if (c) push(c.id, h);
      else if ((car.otherCats ?? (car.kind ? [] : CAR_CATS)).includes(cat) || matches(text, car.otherMatch)) push(OTHER_ID, h);
    }
  }
  return out;
}

export interface CarRow {
  id: string;
  name: string;
  planned?: Planned;
  /** real do mês (undefined = mês sem documentos e nada digitado) */
  real?: number;
  /** real automático (documentos) */
  auto?: number;
  /** valor digitado à mão */
  manual?: number;
  txs: HouseTx[];
  /** número da parcela */
  n?: number;
}

export interface CarMonth {
  period: string;
  hasData: boolean;
  rows: CarRow[];
  planned: number;
  real: number;
  /** soma do previsto só das linhas que têm real (para comparar mês em andamento) */
  plannedWithReal: number;
}

export function carMonth(data: AppData, car: Car, p: string, rules: Rule[] = parseRules(data.rulesText).rules, have = new Set(monthPeriods(data))): CarMonth {
  const begin = beginMonth(car);
  // antes do carro existir, gastos com posto/oficina não são deste carro
  const hasData = have.has(p) && (!begin || p >= begin);
  const groups = hasData ? assignTxs(car, houseView(data, p, rules).txs) : new Map<string, HouseTx[]>();
  const manual = car.actual?.[p] ?? {};
  const row = (id: string, name: string, planned: Planned | undefined, n?: number): CarRow => {
    const txs = groups.get(id) ?? [];
    const auto = hasData ? sum(txs.map((t) => t.value)) : undefined;
    const m = manual[id];
    return { id, name, ...(planned ? { planned } : {}), ...(auto !== undefined ? { auto } : {}), ...(m !== undefined ? { manual: m } : {}), real: m ?? auto, txs, ...(n ? { n } : {}) };
  };
  const rows: CarRow[] = [];
  if (car.loan) {
    const lp = loanPlanned(car, p);
    rows.push(row(LOAN_ID, 'Parcela do financiamento', lp, lp?.n));
  }
  for (const c of car.costs) rows.push(row(c.id, c.name, costPlanned(car, c, p)));
  rows.push(row(OTHER_ID, car.kind ? 'Outros' : 'Outros do carro (pedágio, estacionamento, oficina…)', undefined));
  const shown = rows.filter((r) => r.planned || r.real || r.manual !== undefined || r.id !== OTHER_ID);
  return {
    period: p,
    hasData,
    rows: shown,
    planned: sum(shown.map((r) => r.planned?.value ?? 0)),
    real: sum(shown.map((r) => r.real ?? 0)),
    plannedWithReal: sum(shown.filter((r) => r.real !== undefined).map((r) => r.planned?.value ?? 0)),
  };
}

/** Primeiro mês em que o carro passa a custar (retirada, 1ª parcela ou gasto único). */
export function carStart(car: Car): string | undefined {
  const c = [beginMonth(car), ...car.oneOffs.map((o) => o.date?.slice(0, 7))].filter((x): x is string => !!x).sort();
  return c[0];
}

export interface LoanStatus {
  count: number;
  amount: number;
  /** parcelas com pagamento registrado (extrato ou digitado) */
  paid: number;
  remaining: number;
  /** falta pagar (parcelas restantes × valor) */
  left: number;
  /** parcela do mês de hoje (se há data da 1ª) */
  current?: number;
  /** parcelas vencidas sem pagamento registrado (só meses com documentos) */
  missing: string[];
  lastMonth?: string;
}

export function loanStatus(data: AppData, car: Car, today: string, rules: Rule[] = parseRules(data.rulesText).rules, have = new Set(monthPeriods(data))): LoanStatus | undefined {
  const l = car.loan;
  if (!l?.amount || !l.count) return undefined;
  const tm = today.slice(0, 7);
  // meses em que pode haver parcela: da 1ª até hoje; sem data, todos os meses com documentos ou digitados
  let months: string[];
  if (l.first) {
    const fm = l.first.slice(0, 7);
    const last = addMonths(fm, l.count - 1);
    months = [];
    for (let p = fm; p <= tm && p <= last; p = addMonths(p, 1)) months.push(p);
  } else months = [...new Set([...have, ...Object.keys(car.actual ?? {})])].filter((p) => p <= tm).sort();
  let paid = 0;
  const missing: string[] = [];
  for (const p of months) {
    const r = carMonth(data, car, p, rules, have).rows.find((x) => x.id === LOAN_ID);
    if ((r?.real ?? 0) > 0) paid += Math.max(1, Math.round((r!.real ?? 0) / l.amount));
    else if (l.first && have.has(p) && (p < tm || today.slice(8) > l.first.slice(8))) missing.push(p);
  }
  paid = Math.min(paid, l.count);
  const current = l.first ? monthDiff(l.first.slice(0, 7), tm) + 1 : undefined;
  return {
    count: l.count,
    amount: l.amount,
    paid,
    remaining: l.count - paid,
    left: (l.count - paid) * l.amount,
    ...(current !== undefined && current >= 1 && current <= l.count ? { current } : {}),
    missing,
    ...(l.first ? { lastMonth: addMonths(l.first.slice(0, 7), l.count - 1) } : {}),
  };
}

export interface Warranty {
  end: string; // AAAA-MM-DD
  monthsLeft: number;
  /** parcelas que vencem depois do fim da garantia */
  loanAfter: number;
  /** meses de financiamento depois da garantia: de / até */
  afterFrom?: string;
  afterTo?: string;
}

export function warranty(car: Car, today: string): Warranty | undefined {
  if (!car.pickup || !car.warrantyYears) return undefined;
  const [y, m, d] = car.pickup.split('-');
  const end = `${+y + car.warrantyYears}-${m}-${d}`;
  const monthsLeft = Math.max(0, monthDiff(today.slice(0, 7), end.slice(0, 7)));
  let loanAfter = 0;
  let afterFrom: string | undefined;
  let afterTo: string | undefined;
  if (car.loan?.first) {
    const fm = car.loan.first.slice(0, 7);
    for (let n = 0; n < car.loan.count; n++) {
      const p = addMonths(fm, n);
      if (p >= end.slice(0, 7)) {
        loanAfter++;
        afterFrom ??= p;
        afterTo = p;
      }
    }
  }
  return { end, monthsLeft, loanAfter, ...(afterFrom ? { afterFrom, afterTo } : {}) };
}

export interface UpcomingItem {
  period: string;
  name: string;
  value?: number;
  kind: 'custo' | 'fim-parcelas' | 'fim-garantia';
}

/** Próximos vencimentos (IPVA, revisão, licenciamento, última parcela, fim da garantia). */
export function upcoming(car: Car, today: string, months = 12): UpcomingItem[] {
  const tm = today.slice(0, 7);
  const out: UpcomingItem[] = [];
  for (let i = 0; i < months; i++) {
    const p = addMonths(tm, i);
    for (const c of car.costs) {
      if (Math.max(1, c.every) === 1) continue;
      const pl = costPlanned(car, c, p);
      if (pl && !pl.provision) out.push({ period: p, name: pl.part ? `${c.name} (cota ${pl.part[0]}/${pl.part[1]})` : c.name, value: pl.value, kind: 'custo' });
    }
  }
  const l = car.loan;
  if (l && !l.first && l.amount) out.push({ period: tm, name: `Parcela (todo mês; falta a data da 1ª para saber a última)`, value: l.amount, kind: 'custo' });
  if (l?.first && l.amount) {
    const first = l.first.slice(0, 7);
    const next = first > tm ? first : addMonths(tm, 1);
    const n = monthDiff(first, next) + 1;
    if (n >= 1 && (!l.count || n <= l.count)) out.push({ period: next, name: l.count ? `Parcela ${n}/${l.count} (e todo mês até a ${l.count}ª)` : `Parcela ${n} (todo mês; falta o número de parcelas para saber a última)`, value: l.amount, kind: 'custo' });
  }
  if (l?.first && l.count) {
    const last = addMonths(l.first.slice(0, 7), l.count - 1);
    if (last >= tm) out.push({ period: last, name: `Última parcela (${l.count}ª)`, value: l.amount, kind: 'fim-parcelas' });
  }
  const w = warranty(car, today);
  if (w && w.end.slice(0, 7) >= tm) out.push({ period: w.end.slice(0, 7), name: 'Fim da garantia de fábrica', kind: 'fim-garantia' });
  return out.sort((a, b) => (a.period < b.period ? -1 : a.period > b.period ? 1 : 0));
}

/** Custos sem valor ou sem mês (para avisar o que falta preencher). */
export function missingInfo(car: Car): string[] {
  const out: string[] = [];
  if (car.loan && !car.loan.first) out.push('data da 1ª parcela');
  if (car.loan && !car.loan.count) out.push('número de parcelas');
  if (!car.pickup && !car.kind) out.push('data de retirada (garantia e revisões)');
  for (const c of car.costs) {
    if (costAmount(car, c) === undefined) out.push(`valor de ${c.name}`);
    else if (Math.max(1, c.every) > 1 && !costStart(car, c)) out.push(`mês de ${c.name}`);
  }
  return out;
}

export interface CarSpan {
  months: CarMonth[];
  planned: number;
  real: number;
  /** real só dos meses com documentos ou digitados */
  monthsWithReal: number;
}

/** Vários meses seguidos (ano, projeção ou acumulado). */
export function carSpan(data: AppData, car: Car, from: string, to: string, rules: Rule[] = parseRules(data.rulesText).rules): CarSpan {
  const have = new Set(monthPeriods(data));
  const months: CarMonth[] = [];
  for (let p = from; p <= to; p = addMonths(p, 1)) months.push(carMonth(data, car, p, rules, have));
  const withReal = months.filter((m) => m.hasData || Object.keys(car.actual?.[m.period] ?? {}).length);
  return { months, planned: sum(months.map((m) => m.planned)), real: sum(withReal.map((m) => m.real)), monthsWithReal: withReal.length };
}

/** Acumulado desde o início do carro até o mês de hoje (+ gastos únicos). */
export function carAccum(data: AppData, car: Car, today: string, rules?: Rule[]): { from?: string; span?: CarSpan; oneOffs: number } {
  // numa aba, “acompanhar desde” vale também para os gastos únicos
  const begin = beginMonth(car);
  const ones = car.kind && begin ? car.oneOffs.filter((o) => !o.date || o.date.slice(0, 7) >= begin) : car.oneOffs;
  const oneOffs = sum(ones.map((o) => o.amount));
  const from = car.kind ? begin : carStart(car);
  const tm = today.slice(0, 7);
  if (!from || from > tm) return { oneOffs, ...(from ? { from } : {}) };
  return { from, span: carSpan(data, car, from, tm, rules), oneOffs };
}

const LOAN_HINTS: [RegExp, string][] = [
  [/\bbanco (volkswagen|toyota|honda|gm|fiat|rci|psa|stellantis|bmw|mercedes[- ]benz|hyundai|yamaha)\b/, ''],
  [/\bbv financeira\b|\bbanco votorantim\b/, 'bv financeira'],
  [/\baymore\b/, 'aymore'],
  [/\b(financiamento|financ) (de )?(veiculo|auto|carro)\b/, ''],
];

export interface LoanCandidate {
  /** trecho para reconhecer o pagamento (ex.: "banco volkswagen") */
  match: string;
  /** descrição como aparece no extrato */
  desc: string;
  /** valor do pagamento mais recente (centavos) */
  amount: number;
  /** data do pagamento mais recente */
  date: string;
  /** em quantos meses apareceu */
  months: number;
}

/** Pagamentos que parecem parcela de financiamento de carro (para sugerir ao cadastrar o carro). */
export function loanCandidates(data: AppData): LoanCandidate[] {
  const out = new Map<string, LoanCandidate & { periods: Set<string> }>();
  for (const st of data.statements)
    for (const t of st.txs) {
      if (t.amount <= 0) continue;
      const d = norm(t.desc || t.raw).toLowerCase();
      for (const [re, fixed] of LOAN_HINTS) {
        const m = re.exec(d);
        if (!m) continue;
        const match = fixed || m[0];
        const c = out.get(match) ?? { match, desc: t.desc, amount: t.amount, date: t.date, months: 0, periods: new Set<string>() };
        c.periods.add(t.date.slice(0, 7));
        if (t.date >= c.date) Object.assign(c, { desc: t.desc, amount: t.amount, date: t.date });
        out.set(match, c);
        break;
      }
    }
  return [...out.values()].map(({ periods, ...c }) => ({ ...c, months: periods.size })).sort((a, b) => b.months - a.months || (a.date < b.date ? 1 : -1));
}

/** Modelos de aba personalizada. */
export const TRACK_TEMPLATES: Record<string, { label: string; hint: string; name: string; otherCats: string[]; costs: CarCost[] }> = {
  pets: {
    label: 'Animais de estimação',
    hint: 'ração, banho e tosa, veterinário, vacinas, vermífugo e antipulgas',
    name: 'Cachorros',
    otherCats: ['Pets e veterinário'],
    costs: [
      { id: 'racao', name: 'Ração', every: 1, cats: [], match: 'racao|ração' },
      { id: 'banho', name: 'Banho e tosa', every: 1, cats: [], match: 'banho|tosa' },
      { id: 'vet', name: 'Veterinário', every: 1, cats: [], match: 'veterin|clinica vet|hospital vet' },
      { id: 'vacina', name: 'Vacinas', every: 12, cats: [], match: 'vacina' },
      { id: 'vermifugo', name: 'Vermífugo', every: 3, cats: [], match: 'vermifug' },
      { id: 'antipulgas', name: 'Antipulgas', every: 3, cats: [], match: 'antipulga|bravecto|nexgard|simparic|credeli' },
    ],
  },
  blank: { label: 'Em branco', hint: 'você cria os custos', name: 'Nova aba', otherCats: [], costs: [] },
};

/** Aba personalizada nova a partir de um modelo. Acompanha desde `since` (AAAA-MM). */
export function newTrack(id: string, template: string, since?: string, name?: string): Car {
  const t = TRACK_TEMPLATES[template] ?? TRACK_TEMPLATES.blank;
  return {
    id,
    name: (name?.trim() || t.name).slice(0, 60),
    kind: 'track',
    ...(since ? { created: since } : {}),
    costs: t.costs.map((c) => ({ ...c, cats: [...c.cats] })),
    oneOffs: [],
    otherCats: [...t.otherCats],
  };
}

/** Previsto e real do mês separados por membro (custos sem membro ficam em "Geral"). */
export function byMember(car: Car, m: CarMonth): { who: string; planned: number; real: number }[] {
  if (!car.members?.length) return [];
  const whoOf = new Map(car.costs.map((c) => [c.id, c.who && car.members!.includes(c.who) ? c.who : '']));
  const out = new Map<string, { who: string; planned: number; real: number }>();
  for (const r of m.rows) {
    const w = whoOf.get(r.id) ?? '';
    const o = out.get(w) ?? { who: w, planned: 0, real: 0 };
    o.planned += r.planned?.value ?? 0;
    o.real += r.real ?? 0;
    out.set(w, o);
  }
  return [...car.members.map((w) => out.get(w) ?? { who: w, planned: 0, real: 0 }), ...(out.has('') ? [out.get('')!] : [])];
}

/** Carro com parcela e sem texto que a reconheça: procura nos documentos um pagamento de financiamento do mesmo valor e liga. */
export function autoLinkLoans(data: AppData): string[] {
  const linked: string[] = [];
  const cands = loanCandidates(data);
  for (const car of data.cars ?? []) {
    const l = car.loan;
    if (!l?.amount || l.match) continue;
    const c = cands.find((x) => Math.abs(x.amount - l.amount) <= Math.max(100, l.amount * 0.02));
    if (!c) continue;
    l.match = c.match;
    for (const b of data.house?.bills ?? []) if (b.car === car.id && !b.match) b.match = c.match;
    linked.push(`${car.name}: ${c.desc}`);
  }
  return linked;
}
