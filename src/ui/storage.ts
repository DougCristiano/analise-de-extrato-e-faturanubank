import type { AppData, Area, Goal, Household, IncomeSource, ManualTx, Person, Statement, TxNote } from '../core/types.ts';
import { emptyData } from '../core/analysis.ts';
import { fixRules } from '../core/categories.ts';
import { defaultAreas, OTHER_AREA, OUT_OF_INCOME } from '../core/house.ts';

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
      ...(isInt(a.target) && a.target > 0 && a.target <= 100 ? { target: a.target } : {}),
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
    }));
  const incomeIds = new Set(incomes.map((s) => s.id));
  const incomeKeys = Object.fromEntries(
    Object.entries(h.incomeKeys && typeof h.incomeKeys === 'object' ? h.incomeKeys : {}).filter(([, v]) => v === OUT_OF_INCOME || (typeof v === 'string' && incomeIds.has(v))),
  ) as Record<string, string>;
  const received: Record<string, Record<string, number>> = {};
  for (const [period, m] of Object.entries(h.received && typeof h.received === 'object' ? h.received : {})) {
    if (!/^\d{4}-\d{2}$/.test(period) || !m || typeof m !== 'object') continue;
    const row = Object.fromEntries(Object.entries(m).filter(([id, v]) => incomeIds.has(id) && isInt(v) && v >= 0));
    if (Object.keys(row).length) received[period] = row as Record<string, number>;
  }
  return { areas, incomes, incomeKeys, received };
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
