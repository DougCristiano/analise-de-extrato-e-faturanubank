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
  source: 'pdf' | 'csv' | 'ofx' | 'planilha' | 'manual';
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
  /** lançamentos digitados à mão (dinheiro, outro banco, gasto que ainda não chegou na fatura) */
  manual?: ManualTx[];
  /** anotações por lançamento (id da transação ou do lançamento manual) */
  notes?: Record<string, TxNote>;
  /** metas de economia */
  goals?: Goal[];
  /** pessoas da família (Nubank Família, cartão adicional…) */
  people?: Person[];
  /** id do documento -> id da pessoa dona (conta do extrato / titular da fatura) */
  owners?: Record<string, string>;
  /** gestão da casa: renda, áreas e metas em % da renda */
  house?: Household;
  /** filtros salvos da tela Explorar gastos */
  savedFilters?: SavedFilterData[];
}

/** Filtro salvo do Explorar (ver core/explore.ts). */
export interface SavedFilterData {
  id: string;
  name: string;
  filter: Record<string, string | number>;
  preset?: string;
}

/** Área da casa (Moradia, Alimentação…): agrupa categorias. */
export interface Area {
  id: string;
  name: string;
  categories: string[];
  /** meta: no máximo esta % da renda (inteiro, 0–100) */
  target?: number;
}

/** Renda fixa de uma pessoa (salário, pensão, aluguel recebido…). */
export interface IncomeSource {
  id: string; // "r:…"
  /** id da pessoa (Person.id) */
  person: string;
  name: string;
  /** valor previsto por mês, em centavos */
  amount: number;
  /** dia do mês em que costuma cair (1–31) */
  day?: number;
}

export interface Household {
  areas: Area[];
  incomes: IncomeSource[];
  /** chave de uma entrada do extrato -> id da renda que ela é, ou OUT_OF_INCOME (não conta como renda) */
  incomeKeys: Record<string, string>;
  /** mês AAAA-MM -> id da renda -> valor recebido digitado (vence o extrato) */
  received: Record<string, Record<string, number>>;
  /** categorias que são gasto fixo (aluguel, luz…) */
  fixedCats?: string[];
  /** chave do estabelecimento -> fixo (true) ou variável (false), vence a categoria */
  fixedKeys?: Record<string, boolean>;
  /** contas da casa (aluguel, luz, escola…) que saem todo mês */
  bills?: Bill[];
  /** mês de pagamento AAAA-MM -> id da conta -> paga à mão (true) ou "não paga" (false) */
  billPaid?: Record<string, Record<string, boolean>>;
  /** quanto cada pessoa pode gastar por mês, e com quais áreas */
  allowances?: Allowance[];
  /** meta de guardar por mês, em % da renda (inteiro, 0–100) */
  saveTarget?: number;
  /** reserva: saldo acumulado do que foi guardado */
  reserve?: Reserve;
  /** itens de uma área para separar o gasto (cada carro, cada criança) */
  items?: AreaItem[];
  /** chave do estabelecimento -> id do item (ex.: posto -> carro) */
  itemKeys?: Record<string, string>;
}

export interface Bill {
  id: string; // "c:…"
  name: string;
  /** valor previsto, em centavos */
  amount: number;
  /** dia do vencimento */
  day?: number;
  /** chaves dos estabelecimentos que pagam esta conta */
  keys: string[];
  /** trecho da descrição que identifica o pagamento (opcional) */
  match?: string;
}

export interface Allowance {
  id: string;
  /** id da pessoa */
  person: string;
  /** centavos por mês */
  amount: number;
  /** ids das áreas que esse dinheiro cobre (vazio = todo o gasto da pessoa) */
  areas: string[];
}

export interface ReserveEntry {
  id: string;
  date: string; // AAAA-MM-DD
  /** centavos; negativo = retirada */
  amount: number;
  note?: string;
}

export interface Reserve {
  /** valor que se quer juntar (centavos) */
  goal?: number;
  /** quanto já havia guardado antes de começar a usar o app */
  initial: number;
  /** aplicações e resgates do extrato contam como guardado */
  fromStatements: boolean;
  /** lançamentos digitados (dinheiro guardado em outro banco, na poupança…) */
  entries: ReserveEntry[];
}

export interface AreaItem {
  id: string; // "i:…"
  /** id da área */
  area: string;
  name: string;
}

export interface Person {
  id: string; // "p:…"
  name: string;
  /** nomes como aparecem na fatura (portador) e no Pix: "MARIANA COSTA", "Mariana C Silva" */
  aliases: string[];
  /** finais de cartão desta pessoa ("1234") */
  cards: string[];
}

export interface ManualTx {
  id: string; // "m:…"
  date: string; // AAAA-MM-DD
  desc: string;
  /** centavos: positivo = gasto, negativo = entrada */
  amount: number;
  category: string;
  /** forma de pagamento livre ("Dinheiro", "Pix", "Outro cartão"…). Dinheiro nunca é conciliado. */
  method?: string;
  createdAt: string;
  /** o usuário disse que não é o mesmo lançamento que o app achou no extrato/fatura */
  noMatch?: boolean;
}

/** Divisão de um gasto: quanto é seu e quem deve o resto. */
export interface Split {
  mine: number; // centavos (0 ≤ mine ≤ valor)
  with: string;
  settled?: boolean;
}

export interface TxNote {
  tags?: string[];
  note?: string;
  /** categoria só deste lançamento (vence a do estabelecimento) */
  category?: string;
  split?: Split;
  /** pessoa da família responsável por este lançamento (vence a regra automática) */
  person?: string;
  /** item da área (carro, criança…) deste lançamento; "" = nenhum (vence o estabelecimento) */
  item?: string;
}

export interface GoalDeposit {
  date: string;
  amount: number; // centavos; negativo = retirada
}

export interface Goal {
  id: string;
  name: string;
  target: number; // centavos
  /** mês-limite AAAA-MM */
  deadline?: string;
  deposits: GoalDeposit[];
  createdAt: string;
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
