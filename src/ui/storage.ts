import type { AppData, Statement } from '../core/types.ts';
import { emptyData } from '../core/analysis.ts';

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
  if (typeof o.rulesText === 'string' && o.rulesText.trim()) base.rulesText = o.rulesText;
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
  return base;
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
