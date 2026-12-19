// Tipos do núcleo. Valores monetários são SEMPRE inteiros em centavos.
// Convenção de sinal: positivo = dinheiro gasto (compra/encargo/saída do extrato);
// negativo = estorno, pagamento de fatura, entrada no extrato.

import type { DayRule } from './businessday.ts';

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
  /** veículos: financiamento, custos previstos e valores reais (tela Meu carro) */
  cars?: Car[];
  /** abas criadas pelo usuário (cachorros, escola…): custos previstos × real, como o carro */
  tracks?: Car[];
  /** telas escondidas do menu (ex.: "carro" para quem não tem carro) */
  hiddenTabs?: string[];
}

/** Custo previsto de um veículo (IPVA, seguro, revisão…). Tudo opcional: o que faltar vira estimativa. */
export interface CarCost {
  id: string;
  name: string;
  /** valor previsto por ocorrência, em centavos (mensal = por mês) */
  amount?: number;
  /** faixa estimada (centavos): sem valor previsto, usa o meio da faixa */
  min?: number;
  max?: number;
  /** % do valor do carro (IPVA): quando há preço, vence o valor fixo */
  pct?: number;
  /** a cada quantos meses (1 = todo mês, 12 = uma vez por ano) */
  every: number;
  /** mês AAAA-MM da primeira ocorrência; sem ele (e every > 1), vira reserva mensal */
  start?: string;
  /** primeira ocorrência N meses depois da retirada (revisão: 12) */
  afterPickup?: number;
  /** dividir cada ocorrência em N cotas mensais (IPVA em 3x) */
  splits?: number;
  /** categorias cujos gastos contam como real deste custo */
  cats: string[];
  /** trecho da descrição que identifica o pagamento (ex.: "ipva", nome da seguradora) */
  match?: string;
  /** de quem é o custo, nas abas com membros (ex.: o nome de cada cachorro) */
  who?: string;
}

/** Gasto único (entrada, acessório). */
export interface CarOneOff {
  id: string;
  name: string;
  amount: number;
  date?: string; // AAAA-MM-DD
}

export interface CarLoan {
  /** valor da parcela (centavos) */
  amount: number;
  /** número de parcelas */
  count: number;
  /** vencimento da 1ª parcela AAAA-MM-DD */
  first?: string;
  /** trecho da descrição que identifica o pagamento no extrato (ex.: "volkswagen") */
  match?: string;
}

export interface Car {
  id: string;
  name: string;
  model?: string;
  /** preço do carro (centavos) */
  price?: number;
  /** retirada AAAA-MM-DD: início da garantia e das revisões */
  pickup?: string;
  warrantyYears?: number;
  loan?: CarLoan;
  costs: CarCost[];
  oneOffs: CarOneOff[];
  /** valor real digitado: mês AAAA-MM -> id do custo ("parcela" = financiamento) -> centavos (vence o automático) */
  actual?: Record<string, Record<string, number>>;
  /** mês AAAA-MM do cadastro: início dos custos enquanto não há retirada nem 1ª parcela */
  created?: string;
  /** reserva sugerida para depois da garantia (centavos) */
  reserveMin?: number;
  reserveMax?: number;
  /** 'track' = aba personalizada (sem financiamento, garantia e preço) */
  kind?: 'track';
  /** categorias que entram como "outros" desta aba (carro: Automóvel e Combustível) */
  otherCats?: string[];
  /** trecho da descrição que também entra como "outros" */
  otherMatch?: string;
  /** membros da aba (ex.: os cachorros), para separar o previsto por membro */
  members?: string[];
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
  /** meta: no máximo esta % da renda (inteiro, 0–100); a mesma % vale para a renda de cada pessoa */
  target?: number;
  /** dinheiro de cada um: cada pessoa gasta a própria parte (vira o depósito pessoal); sem = dinheiro da casa */
  personal?: boolean;
}

/** Renda fixa de uma pessoa (salário, pensão, aluguel recebido…). */
export interface IncomeSource {
  id: string; // "r:…"
  /** id da pessoa (Person.id) */
  person: string;
  name: string;
  /** valor previsto por mês, em centavos */
  amount: number;
  /** dia do mês em que costuma cair (1–31); com dayRule "util", é o N do "N-ésimo dia útil" */
  day?: number;
  /** "util" = N-ésimo dia útil; "ultimo" = último dia útil do mês; sem = dia fixo */
  dayRule?: DayRule;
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
  /** quanto cada pessoa pode gastar por mês com gastos pessoais (o combinado / depósito) */
  allowances?: Allowance[];
  /** categorias que são gasto pessoal (lazer, restaurante, roupa…); sem a lista, vale a padrão */
  personalCats?: string[];
  /** pessoas cujos cartões e contas são o dinheiro da casa (pagam mercado e contas) */
  houseAccounts?: string[];
  /** gastos que a pessoa disse que não são conta fixa (chave do estabelecimento): o app não pergunta de novo */
  notBills?: string[];
  /** meta de guardar por mês, em % da renda (inteiro, 0–100) */
  saveTarget?: number;
  /** sobra das despesas aleatórias por mês (AAAA-MM): 'acumular' = fica para o mês seguinte; sem = vai para investimento */
  bufferChoice?: Record<string, 'acumular'>;
  /** Pix do saldo família para alguém da casa: id do lançamento → 'investimento' (caixinha da pessoa) ou 'deposito' */
  transferKind?: Record<string, 'investimento' | 'deposito'>;
  /** dia do salário: investir no início (padrão) ou no fim do mês */
  investWhen?: 'inicio' | 'fim';
  /** passos do dia do salário marcados à mão, por mês (AAAA-MM) */
  salaryDone?: Record<string, string[]>;
  /** meses fechados (AAAA-MM): os números do mês como estavam no dia em que foi fechado */
  closed?: Record<string, MonthClose>;
  /** saldo família digitado (o que o app do banco mostra agora) */
  balanceNow?: { date: string; value: number };
  /** entradas extras (13º, bônus, férias) e o destino de cada uma */
  extras?: ExtraIncome[];
  /** pessoas cujo dinheiro pessoal é gasto no cartão da casa (entra no teto do cartão); as outras recebem depósito */
  personalOnCard?: string[];
  /** outros gastos da casa que vêm no cartão (mercado, farmácia…), por mês, em centavos: entra no teto do cartão */
  cardExtra?: number;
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
  /** conta pessoal: sai do dinheiro pessoal desta pessoa (academia, plano), não da parte da casa */
  payer?: string;
  /** a conta vem na fatura do cartão da casa (entra no teto do cartão) */
  onCard?: boolean;
  /** valor previsto, em centavos */
  amount: number;
  /** dia do vencimento (dia fixo cai para o próximo dia útil); com dayRule "util", é o N do "N-ésimo dia útil" */
  day?: number;
  /** "util" = N-ésimo dia útil; "ultimo" = último dia útil do mês; sem = dia fixo */
  dayRule?: DayRule;
  /** chaves dos estabelecimentos que pagam esta conta */
  keys: string[];
  /** trecho da descrição que identifica o pagamento (opcional) */
  match?: string;
  /** id do carro cuja parcela esta conta paga: a conta só vale da 1ª à última parcela */
  car?: string;
  /** AAAA-MM: a conta só vale a partir deste mês (ex.: escola que começa em fevereiro) */
  from?: string;
  /** AAAA-MM: último mês da conta (ex.: contrato que acaba) */
  until?: string;
  /** mês AAAA-MM em que a conta foi cadastrada: nesse mês não acusa "atrasada" (pode ter sido paga antes) */
  created?: string;
  /** valor muda todo mês (luz, água, gás): o previsto é a média do que foi pago nos últimos meses */
  variable?: boolean;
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
  /** gasto da casa ou pessoal (vence a categoria) */
  scope?: 'casa' | 'pessoal';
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

/** Entrada extra: dividir pelas % das áreas, ir tudo para o investimento ou ficar com a pessoa. */
export interface ExtraIncome {
  id: string;
  person: string;
  name: string;
  /** centavos */
  amount: number;
  /** AAAA-MM do mês em que entra */
  period: string;
  use: 'dividir' | 'investir' | 'pessoal';
}

/** Retrato do mês no dia do fechamento (centavos). */
export interface MonthClose {
  /** data do fechamento (AAAA-MM-DD) */
  at: string;
  income: number;
  /** separado para as áreas (soma das %) */
  planned: number;
  /** gasto nas áreas */
  spent: number;
  /** investido no mês */
  saved: number;
  /** meta de investimento do mês */
  saveGoal?: number;
  areas: { id: string; name: string; planned: number; real: number }[];
  /** sobra das despesas aleatórias e o destino dela */
  bufferLeft?: number;
  buffer?: 'investir' | 'acumular';
  /** quantas conferências ainda estavam pendentes ao fechar */
  pending?: number;
}
