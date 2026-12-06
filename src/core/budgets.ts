// Orçamento mensal por categoria (limites em centavos).
import { INTERNAL_CAT } from './people.ts';
import type { Bar } from './analysis.ts';
import { INCOME_CAT, INVEST_CAT, PAYMENT_CAT, REFUND_CAT, UNCLASSIFIED } from './categories.ts';

export type BudgetLevel = 'ok' | 'warn' | 'over';

export interface BudgetRow {
  category: string;
  limit: number;
  spent: number;
  /** gasto / limite (0..∞) */
  ratio: number;
  level: BudgetLevel;
  left: number;
  avg?: number;
}

export interface BudgetStatus {
  rows: BudgetRow[];
  limit: number;
  spent: number;
  /** gasto do mês em categorias sem orçamento */
  unbudgeted: Bar[];
  over: BudgetRow[];
  warn: BudgetRow[];
}

/** Categorias que não fazem sentido orçar (não são gasto de consumo). */
export const NOT_BUDGETABLE = new Set([PAYMENT_CAT, INVEST_CAT, INCOME_CAT, REFUND_CAT, INTERNAL_CAT]);

/** A partir de quanto do limite a categoria fica em alerta. */
export const WARN_AT = 0.8;

export function levelOf(spent: number, limit: number): BudgetLevel {
  if (spent > limit) return 'over';
  if (spent >= limit * WARN_AT) return 'warn';
  return 'ok';
}

export function budgetStatus(budgets: Record<string, number>, byCategory: Bar[], avg?: Map<string, number>): BudgetStatus {
  const spentOf = new Map(byCategory.map((b) => [b.label, b.value]));
  const rows: BudgetRow[] = Object.entries(budgets)
    .filter(([, limit]) => limit > 0)
    .map(([category, limit]) => {
      const spent = Math.max(0, spentOf.get(category) ?? 0);
      return { category, limit, spent, ratio: spent / limit, level: levelOf(spent, limit), left: limit - spent, avg: avg?.get(category) };
    })
    .sort((a, b) => b.ratio - a.ratio || b.limit - a.limit);
  const unbudgeted = byCategory.filter((b) => b.value > 0 && !(b.label in budgets) && !NOT_BUDGETABLE.has(b.label));
  return {
    rows,
    limit: rows.reduce((s, r) => s + r.limit, 0),
    spent: rows.reduce((s, r) => s + r.spent, 0),
    unbudgeted,
    over: rows.filter((r) => r.level === 'over'),
    warn: rows.filter((r) => r.level === 'warn'),
  };
}

/** Sugestão de limite: a média arredondada para cima em múltiplos de R$ 10. */
export function suggestBudgets(avg: Map<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [cat, v] of avg) {
    if (v <= 0 || NOT_BUDGETABLE.has(cat) || cat === UNCLASSIFIED) continue;
    out[cat] = Math.ceil(v / 1000) * 1000;
  }
  return out;
}
