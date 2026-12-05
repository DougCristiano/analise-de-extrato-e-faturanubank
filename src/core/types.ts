// Tipos do núcleo. Valores monetários são SEMPRE inteiros em centavos.
// Convenção de sinal: positivo = dinheiro gasto (compra/encargo/saída do extrato);
// negativo = estorno, pagamento de fatura, entrada no extrato.

export type DocKind = 'fatura' | 'extrato';

export type TxType =
  | 'compra'
  | 'estorno'
  | 'pagamento' // pagamento da fatura do cartão (lançado na fatura)
  | 'encargo'
  | 'receita' // entrada no extrato da conta
  | 'fatura' // saída do extrato que paga a fatura do cartão (fora do gasto)
  | 'investimento'; // aplicação/resgate (fora do gasto)

export type PayRole = 'anterior' | 'adiantamento' | 'misto' | 'indefinido';

export interface Installment {
  n: number;
  total: number;
}

export interface Tx {
  id: string;
  date: string; // AAAA-MM-DD
  desc: string; // descrição limpa
  raw: string; // descrição original
  key: string; // chave normalizada do estabelecimento
  amount: number; // centavos, convenção acima
  type: TxType;
  holder?: string;
  card?: string;
  inst?: Installment;
  /** Para estornos: nome do estabelecimento original (Estorno de "Loja"). */
  refundOf?: string;
}

export interface SectionCheck {
  label: string;
  expected: number; // valor impresso
  actual: number; // soma calculada
}

export interface StatementSummary {
  // fatura
  previousBalance?: number;
  paymentReceived?: number; // positivo
  purchasesTotal?: number;
  otherCharges?: number;
  totalDue?: number;
  // extrato
  openingBalance?: number;
  closingBalance?: number;
  totalIn?: number;
  totalOut?: number;
  yieldNet?: number;
}

export interface Statement {
  id: string;
  kind: DocKind;
  bank: string; // 'nubank' | 'generico' | ...
  source: 'pdf' | 'csv' | 'planilha';
  fileName: string;
  importedAt: string;
  /** Mês de referência AAAA-MM (fechamento da fatura / último mês do extrato). */
  period: string;
  issueDate?: string;
  dueDate?: string;
  startDate?: string;
  endDate?: string;
  summary: StatementSummary;
  checks: SectionCheck[];
  warnings: string[];
  txs: Tx[];
}

export interface Rule {
  pattern: string;
  regex?: RegExp;
  category: string;
  line: number;
}

/** Estado persistido do app (sem DOM). */
export interface AppData {
  version: 1;
  statements: Statement[];
  rulesText: string;
  /** chave do estabelecimento -> categoria escolhida pelo usuário */
  overrides: Record<string, string>;
  /** chave -> true (é assinatura) | false (não é) */
  subs: Record<string, boolean>;
  /** categoria -> limite mensal em centavos */
  budgets?: Record<string, number>;
}

/** Linha de texto reconstruída a partir do PDF. */
export interface TextItem {
  str: string;
  x: number;
  y: number; // coordenada Y do PDF (cresce para cima)
  h: number; // altura da fonte
  w?: number;
  page: number;
}
