// Metas de economia: quanto já foi guardado, quanto falta e quanto guardar por mês.
import type { Goal } from './types.ts';
import { addMonths, sum } from './text.ts';

export interface GoalStatus {
  goal: Goal;
  saved: number;
  left: number;
  ratio: number;
  done: boolean;
  /** meses até o prazo, contando o mês atual (só com prazo) */
  monthsLeft?: number;
  /** quanto guardar por mês para chegar no prazo */
  perMonth?: number;
  late: boolean;
  /** guardado no mês de referência */
  thisMonth: number;
}

function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

/** `period` = mês de referência AAAA-MM (normalmente o mês atual). */
export function goalStatus(goal: Goal, period: string): GoalStatus {
  const saved = sum(goal.deposits.map((d) => d.amount));
  const left = Math.max(0, goal.target - saved);
  const done = saved >= goal.target;
  const thisMonth = sum(goal.deposits.filter((d) => d.date.slice(0, 7) === period).map((d) => d.amount));
  const st: GoalStatus = { goal, saved, left, ratio: goal.target ? saved / goal.target : 0, done, late: false, thisMonth };
  if (goal.deadline && !done) {
    const n = monthsBetween(period, goal.deadline) + 1;
    if (n <= 0) st.late = true;
    st.monthsLeft = Math.max(0, n);
    st.perMonth = Math.ceil(left / Math.max(1, n));
  }
  return st;
}

/** Soma do que as metas pedem por mês (só metas com prazo e não concluídas). */
export function goalsMonthly(goals: Goal[], period: string): number {
  return sum(goals.map((g) => goalStatus(g, period).perMonth ?? 0));
}

/** Mês em que a meta termina guardando `perMonth` a partir de `period`. */
export function finishPeriod(left: number, perMonth: number, period: string): string | undefined {
  if (perMonth <= 0) return undefined;
  return addMonths(period, Math.max(0, Math.ceil(left / perMonth) - 1));
}
