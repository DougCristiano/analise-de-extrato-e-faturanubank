// Fatura aberta: o Nubank só exporta OFX/CSV dela (o PDF sai quando fecha). Esses arquivos não dizem
// quando a fatura vence nem quem fez cada compra, e a fatura muda até fechar. Aqui o app completa o que
// dá pelo histórico e, quando o PDF chega e substitui o arquivo, as anotações seguem a mesma compra.
import type { Statement, TxNote } from './types.ts';

const pad2 = (n: number) => String(n).padStart(2, '0');

function addMonths(period: string, n: number): string {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
}

function monthsBetween(a: string, b: string): number {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

function mode<T>(xs: T[]): T | undefined {
  const c = new Map<T, number>();
  for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1);
  let best: T | undefined;
  let n = 0;
  for (const [k, v] of c) if (v > n) [best, n] = [k, v];
  return best;
}

/** Vencimento que falta (OFX/CSV sem data no nome): o mesmo dia e a mesma distância das outras faturas do banco. */
export function inferDueDate(existing: Statement[], st: Statement): string | undefined {
  if (st.kind !== 'fatura' || st.dueDate) return st.dueDate;
  const prev = existing.filter((s) => s.kind === 'fatura' && s.bank === st.bank && s.dueDate);
  if (!prev.length) return undefined;
  const day = mode(prev.map((s) => Number(s.dueDate!.slice(8, 10))))!;
  const gap = mode(prev.map((s) => monthsBetween(s.period, s.dueDate!.slice(0, 7))))!;
  const p = addMonths(st.period, gap);
  const [y, m] = p.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${p}-${pad2(Math.min(day, last))}`;
}

/**
 * Quem comprou (o OFX/CSV não diz): pelo histórico do PDF. Parcela de uma compra já vista vai para quem
 * fez a compra; estabelecimento que sempre foi da mesma pessoa vai para ela. O resto fica sem titular
 * (vale o dono da fatura). Devolve quantas compras ganharam titular.
 */
export function inferHolders(existing: Statement[], st: Statement): number {
  if (st.kind !== 'fatura' || st.txs.some((t) => t.holder)) return 0;
  const prev = existing.filter((s) => s.kind === 'fatura' && s.bank === st.bank && s.id !== st.id).flatMap((s) => s.txs.filter((t) => t.holder));
  if (!prev.length) return 0;
  const byKey = new Map<string, Set<string>>();
  for (const t of prev) {
    if (!byKey.has(t.key)) byKey.set(t.key, new Set());
    byKey.get(t.key)!.add(t.holder!);
  }
  let n = 0;
  for (const t of st.txs) {
    if (t.amount <= 0) continue;
    const inst = t.inst ? prev.find((p) => p.key === t.key && p.inst?.total === t.inst!.total && p.amount === t.amount) : undefined;
    const set = byKey.get(t.key);
    const holder = inst?.holder ?? (set?.size === 1 ? [...set][0] : undefined);
    if (holder) {
      t.holder = holder;
      n++;
    }
  }
  return n;
}

/** Fatura sem o resumo do PDF e que ainda não venceu: aberta (ou fechada sem o PDF), pode faltar compra. */
export function isOpenFatura(st: Statement, today: string): boolean {
  return st.kind === 'fatura' && st.summary.totalDue === undefined && st.source !== 'pdf' && !!st.dueDate && st.dueDate >= today;
}

/**
 * Ao trocar um documento por outro do mesmo período (fatura aberta → PDF fechado, ou OFX exportado de novo),
 * as anotações (pessoa, etiquetas, divisão…) vão para a mesma compra no documento novo: mesma data e valor,
 * desempate pelo estabelecimento. O id do lançamento é a posição no arquivo, que muda de um formato para outro.
 */
export function carryNotes(notes: Record<string, TxNote> | undefined, oldSt: Statement, newSt: Statement): Record<string, TxNote> | undefined {
  if (!notes) return notes;
  const moving = oldSt.txs.filter((t) => notes[t.id]);
  if (!moving.length) return notes;
  const out: Record<string, TxNote> = { ...notes };
  const saved = moving.map((t) => [t, notes[t.id]] as const);
  for (const [t] of saved) delete out[t.id];
  const used = new Set<string>();
  for (const [t, note] of saved) {
    const same = newSt.txs.filter((x) => !used.has(x.id) && x.amount === t.amount && x.date === t.date);
    const pick = same.find((x) => x.key === t.key) ?? (same.length === 1 ? same[0] : undefined) ?? newSt.txs.find((x) => !used.has(x.id) && x.amount === t.amount && x.key === t.key);
    if (!pick) continue;
    used.add(pick.id);
    out[pick.id] = note;
  }
  return out;
}
