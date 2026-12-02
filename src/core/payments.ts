import type { PayRole } from './types.ts';

export interface PaymentIn {
  id: string;
  date: string;
  /** valor pago, positivo, em centavos */
  amount: number;
}

export interface PaymentAlloc {
  id: string;
  date: string;
  amount: number;
  role: PayRole;
  /** parte que quitou a fatura anterior */
  toPrevious: number;
  /** parte que adiantou esta fatura */
  toCurrent: number;
}

export interface PaymentSplit {
  allocations: PaymentAlloc[];
  previousBalance?: number;
  /** quanto dos pagamentos foi para a fatura anterior */
  previousPaid: number;
  /** adiantamentos desta fatura */
  advances: number;
  /** saldo anterior que ficou sem pagar (negativo = crédito) */
  previousUnpaid?: number;
}

/**
 * Separa os pagamentos lançados na fatura entre "fatura anterior" e "adiantamento".
 * Regra: ordena por data; se algum pagamento tem exatamente o valor do saldo anterior,
 * é ele. Senão, os primeiros quitam o saldo anterior e o restante é adiantamento.
 * Um pagamento que cruza o limite é "misto".
 */
export function splitPayments(payments: PaymentIn[], previousBalance: number | undefined): PaymentSplit {
  const sorted = payments
    .map((p, i) => ({ ...p, amount: Math.abs(p.amount), i }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.i - b.i));

  if (previousBalance === undefined) {
    return {
      allocations: sorted.map((p) => ({ id: p.id, date: p.date, amount: p.amount, role: 'indefinido', toPrevious: 0, toCurrent: 0 })),
      previousPaid: 0,
      advances: 0,
    };
  }

  const allocations: PaymentAlloc[] = [];
  let remaining = Math.max(0, previousBalance);
  const exact = previousBalance > 0 ? sorted.find((p) => p.amount === previousBalance) : undefined;
  if (exact) remaining = 0;
  for (const p of sorted) {
    if (exact) {
      allocations.push(
        p === exact
          ? { id: p.id, date: p.date, amount: p.amount, role: 'anterior', toPrevious: p.amount, toCurrent: 0 }
          : { id: p.id, date: p.date, amount: p.amount, role: 'adiantamento', toPrevious: 0, toCurrent: p.amount },
      );
      continue;
    }
    if (remaining <= 0) {
      allocations.push({ id: p.id, date: p.date, amount: p.amount, role: 'adiantamento', toPrevious: 0, toCurrent: p.amount });
    } else if (p.amount <= remaining) {
      remaining -= p.amount;
      allocations.push({ id: p.id, date: p.date, amount: p.amount, role: 'anterior', toPrevious: p.amount, toCurrent: 0 });
    } else {
      const prev = remaining;
      remaining = 0;
      allocations.push({ id: p.id, date: p.date, amount: p.amount, role: 'misto', toPrevious: prev, toCurrent: p.amount - prev });
    }
  }
  const previousPaid = allocations.reduce((a, p) => a + p.toPrevious, 0);
  const advances = allocations.reduce((a, p) => a + p.toCurrent, 0);
  return {
    allocations,
    previousBalance,
    previousPaid,
    advances,
    previousUnpaid: previousBalance - previousPaid,
  };
}

/** a pagar = gasto do período − adiantamentos + saldo anterior não pago */
export function amountDue(spend: number, split: PaymentSplit): number | undefined {
  if (split.previousUnpaid === undefined) return undefined;
  return spend - split.advances + split.previousUnpaid;
}
