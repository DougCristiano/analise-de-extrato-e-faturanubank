// Fechamento do mês: um retrato dos números no dia em que a casa deu o mês por encerrado.
// Depois de fechado, a tela mostra o retrato; se um documento atrasado mudar os números, o app avisa.
import type { AppData, MonthClose, Rule } from './types.ts';
import { parseRules } from './categories.ts';
import { houseOf } from './house.ts';
import { planView } from './houseplan.ts';
import { bufferView, splitView } from './split.ts';
import { sum } from './text.ts';

/** Os números do mês agora (o que o fechamento guardaria hoje). */
export function closeSnapshot(data: AppData, period: string, today: string, rules: Rule[] = parseRules(data.rulesText).rules, pending = 0): MonthClose {
  const sv = splitView(data, period, rules);
  const p = planView(data, period, today, rules);
  const lines = sv.lines.filter((l) => l.area && (l.pct || l.real));
  const save = sv.lines.find((l) => l.id === 'guardar');
  const buf = bufferView(data, period, rules);
  return {
    at: today,
    income: p.income.total || sv.income,
    planned: sum(lines.map((l) => (l.pct ? l.total : 0))),
    spent: sum(lines.map((l) => l.real ?? 0)),
    saved: p.saved,
    ...(save?.pct ? { saveGoal: save.total } : {}),
    areas: lines.map((l) => ({ id: l.id, name: l.name, planned: l.pct ? l.total : 0, real: l.real ?? 0 })),
    ...(buf ? { bufferLeft: buf.left, buffer: buf.choice } : {}),
    ...(pending ? { pending } : {}),
  };
}

export function closedOf(data: AppData, period: string): MonthClose | undefined {
  return houseOf(data).closed?.[period];
}

/** O que mudou desde o fechamento (diferenças de pelo menos R$ 1). */
export function closeChanges(saved: MonthClose, now: MonthClose): { label: string; before: number; after: number }[] {
  const out: { label: string; before: number; after: number }[] = [];
  const add = (label: string, before: number, after: number) => {
    if (Math.abs(after - before) >= 100) out.push({ label, before, after });
  };
  add('Renda', saved.income, now.income);
  add('Gasto nas áreas', saved.spent, now.spent);
  add('Investimento', saved.saved, now.saved);
  return out;
}
