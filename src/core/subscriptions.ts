import type { Statement, Tx } from './types.ts';
import { norm } from './text.ts';

interface Known {
  re: RegExp;
  name: string;
  streaming?: boolean;
}

/** Serviços conhecidos por cobrança mensal. */
export const KNOWN_SUBSCRIPTIONS: Known[] = [
  { re: /netflix/, name: 'Netflix', streaming: true },
  { re: /spotify/, name: 'Spotify', streaming: true },
  { re: /disney/, name: 'Disney+', streaming: true },
  { re: /\bhbo\b|hbomax|\bmax\.com|\bmax\b.*stream/, name: 'Max (HBO)', streaming: true },
  { re: /globoplay/, name: 'Globoplay', streaming: true },
  { re: /paramount/, name: 'Paramount+', streaming: true },
  { re: /prime\W*video|primevideo|amazon\W*prime|amazonprime/, name: 'Amazon Prime', streaming: true },
  { re: /amazon\W*music/, name: 'Amazon Music', streaming: true },
  { re: /youtube/, name: 'YouTube Premium', streaming: true },
  { re: /deezer/, name: 'Deezer', streaming: true },
  { re: /crunchyroll/, name: 'Crunchyroll', streaming: true },
  { re: /telecine/, name: 'Telecine', streaming: true },
  { re: /apple\W*tv/, name: 'Apple TV+', streaming: true },
  { re: /star\+|starplus/, name: 'Star+', streaming: true },
  { re: /\bmubi\b/, name: 'Mubi', streaming: true },
  { re: /apple\.com|itunes|icloud/, name: 'Apple (iCloud/serviços)' },
  { re: /google\W*(one|storage)/, name: 'Google One' },
  { re: /meli\s*\+|meliplus|meli plus|mercado\W*livre\W*plus/, name: 'Meli+' },
  { re: /ifood\W*club/, name: 'iFood Club' },
  { re: /uber\W*one/, name: 'Uber One' },
  { re: /chatgpt|openai/, name: 'ChatGPT' },
  { re: /claude\.ai|anthropic|\bclaude\b/, name: 'Claude' },
  { re: /microsoft|office 365|xbox\W*game\W*pass|game\W*pass/, name: 'Microsoft' },
  { re: /playstation\W*plus|ps plus/, name: 'PlayStation Plus' },
  { re: /adobe/, name: 'Adobe' },
  { re: /canva/, name: 'Canva' },
  { re: /dropbox/, name: 'Dropbox' },
  { re: /duolingo/, name: 'Duolingo' },
  { re: /kindle\W*unlimited|audible/, name: 'Amazon Kindle/Audible' },
  { re: /totalpass|total pass/, name: 'TotalPass' },
  { re: /wellhub|gympass/, name: 'Wellhub' },
  { re: /smart\s?fit|bluefit|bodytech|selfit|academia|skyfit|panobianco|bio ritmo/, name: 'Academia' },
  { re: /seguro|segurador|nubank vida|metlife|prudential|icatu/, name: 'Seguro' },
  { re: /odontoprev|plano dental|dental uni|amil dental/, name: 'Plano dental' },
  { re: /\bvivo\b|\bclaro\b|\btim\b|\boi\b|nextel/, name: 'Operadora' },
];

export function knownSubscription(desc: string): Known | undefined {
  const n = norm(desc);
  return KNOWN_SUBSCRIPTIONS.find((k) => k.re.test(n));
}

export interface SubInfo {
  sub: boolean;
  reason?: string;
  name?: string;
  streaming?: boolean;
  manual?: boolean;
}

/** Categorias de gasto variável que não viram assinatura só por recorrência. */
const SUB_CATS = new Set(['Streaming e apps', 'Internet e telefone', 'Contas e telefonia', 'Academia', 'Educação', 'Seguros', 'Games']);
const NOT_RECURRING_CATS = new Set(['Mercado', 'Combustível', 'Automóvel', 'Restaurantes e delivery', 'Transporte', 'Pessoas (Pix/maquininha)', 'Saúde e farmácia', 'Compras online', 'Vestuário', 'Encargos e IOF', 'Crianças', 'Beleza', 'Casa', 'Viagem']);

/**
 * Decide se uma transação é assinatura: escolha manual > nome conhecido > recorrência
 * (mesmo estabelecimento em 2+ documentos, valor ±15%, sem parcela).
 */
export function detectSubscription(
  tx: Tx,
  st: Statement,
  all: Statement[],
  manual: Record<string, boolean>,
  category?: string,
  /** a categoria foi escolhida por você (para a loja ou o lançamento) */
  userCategory = false,
): SubInfo {
  if (tx.type !== 'compra' && tx.type !== 'encargo') return { sub: false };
  const known = knownSubscription(tx.desc);
  const m = manual[tx.key];
  if (m === false) return { sub: false, manual: true };
  if (m === true) return { sub: true, reason: 'Marcada por você', manual: true, name: known?.name, streaming: known?.streaming };
  if (tx.inst) return { sub: false };
  if (known) return { sub: true, reason: `Serviço conhecido (${known.name})`, name: known.name, streaming: known.streaming };
  if (category && NOT_RECURRING_CATS.has(category)) return { sub: false };
  // categoria escolhida por você que não é de assinatura: a repetição sozinha não basta (dá para marcar à mão)
  if (userCategory && category && !SUB_CATS.has(category)) return { sub: false };
  const others = new Set<string>();
  for (const o of all) {
    if (o.id === st.id || o.kind !== st.kind) continue;
    const hit = o.txs.some(
      (t) => t.key === tx.key && !t.inst && t.type === tx.type && Math.abs(t.amount - tx.amount) <= Math.abs(tx.amount) * 0.15,
    );
    if (hit) others.add(o.period);
  }
  // assinatura tem valor estável: loja de valor que muda bastante mês a mês (mercado, posto) não é assinatura,
  // mesmo que dois meses vizinhos fiquem parecidos
  const amounts = all.filter((o) => o.kind === st.kind).flatMap((o) => o.txs.filter((t) => t.key === tx.key && !t.inst && t.type === tx.type).map((t) => Math.abs(t.amount)));
  const stable = amounts.length > 0 && Math.max(...amounts) - Math.min(...amounts) <= Math.max(...amounts) * 0.1;
  if (others.size >= 1 && stable) {
    return { sub: true, reason: `Recorrente: aparece em ${others.size + 1} ${st.kind === 'fatura' ? 'faturas' : 'extratos'} com valor parecido` };
  }
  return { sub: false };
}
