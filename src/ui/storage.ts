import type { Allowance, AppData, Area, AreaItem, Bill, ExtraIncome, Goal, Household, IncomeSource, ManualTx, MonthClose, Person, ReserveEntry, Statement, TxNote } from '../core/types.ts';
import { emptyData } from '../core/analysis.ts';
import { fixRules } from '../core/categories.ts';
import { defaultAreas, EXTRA_INCOME, OTHER_AREA, OUT_OF_INCOME } from '../core/house.ts';
import { parseFilter, PRESETS } from '../core/explore.ts';
import type { Car, CarCost, CarLoan, CarOneOff } from '../core/types.ts';

const KEY = 'raiox:data:v1';
const PREFS = 'raiox:prefs:v1';

export interface Prefs {
  selectedId?: string;
  tab?: string;
  month?: string;
}

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** Valida e normaliza um objeto vindo do localStorage ou de um backup. */
export function sanitize(raw: unknown): AppData {
  const base = emptyData();
  if (!raw || typeof raw !== 'object') return base;
  const o = raw as Partial<AppData>;
  if (Array.isArray(o.statements)) {
    base.statements = o.statements.filter(
      (s): s is Statement => !!s && typeof s === 'object' && typeof s.id === 'string' && Array.isArray(s.txs) && typeof s.period === 'string',
    );
  }
  if (typeof o.rulesText === 'string' && o.rulesText.trim()) base.rulesText = fixRules(o.rulesText);
  const strMap = (m: unknown) =>
    Object.fromEntries(Object.entries(m && typeof m === 'object' ? m : {}).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  const boolMap = (m: unknown) =>
    Object.fromEntries(Object.entries(m && typeof m === 'object' ? m : {}).filter(([, v]) => typeof v === 'boolean')) as Record<string, boolean>;
  base.overrides = strMap(o.overrides);
  base.subs = boolMap(o.subs);
  base.budgets = Object.fromEntries(
    Object.entries(o.budgets && typeof o.budgets === 'object' ? o.budgets : {}).filter(
      ([, v]) => typeof v === 'number' && Number.isInteger(v) && v > 0,
    ),
  );
  const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  base.manual = (Array.isArray(o.manual) ? o.manual : [])
    .filter((m): m is ManualTx => !!m && typeof m === 'object' && typeof m.id === 'string' && isDate(m.date) && isInt(m.amount) && m.amount !== 0)
    .map((m) => ({
      id: m.id,
      date: m.date,
      desc: str(m.desc, 120) || 'Lançamento',
      amount: m.amount,
      category: str(m.category, 80) || 'A classificar',
      createdAt: str(m.createdAt, 40),
      ...(m.method ? { method: str(m.method, 40) } : {}),
      ...(m.noMatch ? { noMatch: true } : {}),
    }));
  base.notes = {};
  for (const [id, n] of Object.entries(o.notes && typeof o.notes === 'object' ? o.notes : {})) {
    if (!n || typeof n !== 'object') continue;
    const x = n as TxNote;
    const out: TxNote = {};
    if (Array.isArray(x.tags)) {
      const tags = x.tags.filter((t): t is string => typeof t === 'string' && !!t.trim()).map((t) => t.slice(0, 40));
      if (tags.length) out.tags = tags;
    }
    if (typeof x.note === 'string' && x.note.trim()) out.note = x.note.slice(0, 500);
    if (typeof x.category === 'string' && x.category) out.category = x.category.slice(0, 80);
    if (x.split && typeof x.split === 'object' && isInt(x.split.mine) && x.split.mine >= 0 && typeof x.split.with === 'string' && x.split.with.trim()) {
      out.split = { mine: x.split.mine, with: x.split.with.slice(0, 60), ...(x.split.settled ? { settled: true } : {}) };
    }
    if (typeof x.person === 'string' && x.person) out.person = x.person.slice(0, 40);
    if (typeof x.item === 'string' && x.item) out.item = x.item.slice(0, 40);
    if (x.scope === 'casa' || x.scope === 'pessoal') out.scope = x.scope;
    if (Object.keys(out).length) base.notes[id] = out;
  }
  base.goals = (Array.isArray(o.goals) ? o.goals : [])
    .filter((g): g is Goal => !!g && typeof g === 'object' && typeof g.id === 'string' && isInt(g.target) && g.target > 0)
    .map((g) => ({
      id: g.id,
      name: str(g.name, 80) || 'Meta',
      target: g.target,
      createdAt: str(g.createdAt, 40),
      ...(typeof g.deadline === 'string' && /^\d{4}-\d{2}$/.test(g.deadline) ? { deadline: g.deadline } : {}),
      deposits: (Array.isArray(g.deposits) ? g.deposits : []).filter((d) => d && isDate(d.date) && isInt(d.amount) && d.amount !== 0),
    }));
  const strList = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().slice(0, max)).slice(0, 20) : []);
  base.people = (Array.isArray(o.people) ? o.people : [])
    .filter((p): p is Person => !!p && typeof p === 'object' && typeof p.id === 'string' && typeof p.name === 'string' && !!p.name.trim())
    .map((p) => ({ id: p.id, name: p.name.trim().slice(0, 60), aliases: strList(p.aliases, 80), cards: strList(p.cards, 8) }));
  const ids = new Set(base.people.map((p) => p.id));
  base.owners = Object.fromEntries(Object.entries(o.owners && typeof o.owners === 'object' ? o.owners : {}).filter(([, v]) => typeof v === 'string' && ids.has(v)));
  if (o.house && typeof o.house === 'object') base.house = sanitizeHouse(o.house, ids);
  const saved = (Array.isArray(o.savedFilters) ? o.savedFilters : [])
    .filter((x) => !!x && typeof x === 'object' && typeof x.id === 'string' && typeof x.name === 'string' && !!x.name.trim())
    .map((x) => ({
      id: x.id.slice(0, 40),
      name: x.name.trim().slice(0, 60),
      filter: parseFilter(x.filter) as Record<string, string | number>,
      ...(typeof x.preset === 'string' && PRESETS.some(([k]) => k === x.preset) ? { preset: x.preset } : {}),
    }))
    .slice(0, 50);
  if (saved.length) base.savedFilters = saved;
  const cars = sanitizeCars(o.cars).filter((c) => !c.kind);
  if (cars.length) base.cars = cars;
  const tracks = sanitizeCars(o.tracks).map((c) => ({ ...c, kind: 'track' as const }));
  if (tracks.length) base.tracks = tracks;
  const hidden = Array.isArray(o.hiddenTabs) ? [...new Set(o.hiddenTabs.filter((t): t is string => typeof t === 'string' && /^[a-z]{2,20}$/.test(t)))].slice(0, 30) : [];
  if (hidden.length) base.hiddenTabs = hidden;
  return base;
}

function sanitizeHouse(raw: object, people: Set<string>): Household {
  const h = raw as Partial<Household>;
  const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
  const seen = new Set<string>();
  const areas: Area[] = (Array.isArray(h.areas) ? h.areas : [])
    .filter((a): a is Area => !!a && typeof a === 'object' && typeof a.id === 'string' && !!a.id && typeof a.name === 'string')
    .filter((a) => !seen.has(a.id) && !!seen.add(a.id))
    .map((a) => ({
      id: a.id.slice(0, 40),
      name: a.name.trim().slice(0, 60) || 'Área',
      categories: [...new Set((Array.isArray(a.categories) ? a.categories : []).filter((c): c is string => typeof c === 'string' && !!c).map((c) => c.slice(0, 80)))],
      ...(typeof a.target === 'number' && a.target > 0 && a.target <= 100 ? { target: Math.round(a.target) } : {}),
      ...(a.personal === true ? { personal: true } : {}),
    }));
  // "Outros" sempre existe: recebe as categorias sem área
  if (!areas.some((a) => a.id === OTHER_AREA)) areas.push(defaultAreas().find((a) => a.id === OTHER_AREA)!);
  const incomes: IncomeSource[] = (Array.isArray(h.incomes) ? h.incomes : [])
    .filter((s): s is IncomeSource => !!s && typeof s === 'object' && typeof s.id === 'string' && typeof s.person === 'string' && people.has(s.person) && isInt(s.amount) && s.amount >= 0)
    .map((s) => ({
      id: s.id.slice(0, 40),
      person: s.person,
      name: (typeof s.name === 'string' ? s.name.trim().slice(0, 60) : '') || 'Renda',
      amount: s.amount,
      ...(isInt(s.day) && s.day >= 1 && s.day <= 31 ? { day: s.day } : {}),
      ...(s.dayRule === 'util' || s.dayRule === 'ultimo' ? { dayRule: s.dayRule } : {}),
    }));
  const incomeIds = new Set(incomes.map((s) => s.id));
  const incomeKeys = Object.fromEntries(
    Object.entries(h.incomeKeys && typeof h.incomeKeys === 'object' ? h.incomeKeys : {}).filter(([, v]) => v === OUT_OF_INCOME || v === EXTRA_INCOME || (typeof v === 'string' && incomeIds.has(v))),
  ) as Record<string, string>;
  const received: Record<string, Record<string, number>> = {};
  for (const [period, m] of Object.entries(h.received && typeof h.received === 'object' ? h.received : {})) {
    if (!/^\d{4}-\d{2}$/.test(period) || !m || typeof m !== 'object') continue;
    const row = Object.fromEntries(Object.entries(m).filter(([id, v]) => incomeIds.has(id) && isInt(v) && v >= 0));
    if (Object.keys(row).length) received[period] = row as Record<string, number>;
  }
  const out: Household = { areas, incomes, incomeKeys, received };
  const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  if (Array.isArray(h.personalCats)) out.personalCats = [...new Set(h.personalCats.filter((c): c is string => typeof c === 'string' && !!c).map((c) => c.slice(0, 80)))];
  if (Array.isArray(h.houseAccounts)) {
    const ha = [...new Set(h.houseAccounts.filter((c): c is string => typeof c === 'string' && people.has(c)))];
    if (ha.length) out.houseAccounts = ha;
  }
  if (Array.isArray(h.fixedCats)) out.fixedCats = [...new Set(h.fixedCats.filter((c): c is string => typeof c === 'string' && !!c).map((c) => c.slice(0, 80)))];
  const fixedKeys = Object.fromEntries(Object.entries(obj(h.fixedKeys)).filter(([, v]) => typeof v === 'boolean')) as Record<string, boolean>;
  if (Object.keys(fixedKeys).length) out.fixedKeys = fixedKeys;
  const bills: Bill[] = (Array.isArray(h.bills) ? h.bills : [])
    .filter((b): b is Bill => !!b && typeof b === 'object' && typeof b.id === 'string' && isInt(b.amount) && b.amount >= 0)
    .map((b) => ({
      id: b.id.slice(0, 40),
      name: str(b.name, 60) || 'Conta',
      amount: b.amount,
      keys: [...new Set((Array.isArray(b.keys) ? b.keys : []).filter((k): k is string => typeof k === 'string' && !!k).map((k) => k.slice(0, 120)))].slice(0, 20),
      ...(isInt(b.day) && b.day >= 1 && b.day <= 31 ? { day: b.day } : {}),
      ...(b.dayRule === 'util' || b.dayRule === 'ultimo' ? { dayRule: b.dayRule } : {}),
      ...(str(b.match, 80) ? { match: str(b.match, 80) } : {}),
      ...(str(b.car, 40) ? { car: str(b.car, 40) } : {}),
      ...(typeof b.from === 'string' && /^\d{4}-\d{2}$/.test(b.from) ? { from: b.from } : {}),
      ...(typeof b.until === 'string' && /^\d{4}-\d{2}$/.test(b.until) ? { until: b.until } : {}),
      ...(typeof b.created === 'string' && /^\d{4}-\d{2}$/.test(b.created) ? { created: b.created } : {}),
      ...(typeof b.payer === 'string' && people.has(b.payer) ? { payer: b.payer } : {}),
      ...(b.onCard === true ? { onCard: true } : {}),
      ...(b.variable === true ? { variable: true } : {}),
    }));
  if (bills.length) out.bills = bills;
  const billIds = new Set(bills.map((b) => b.id));
  const billPaid: Record<string, Record<string, boolean>> = {};
  for (const [period, m] of Object.entries(obj(h.billPaid))) {
    if (!/^\d{4}-\d{2}$/.test(period)) continue;
    const row = Object.fromEntries(Object.entries(obj(m)).filter(([id, v]) => (billIds.has(id) || (id.startsWith('card:') && id.length <= 120)) && typeof v === 'boolean'));
    if (Object.keys(row).length) billPaid[period] = row as Record<string, boolean>;
  }
  if (Object.keys(billPaid).length) out.billPaid = billPaid;
  const areaIds = new Set(areas.map((a) => a.id));
  const allowances: Allowance[] = (Array.isArray(h.allowances) ? h.allowances : [])
    .filter((a): a is Allowance => !!a && typeof a === 'object' && typeof a.id === 'string' && typeof a.person === 'string' && people.has(a.person) && isInt(a.amount) && a.amount >= 0)
    .map((a) => ({ id: a.id.slice(0, 40), person: a.person, amount: a.amount, areas: (Array.isArray(a.areas) ? a.areas : []).filter((x): x is string => typeof x === 'string' && areaIds.has(x)) }));
  if (allowances.length) out.allowances = allowances;
  if (typeof h.saveTarget === 'number' && h.saveTarget > 0 && h.saveTarget <= 100) out.saveTarget = Math.round(h.saveTarget);
  {
    const bc = Object.fromEntries(Object.entries(obj(h.bufferChoice)).filter(([k, v]) => /^\d{4}-\d{2}$/.test(k) && v === 'acumular')) as Record<string, 'acumular'>;
    if (Object.keys(bc).length) out.bufferChoice = bc;
    const tk = Object.fromEntries(Object.entries(obj(h.transferKind)).filter(([k, v]) => k.length <= 200 && (v === 'investimento' || v === 'deposito'))) as Record<string, 'investimento' | 'deposito'>;
    if (Object.keys(tk).length) out.transferKind = tk;
    if (h.investWhen === 'fim') out.investWhen = 'fim';
    const sd = Object.fromEntries(
      Object.entries(obj(h.salaryDone))
        .filter(([k, v]) => /^\d{4}-\d{2}$/.test(k) && Array.isArray(v))
        .map(([k, v]) => [k, [...new Set((v as unknown[]).filter((x): x is string => typeof x === 'string' && x.length <= 80))].slice(0, 20)])
        .filter(([, v]) => (v as string[]).length),
    ) as Record<string, string[]>;
    if (Object.keys(sd).length) out.salaryDone = sd;
    const bn = obj(h.balanceNow) as { date?: unknown; value?: unknown };
    if (typeof bn.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(bn.date) && isInt(bn.value)) out.balanceNow = { date: bn.date, value: bn.value as number };
    const ex = (Array.isArray(h.extras) ? h.extras : [])
      .filter((e): e is ExtraIncome => !!e && typeof e === 'object' && typeof e.id === 'string' && typeof e.person === 'string' && people.has(e.person) && isInt(e.amount) && e.amount > 0 && typeof e.period === 'string' && /^\d{4}-\d{2}$/.test(e.period) && ['dividir', 'investir', 'pessoal'].includes(e.use))
      .map((e) => ({ id: e.id.slice(0, 40), person: e.person, name: String(e.name ?? '').slice(0, 60) || 'Extra', amount: e.amount, period: e.period, use: e.use }));
    if (ex.length) out.extras = ex;
  }
  {
    // meses fechados: só números inteiros (centavos) e textos curtos
    const cl: Record<string, MonthClose> = {};
    for (const [k, v] of Object.entries(obj(h.closed)).slice(-240)) {
      const c = obj(v) as Record<string, unknown>;
      if (!/^\d{4}-\d{2}$/.test(k) || typeof c.at !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(c.at)) continue;
      if (![c.income, c.planned, c.spent, c.saved].every(isInt)) continue;
      const areas = (Array.isArray(c.areas) ? c.areas : [])
        .map((a) => obj(a) as Record<string, unknown>)
        .filter((a) => typeof a.id === 'string' && isInt(a.planned) && isInt(a.real))
        .slice(0, 40)
        .map((a) => ({ id: String(a.id).slice(0, 40), name: String(a.name ?? '').slice(0, 60), planned: a.planned as number, real: a.real as number }));
      cl[k] = {
        at: c.at,
        income: c.income as number,
        planned: c.planned as number,
        spent: c.spent as number,
        saved: c.saved as number,
        ...(isInt(c.saveGoal) ? { saveGoal: c.saveGoal as number } : {}),
        areas,
        ...(isInt(c.bufferLeft) ? { bufferLeft: c.bufferLeft as number } : {}),
        ...(c.buffer === 'investir' || c.buffer === 'acumular' ? { buffer: c.buffer } : {}),
        ...(isInt(c.pending) && (c.pending as number) > 0 ? { pending: Math.min(99, c.pending as number) } : {}),
      };
    }
    if (Object.keys(cl).length) out.closed = cl;
  }
  if (Array.isArray(h.notBills)) {
    const nb = [...new Set(h.notBills.filter((x): x is string => typeof x === 'string' && x.length <= 200))].slice(0, 500);
    if (nb.length) out.notBills = nb;
  }
  if (Array.isArray(h.personalOnCard)) {
    const oc = [...new Set(h.personalOnCard.filter((c): c is string => typeof c === 'string' && people.has(c)))];
    if (oc.length) out.personalOnCard = oc;
  }
  if (isInt(h.cardExtra) && h.cardExtra > 0) out.cardExtra = h.cardExtra;
  if (h.reserve && typeof h.reserve === 'object') {
    const r = h.reserve;
    out.reserve = {
      initial: isInt(r.initial) ? r.initial : 0,
      fromStatements: r.fromStatements !== false,
      entries: (Array.isArray(r.entries) ? r.entries : [])
        .filter((e): e is ReserveEntry => !!e && typeof e === 'object' && typeof e.id === 'string' && isDate(e.date) && isInt(e.amount) && e.amount !== 0)
        .map((e) => ({ id: e.id.slice(0, 40), date: e.date, amount: e.amount, ...(str(e.note, 120) ? { note: str(e.note, 120) } : {}) })),
      ...(isInt(r.goal) && r.goal > 0 ? { goal: r.goal } : {}),
    };
  }
  const items: AreaItem[] = (Array.isArray(h.items) ? h.items : [])
    .filter((i): i is AreaItem => !!i && typeof i === 'object' && typeof i.id === 'string' && typeof i.area === 'string' && areaIds.has(i.area) && !!str(i.name, 60))
    .map((i) => ({ id: i.id.slice(0, 40), area: i.area, name: str(i.name, 60) }));
  if (items.length) out.items = items;
  const itemIds = new Set(items.map((i) => i.id));
  const itemKeys = Object.fromEntries(Object.entries(obj(h.itemKeys)).filter(([, v]) => typeof v === 'string' && itemIds.has(v))) as Record<string, string>;
  if (Object.keys(itemKeys).length) out.itemKeys = itemKeys;
  return out;
}

export function loadData(): AppData {
  const s = safeGet(KEY);
  if (!s) return emptyData();
  try {
    return sanitize(JSON.parse(s));
  } catch {
    return emptyData();
  }
}

export function saveData(d: AppData): boolean {
  return safeSet(KEY, JSON.stringify(d));
}

export function loadPrefs(): Prefs {
  try {
    return JSON.parse(safeGet(PREFS) ?? '{}') as Prefs;
  } catch {
    return {};
  }
}

export function savePrefs(p: Prefs): void {
  safeSet(PREFS, JSON.stringify(p));
}

export function getTheme(): 'light' | 'dark' | null {
  const t = safeGet('raiox:theme');
  return t === 'light' || t === 'dark' ? t : null;
}

export function setTheme(t: 'light' | 'dark'): void {
  safeSet('raiox:theme', t);
}

export function backupJson(d: AppData): string {
  return JSON.stringify({ app: 'raio-x-da-fatura', exportedAt: new Date().toISOString(), ...d }, null, 2);
}

// ----- Meu carro -----
const isCents = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1e12;
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isMonth = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}$/.test(v);
const str = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

export function sanitizeCars(raw: unknown): Car[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  return raw
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object' && typeof c.id === 'string' && !!c.id)
    .filter((c) => !ids.has(c.id as string) && !!ids.add(c.id as string))
    .slice(0, 10)
    .map((c): Car => {
      const costIds = new Set<string>();
      const costs: CarCost[] = (Array.isArray(c.costs) ? c.costs : [])
        .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof x.id === 'string' && !!x.id && !costIds.has(x.id) && !!costIds.add(x.id))
        .slice(0, 30)
        .map((x) => ({
          id: (x.id as string).slice(0, 40),
          name: str(x.name, 60) || 'Custo',
          every: typeof x.every === 'number' && Number.isInteger(x.every) && x.every >= 1 && x.every <= 120 ? x.every : 1,
          cats: [...new Set((Array.isArray(x.cats) ? x.cats : []).filter((k): k is string => typeof k === 'string' && !!k).map((k) => k.slice(0, 80)))],
          ...(isCents(x.amount) ? { amount: x.amount } : {}),
          ...(isCents(x.min) ? { min: x.min } : {}),
          ...(isCents(x.max) ? { max: x.max } : {}),
          ...(typeof x.pct === 'number' && x.pct > 0 && x.pct <= 100 ? { pct: Math.round(x.pct * 100) / 100 } : {}),
          ...(isMonth(x.start) ? { start: x.start } : {}),
          ...(typeof x.afterPickup === 'number' && Number.isInteger(x.afterPickup) && x.afterPickup >= 0 && x.afterPickup <= 240 ? { afterPickup: x.afterPickup } : {}),
          ...(typeof x.splits === 'number' && Number.isInteger(x.splits) && x.splits >= 1 && x.splits <= 12 ? { splits: x.splits } : {}),
          ...(str(x.match, 120) ? { match: str(x.match, 120) } : {}),
          ...(str(x.who, 60) ? { who: str(x.who, 60) } : {}),
        }));
      const oneOffs: CarOneOff[] = (Array.isArray(c.oneOffs) ? c.oneOffs : [])
        .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof x.id === 'string' && isCents(x.amount))
        .slice(0, 50)
        .map((x) => ({ id: (x.id as string).slice(0, 40), name: str(x.name, 60) || 'Gasto', amount: x.amount as number, ...(isDay(x.date) ? { date: x.date } : {}) }));
      const l = c.loan as Record<string, unknown> | undefined;
      const loan: CarLoan | undefined =
        l && typeof l === 'object' && (isCents(l.amount) || isDay(l.first) || str(l.match, 120))
          ? {
              amount: isCents(l.amount) ? l.amount : 0,
              // sem o número de parcelas (ainda não sabido) fica 0
              count: typeof l.count === 'number' && Number.isInteger(l.count) && l.count >= 1 && l.count <= 120 ? l.count : 0,
              ...(isDay(l.first) ? { first: l.first } : {}),
              ...(str(l.match, 120) ? { match: str(l.match, 120) } : {}),
            }
          : undefined;
      const valid = new Set(['parcela', 'outros', ...costs.map((x) => x.id)]);
      const actual: Record<string, Record<string, number>> = {};
      for (const [p, m] of Object.entries(c.actual && typeof c.actual === 'object' ? (c.actual as Record<string, unknown>) : {})) {
        if (!isMonth(p) || !m || typeof m !== 'object') continue;
        const row = Object.fromEntries(Object.entries(m as Record<string, unknown>).filter(([k, v]) => valid.has(k) && isCents(v))) as Record<string, number>;
        if (Object.keys(row).length) actual[p] = row;
      }
      return {
        id: (c.id as string).slice(0, 40),
        name: str(c.name, 60) || 'Carro',
        costs,
        oneOffs,
        ...(str(c.model, 120) ? { model: str(c.model, 120) } : {}),
        ...(isCents(c.price) ? { price: c.price } : {}),
        ...(isDay(c.pickup) ? { pickup: c.pickup } : {}),
        ...(isMonth(c.created) ? { created: c.created } : {}),
        ...(typeof c.warrantyYears === 'number' && Number.isInteger(c.warrantyYears) && c.warrantyYears >= 0 && c.warrantyYears <= 20 ? { warrantyYears: c.warrantyYears } : {}),
        ...(loan ? { loan } : {}),
        ...(Object.keys(actual).length ? { actual } : {}),
        ...(isCents(c.reserveMin) ? { reserveMin: c.reserveMin } : {}),
        ...(isCents(c.reserveMax) ? { reserveMax: c.reserveMax } : {}),
        ...(c.kind === 'track' ? { kind: 'track' as const } : {}),
        ...(Array.isArray(c.otherCats) ? { otherCats: [...new Set(c.otherCats.filter((k): k is string => typeof k === 'string' && !!k.trim()).map((k) => k.trim().slice(0, 80)))].slice(0, 20) } : {}),
        ...(str(c.otherMatch, 120) ? { otherMatch: str(c.otherMatch, 120) } : {}),
        ...(Array.isArray(c.members) && c.members.some((k) => typeof k === 'string' && k.trim()) ? { members: [...new Set(c.members.filter((k): k is string => typeof k === 'string' && !!k.trim()).map((k) => k.trim().slice(0, 60)))].slice(0, 20) } : {}),
      };
    });
}
