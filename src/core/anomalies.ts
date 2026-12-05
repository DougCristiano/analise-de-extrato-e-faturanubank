// Gastos fora do padrão no mês: categorias bem acima da média, gasto novo,
// assinatura que ficou mais cara e compra grande em estabelecimento novo.
import type { AppData, Rule } from './types.ts';
import { parseRules, UNCLASSIFIED } from './categories.ts';
import { NOT_BUDGETABLE } from './budgets.ts';
import { baseline, monthView } from './month.ts';
import { addMonths } from './text.ts';
import { brl, monthLabel, pct, plural } from './format.ts';

export type AnomalyKind = 'categoria' | 'novo' | 'assinatura' | 'compra';

export interface Anomaly {
  kind: AnomalyKind;
  text: string;
  /** quanto passou do normal, em centavos (para ordenar) */
  excess: number;
  category?: string;
  /** nome do estabelecimento/serviço citado no texto (para anonimizar) */
  subject?: string;
  subjectKey?: string;
}

/** Categoria acima de 30% da média e pelo menos R$ 50 a mais. */
export const CAT_RATIO = 1.3;
export const CAT_MIN = 5000;
/** Compra a partir de R$ 300 num estabelecimento nunca visto. */
export const BIG_PURCHASE = 30000;

export function anomalies(data: AppData, period: string, rules: Rule[] = parseRules(data.rulesText).rules): Anomaly[] {
  const cur = monthView(data, period, rules);
  const base = baseline(data, period, 3, rules);
  if (!base.periods.length) return [];
  const out: Anomaly[] = [];
  const n = base.periods.length;
  const avgLabel = n === 1 ? monthLabel(base.periods[0]) : `a média de ${plural(n, 'mês', 'meses')}`;

  for (const b of cur.byCategory) {
    if (NOT_BUDGETABLE.has(b.label) || b.label === UNCLASSIFIED || b.value <= 0) continue;
    const avg = base.byCategory.get(b.label) ?? 0;
    if (avg > 0 && b.value >= avg * CAT_RATIO && b.value - avg >= CAT_MIN) {
      out.push({
        kind: 'categoria',
        category: b.label,
        excess: b.value - avg,
        text: `${b.label}: ${brl(b.value)}, ${pct(b.value - avg, avg)} acima de ${avgLabel} (${brl(avg)}).`,
      });
    } else if (avg === 0 && n >= 2 && b.value >= 2 * CAT_MIN) {
      out.push({
        kind: 'novo',
        category: b.label,
        excess: b.value,
        text: `Gasto novo em ${b.label}: ${brl(b.value)} (não aparecia nos ${plural(n, 'mês anterior', 'meses anteriores')}).`,
      });
    }
  }

  // Assinatura mais cara que no mês anterior
  const prevPeriod = addMonths(period, -1);
  if (data.statements.some((s) => s.period === prevPeriod)) {
    const prev = monthView(data, prevPeriod, rules);
    const prevSubs = new Map(prev.docs.flatMap((a) => a.subscriptions).map((s) => [s.key, s]));
    for (const s of cur.docs.flatMap((a) => a.subscriptions)) {
      const p = prevSubs.get(s.key);
      if (!p || s.count !== 1 || p.count !== 1) continue;
      if (s.value > p.value * 1.05 && s.value - p.value >= 100) {
        out.push({
          kind: 'assinatura',
          subject: s.desc,
          subjectKey: s.key,
          excess: s.value - p.value,
          text: `${s.desc} ficou mais cara: ${brl(p.value)} → ${brl(s.value)} (+${pct(s.value - p.value, p.value)}).`,
        });
      }
    }
  }

  // Compra grande em estabelecimento nunca visto antes (precisa de 2+ meses de histórico)
  if (n < 2) return out.sort((a, b) => b.excess - a.excess);
  const seen = new Set(data.statements.filter((s) => s.period < period).flatMap((s) => s.txs.map((t) => t.key)));
  const big = cur.docs
    .flatMap((a) => a.spendTxs)
    .filter((t) => t.type === 'compra' && (!t.inst || t.inst.n === 1) && t.amount >= BIG_PURCHASE && !seen.has(t.key))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3);
  for (const t of big) {
    const total = t.inst ? ` (${t.inst.total}× — cerca de ${brl(t.amount * t.inst.total)} no total)` : '';
    out.push({ kind: 'compra', category: t.category, subject: t.desc, subjectKey: t.key, excess: t.amount, text: `Compra grande em estabelecimento novo: ${t.desc}, ${brl(t.amount)}${total}.` });
  }

  return out.sort((a, b) => b.excess - a.excess);
}
