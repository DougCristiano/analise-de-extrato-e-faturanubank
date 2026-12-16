import type { DocKind, Statement, Tx, TxType } from './types.ts';
import { cleanDescription, merchantKey, norm, normalizeSymbols, splitInstallment, periodOf } from './text.ts';

export interface RawTx {
  date: string;
  raw: string;
  /** centavos já na convenção do núcleo (positivo = gasto) */
  amount: number;
  holder?: string;
  card?: string;
  /** dica vinda da seção do PDF (ex.: seção "Pagamentos") */
  paymentSection?: boolean;
}

const RE_PAYMENT = /^(pagamento|pgto|pag\.? fatura|pagto)\b|pagamento (recebido|em|da fatura|efetuado|online|de fatura)|^credito de pagamento/;
const RE_REFUND = /\b(estorno|reembolso|devolucao|cancelamento|chargeback|credito de|desconto)\b/;
const RE_CHARGE = /\b(iof|juros|multa|encargos?|anuidade|tarifa|mora|rotativo)\b/;

export function isPaymentDesc(raw: string): boolean {
  return RE_PAYMENT.test(norm(raw));
}

/** Tipo de lançamento na fatura do cartão. */
export function faturaType(raw: string, amount: number, paymentSection = false): TxType {
  const n = norm(raw);
  if (paymentSection || (RE_PAYMENT.test(n) && amount < 0)) return 'pagamento';
  if (RE_REFUND.test(n) && amount <= 0) return 'estorno';
  if (amount < 0) return 'estorno';
  if (RE_CHARGE.test(n)) return 'encargo';
  return 'compra';
}

const RE_INVEST = /\b(aplicacao|resgate|rdb|cdb|lci|lca|tesouro|caixinha|investimento|dinheiro guardado|dinheiro resgatado|guardado|porquinho|poupanca)\b/;
const RE_CARD_BILL = /pagamento de fatura|pagamento fatura|pgto fatura|fatura do cartao|nu pagamentos.*fatura|pagamento cartao de credito/;

/** Tipo de lançamento no extrato da conta. amount: positivo = saída. */
export function extratoType(raw: string, amount: number): TxType {
  const n = norm(raw);
  if (RE_CARD_BILL.test(n)) return 'fatura';
  if (RE_INVEST.test(n)) return 'investimento';
  if (amount < 0) {
    if (RE_REFUND.test(n)) return 'estorno';
    return 'receita';
  }
  if (RE_CHARGE.test(n)) return 'encargo';
  return 'compra';
}

const EXTRATO_PREFIX =
  /^(compra no debito|compra no credito|transferencia (?:enviada|recebida)(?: pelo pix)?|pix (?:enviado|recebido)|pagamento de boleto(?: efetuado)?|pagamento (?:efetuado|de conta)|reembolso recebido(?: pelo pix)?|debito automatico|deposito recebido)\s*-\s*(.+)$/;

/** Extrai o nome do estabelecimento de 'Estorno de "Loja"'. */
export function refundTarget(raw: string): string | undefined {
  const s = normalizeSymbols(raw);
  const q = /["“”'«]([^"“”'»]+)["“”'»]/.exec(s);
  if (q && /estorno|reembolso|devolu|cancel/i.test(s)) return q[1].trim();
  const m = /^(?:estorno|reembolso|devolu[cç][aã]o|cancelamento)\s*(?:de|da|do|-|:)?\s*(.+)$/i.exec(s.trim());
  if (m && m[1].trim().length > 1) return m[1].trim();
  return undefined;
}

export function buildTx(id: string, r: RawTx, kind: DocKind): Tx {
  const rawClean = normalizeSymbols(r.raw).replace(/\s+/g, ' ').trim();
  const { inst } = splitInstallment(rawClean);
  const type = kind === 'fatura' ? faturaType(rawClean, r.amount, r.paymentSection) : extratoType(rawClean, r.amount);
  // No extrato, a chave vem da contraparte ("Compra no débito - LOJA" -> "loja")
  const counterpart = kind === 'extrato' ? EXTRATO_PREFIX.exec(norm(rawClean)) : null;
  const tx: Tx = {
    id,
    date: r.date,
    desc: counterpart ? cleanDescription(rawClean.slice(rawClean.length - counterpart[2].length)) : cleanDescription(rawClean),
    raw: r.raw,
    key: counterpart ? merchantKey(counterpart[2]) : merchantKey(rawClean),
    amount: r.amount,
    type,
  };
  if (r.holder) tx.holder = r.holder;
  if (r.card) tx.card = r.card;
  if (inst && (type === 'compra' || type === 'encargo' || type === 'estorno')) tx.inst = inst;
  if (type === 'estorno' && !counterpart) {
    const target = refundTarget(rawClean);
    if (target) tx.refundOf = target;
  }
  return tx;
}

/** Mês de referência de uma fatura sem data de fechamento: o mês da compra mais recente (sem parcelas). */
export function inferPeriod(txs: Tx[]): string {
  const dates = txs.filter((t) => t.type === 'compra' && !t.inst).map((t) => t.date);
  const all = dates.length ? dates : txs.map((t) => t.date);
  all.sort();
  return all.length ? periodOf(all[all.length - 1]) : new Date().toISOString().slice(0, 7);
}

export function statementId(s: Pick<Statement, 'kind' | 'bank' | 'period' | 'startDate' | 'endDate'>): string {
  if (s.kind === 'extrato') return `extrato-${s.bank}-${s.startDate ?? s.period}-${s.endDate ?? s.period}`;
  return `fatura-${s.bank}-${s.period}`;
}

export function dateRange(txs: Tx[]): { startDate?: string; endDate?: string } {
  const d = txs.map((t) => t.date).sort();
  return d.length ? { startDate: d[0], endDate: d[d.length - 1] } : {};
}

/**
 * Onde entra um documento importado. O id é "banco + mês" (ou o período do extrato), então a fatura de outra
 * pessoa (outra conta) no mesmo mês teria o mesmo id e apagaria a primeira. Se os lançamentos quase não se
 * repetem, é outra conta: ganha um id próprio (~2, ~3…). Se a maior parte se repete, é o mesmo documento
 * atualizado (ex.: fatura aberta exportada de novo) e substitui o anterior.
 */
export function placeStatement(existing: Statement[], st: Statement): { st: Statement; replaces?: string } {
  // data e valor (a descrição muda um pouco entre PDF, CSV e OFX do mesmo documento)
  const sig = (t: Tx) => `${t.date}|${t.amount}`;
  const mine = new Set(st.txs.map(sig));
  const same = existing.filter((s) => s.id === st.id || s.id.startsWith(`${st.id}~`));
  for (const s of same) {
    const theirs = s.txs.map(sig);
    const common = theirs.filter((x) => mine.has(x)).length;
    const base = Math.min(theirs.length, mine.size);
    if (!base || common / base >= 0.5) return { st: s.id === st.id ? st : renameStatement(st, s.id), replaces: s.id };
  }
  if (!same.length) return { st };
  let n = 2;
  while (existing.some((s) => s.id === `${st.id}~${n}`)) n++;
  return { st: renameStatement(st, `${st.id}~${n}`) };
}

function renameStatement(st: Statement, id: string): Statement {
  const old = st.id;
  return { ...st, id, txs: st.txs.map((t) => ({ ...t, id: t.id.startsWith(old) ? id + t.id.slice(old.length) : t.id })) };
}
