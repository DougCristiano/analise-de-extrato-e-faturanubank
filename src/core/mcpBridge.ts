// Ponte com o conector MCP: o resumo que o Claude Desktop pode ver e a importação
// dos gastos que ele anotou. Puro (sem DOM, sem Tauri) para poder ser testado.
import type { AppData, ManualTx } from './types.ts';
import { buildContext, LEVEL_INFO, Pseudonyms, type PrivacyLevel } from './aiContext.ts';
import { categorize, INCOME_CAT, parseRules, UNCLASSIFIED } from './categories.ts';
import { monthPeriods } from './month.ts';
import { monthLabel } from './format.ts';
import { manualToTx, METHODS } from './planning.ts';
import { norm } from './text.ts';

export interface Snapshot {
  app: 'raio-x-da-fatura';
  version: 1;
  updatedAt: string;
  level: PrivacyLevel;
  levelLabel: string;
  categories: string[];
  months: { period: string; label: string; context: string }[];
}

export function knownCategories(data: AppData): string[] {
  const set = new Set<string>();
  for (const r of parseRules(data.rulesText).rules) set.add(r.category);
  for (const v of Object.values(data.overrides)) set.add(v);
  for (const m of data.manual ?? []) set.add(m.category);
  set.delete(UNCLASSIFIED);
  return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Resumo de até `n` meses, no nível de privacidade escolhido (pseudônimos iguais em todos os meses). */
export function buildSnapshot(data: AppData, level: PrivacyLevel, now: Date, n = 6): Snapshot {
  const rules = parseRules(data.rulesText).rules;
  const pseudo = new Pseudonyms();
  const months = monthPeriods(data)
    .slice(0, n)
    .map((p) => ({ period: p, label: monthLabel(p), context: buildContext(data, p, level, pseudo, rules).text }));
  return {
    app: 'raio-x-da-fatura',
    version: 1,
    updatedAt: now.toLocaleString('pt-BR'),
    level,
    levelLabel: LEVEL_INFO[level].label,
    categories: knownCategories(data),
    months,
  };
}

/** Converte uma linha da caixa de entrada em lançamento manual (ou null se inválida/repetida). */
export function inboxToManual(line: string, data: AppData, today: string): ManualTx | null {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
  if (!o || typeof o !== 'object') return null;
  const id = o.id;
  const amount = o.amount;
  const desc = typeof o.desc === 'string' ? o.desc.trim().slice(0, 120) : '';
  if (typeof id !== 'string' || !/^m:mcp[0-9a-z]{1,40}$/.test(id)) return null;
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 100_000_000) return null;
  if (!desc || (data.manual ?? []).some((m) => m.id === id)) return null;
  const date = typeof o.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : today;
  const method = typeof o.method === 'string' ? METHODS.find((m) => norm(m) === norm(o.method as string)) : undefined;
  let category: string;
  if (amount < 0) category = INCOME_CAT;
  else {
    const asked = typeof o.category === 'string' ? norm(o.category) : '';
    category =
      knownCategories(data).find((c) => norm(c) === asked) ??
      categorize(manualToTx({ id, date, desc, amount, category: '', createdAt: '' }), { rules: parseRules(data.rulesText).rules, overrides: data.overrides });
  }
  const created = typeof o.createdAt === 'number' ? new Date(o.createdAt).toISOString() : new Date().toISOString();
  return { id, date, desc, amount, category, createdAt: created, ...(method ? { method } : {}) };
}
