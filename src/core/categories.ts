import type { Rule, Tx } from './types.ts';
import { merchantKey, norm, stripAccents } from './text.ts';

export const UNCLASSIFIED = 'A classificar';
export const PEOPLE = 'Pessoas (Pix/maquininha)';
export const PAYMENT_CAT = 'Pagamento de fatura';
export const INCOME_CAT = 'Entradas';
export const INVEST_CAT = 'Investimentos';
export const REFUND_CAT = 'Estornos e reembolsos';

/**
 * Regras padrão: `trecho => Categoria`, uma por linha. A primeira que casar vence.
 * `~` no início = expressão regular. A comparação ignora acentos e maiúsculas.
 */
/** Linhas das regras padrão antigas que tinham erro, trocadas pela versão nova ao abrir os dados salvos. */
export const RULE_FIXES: [string, string][] = [
  [
    String.raw`~steam|\bvalve\b|playstation|xbox|nintendo|epic games|riot|blizzard|nuuvem|garena|roblox|free fire|\bea \b|games? => Games`,
    String.raw`~steam|\bvalve\b|playstation|xbox|nintendo|epic games|\briot\b|blizzard|nuuvem|garena|roblox|free fire|\bea \b|\bgames?\b => Games`,
  ],
  [String.raw`sabesp|copasa|sanepar|cedae|embasa|compesa|comgas`, String.raw`sabesp|copasa|sanepar|cedae|embasa|compesa|\baguas? (de|do|da|dos)\b|saneamento|\bsaae\b|cagece|caesb|corsan|\bcasan\b|comgas`],
  [String.raw`supermercado => Mercado`, String.raw`~supermercado|supermarket|\bbebidas\b => Mercado`],
  [String.raw`~netflix|spotify|disney|\bhbo\b|hbomax|\bmax\.com|globoplay|paramount|apple\.com|itunes|google one|google storage|youtube|deezer|crunchyroll|star\+|starplus|telecine|\bmubi\b|chatgpt|openai|claude\.ai|anthropic|microsoft|office 365|adobe|canva|dropbox|icloud|notion|tinder|bumble|audible|skeelo|ubook|google play|apple music|tidal|twitch|patreon|onlyfans|github|\bvpn\b => Streaming e apps`, String.raw`~netflix|spotify|disney|\bhbo\b|hbomax|\bmax\.com|globoplay|paramount|apple\.com|itunes|google\W*one|premiere|google storage|youtube|deezer|crunchyroll|star\+|starplus|telecine|\bmubi\b|chatgpt|openai|claude\.ai|anthropic|microsoft|office 365|adobe|canva|dropbox|icloud|notion|tinder|bumble|audible|skeelo|ubook|google play|apple music|tidal|twitch|patreon|onlyfans|github|\bvpn\b => Streaming e apps`],
  [String.raw`~restaurante|lanchonete|pizzaria|pizza|churrascaria|sushi|temaki|hamburgueria|burger|\blanches?\b|\bacai\b|cafeteria|\bcafe\b|sorveteria|padaria|panificadora|confeitaria|doceria|pastelaria|\bbar\b|boteco|cervejaria|choperia|espetinho|marmita|quentinha|\bbistro\b|hot ?dog|\bfoods?\b => Restaurantes e delivery`, String.raw`~restaurante|lanchonete|pizzaria|pizza|churrascaria|sushi|temaki|hamburgueria|burger|\blanches?\b|\bacai\b|cafeteria|\bcafe\b|sorveteria|padaria|panificadora|confeitaria|doceria|pastelaria|\bbar\b|boteco|cervejaria|choperia|espetinho|marmita|quentinha|\bbistro\b|hot ?dog|\bpasteis\b|\bpastel\b|empanada|gelato|\bsucos?\b|\bbufe\b|buffet|refeic|batatas?\b|cantina|\bfoods?\b => Restaurantes e delivery`],
  [String.raw`~salao|barbearia|barber|cabeleir|manicure|estetica|depila|boticario|\bnatura\b|sephora|eudora|\bavon\b|cosmetic|beleza|perfum|\bspa\b|esmalteria|sobrancelha => Beleza`, String.raw`~salao|barbearia|barber|cabeleir|manicure|estetica|depila|boticario|\bnatura\b|sephora|eudora|\bavon\b|cosmetic|beleza|perfum|\bspa\b|esmalteria|sobrancelha|\bhair\b|laser => Beleza`],
  [String.raw`~petz|cobasi|petlove|veterin|pet ?shop|\bpets?\b|agropecuaria|racao|clinica vet|\bdog\b|\bcao\b => Pets e veterinário`, String.raw`~petz|cobasi|petlove|veterin|pet ?shop|\bpets?\b|\w+pet\b|agropecuaria|racao|clinica vet|\bdog\b|\bcao\b => Pets e veterinário`],
  [String.raw`~meli\s*\+|meliplus|meli plus|mercado\W*livre\W*plus|nivel 6 => Streaming e apps`, String.raw`~meli\s*\+|meliplus|meli plus|melimais|mercado\W*livre\W*plus|nivel 6 => Streaming e apps`],
  [String.raw`~\bvivo\b|\bclaro\b|\btim\b|\boi\b|nextel|net servicos|net virtua|\bsky\b|algar|telefonica|recarga|enel|\blight\b|cemig|copel|celesc|coelba|neoenergia|energisa|equatorial|cpfl|eletropaulo|sabesp|copasa|sanepar|cedae|embasa|compesa|\baguas? (de|do|da|dos)\b|saneamento|\bsaae\b|cagece|caesb|corsan|\bcasan\b|comgas|naturgy|condominio|aluguel|\biptu\b|\bipva\b|detran|internet|fibra|telecom => Contas e telefonia`, [String.raw`~aluguel|condominio|\biptu\b|imobiliaria|quinto ?andar|administradora de (imoveis|condominios) => Aluguel e condomínio`, String.raw`~enel|\blight\b|cemig|copel|celesc|coelba|neoenergia|energisa|equatorial|cpfl|eletropaulo|sabesp|copasa|sanepar|cedae|embasa|compesa|\baguas? (de|do|da|dos)\b|saneamento|\bsaae\b|cagece|caesb|corsan|\bcasan\b|comgas|naturgy|ultragaz|liquigas|supergasbras|copagaz|\bgas\b => Luz, água e gás`, String.raw`~\bvivo\b|\bclaro\b|\btim\b|\boi\b|nextel|net servicos|net virtua|\bsky\b|algar|telefonica|recarga|internet|fibra|telecom => Internet e telefone`].join('\n')],
  [String.raw`~\btaxi\b|\bmetro\b|cptm|sptrans|bilhete unico|\bonibus\b|rodoviaria|buser|clickbus|estaciona|estapar|zona azul|sem parar|semparar|veloe|conectcar|move mais|pedagio|autoban|ecovias|\bccr\b|arteris|\bzul\b|parkimetro|indigo => Transporte`, [String.raw`~\btaxi\b|\bmetro\b|cptm|sptrans|bilhete unico|\bonibus\b|rodoviaria|buser|clickbus => Transporte`, String.raw``, String.raw`# --- Automóvel ---`, String.raw`~\bipva\b|detran|licenciamento|estaciona|estapar|zona azul|sem parar|semparar|veloe|conectcar|move mais|pedagio|autoban|ecovias|\bccr\b|arteris|\bzul\b|parkimetro|indigo|oficina|mecanica|auto ?pecas|autopecas|\bpneus?\b|borracharia|lava ?jato|lava rapido|funilaria|autocenter|auto center|retifica|vistoria => Automóvel`].join('\n')],
  [String.raw`~escola|colegio|faculdade|universidade|udemy|alura|coursera|\bcurso|livraria|saraiva|estante virtual|papelaria|kalunga|duolingo|rocketseat|hotmart|kiwify|eduzz|ensino|idiomas => Educação`, [String.raw`~ri happy|pb ?kids|brinquedo|fralda|pampers|huggies|pediatr|bercario|creche|\bescola\b|colegio|\bbaby\b|\bbebe\b|infantil|\bkids\b|toy ?store|lojas? de brinquedos => Crianças`, String.raw`~escola|colegio|faculdade|universidade|udemy|alura|coursera|\bcurso|livraria|saraiva|estante virtual|papelaria|kalunga|duolingo|rocketseat|hotmart|kiwify|eduzz|ensino|idiomas => Educação`].join('\n')],
  ['# --- Contas e telefonia ---', '# --- Contas da casa ---'],
  ['# --- Educação ---', '# --- Crianças e educação ---'],
];

/** Aplica as correções das regras padrão em um texto de regras salvo. */
export function fixRules(text: string): string {
  let out = text;
  for (const [from, to] of RULE_FIXES) if (out.includes(from) && !out.includes(to)) out = out.split(from).join(to);
  return out;
}

export const DEFAULT_RULES = `# Formato: trecho => Categoria   (a primeira regra que casar vence)
# "~" no início = expressão regular (ex.: ~\\btim\\b). Acentos e maiúsculas são ignorados.

# --- Encargos ---
iof => Encargos e IOF
juros => Encargos e IOF
multa => Encargos e IOF
encargo => Encargos e IOF
anuidade => Encargos e IOF
~\\bmora\\b => Encargos e IOF
tarifa => Encargos e IOF

# --- Assinaturas com nomes que contêm palavras genéricas (vêm antes) ---
~ifood\\W*club => Streaming e apps
~uber\\W*one => Streaming e apps
~meli\\s*\\+|meliplus|meli plus|melimais|mercado\\W*livre\\W*plus|nivel 6 => Streaming e apps
~amazon\\W*prime|prime\\W*video|primevideo => Streaming e apps
~amazon\\W*music => Streaming e apps
~amazon\\W*kindle|kindle unlimited => Streaming e apps
~game\\W*pass|xbox\\W*live => Games
~playstation\\W*(plus|network)|\\bpsn\\b|sony interactive => Games

# --- Compras online (antes de "mercado") ---
mercadolivre => Compras online
mercado livre => Compras online
mercadolibre => Compras online
amazon => Compras online
amzn => Compras online
shopee => Compras online
aliexpress => Compras online
shein => Compras online
temu => Compras online
magalu => Compras online
magazine luiza => Compras online
americanas => Compras online
casas bahia => Compras online
pontofrio => Compras online
kabum => Compras online
submarino => Compras online
carrefour.com => Compras online

# --- Restaurantes e delivery ---
~uber\\W*eats => Restaurantes e delivery
99food => Restaurantes e delivery
ifood => Restaurantes e delivery
~^ifd\\b => Restaurantes e delivery
rappi => Restaurantes e delivery
ze delivery => Restaurantes e delivery
zedelivery => Restaurantes e delivery
~mc ?donald|burger king|\\bbk\\b|subway|habib|outback|starbucks|giraffas|spoleto|coco bambu|madero|china in box|popeyes|\\bkfc\\b|jeronimo|bob'?s\\b|domino|pizza hut => Restaurantes e delivery
~restaurante|lanchonete|pizzaria|pizza|churrascaria|sushi|temaki|hamburgueria|burger|\\blanches?\\b|\\bacai\\b|cafeteria|\\bcafe\\b|sorveteria|padaria|panificadora|confeitaria|doceria|pastelaria|\\bbar\\b|boteco|cervejaria|choperia|espetinho|marmita|quentinha|\\bbistro\\b|hot ?dog|\\bpasteis\\b|\\bpastel\\b|empanada|gelato|\\bsucos?\\b|\\bbufe\\b|buffet|refeic|batatas?\\b|cantina|\\bfoods?\\b => Restaurantes e delivery
# pão sozinho (anotado à mão) é mercado; padaria continua acima
~\\bpao\\b|\\bpaes\\b => Mercado

# --- Mercado ---
~supermercado|supermarket|\\bbebidas\\b => Mercado
hipermercado => Mercado
~\\bmercado\\b(?!\\W*(livre|pago|libre))|mercadinho|minimercado => Mercado
atacadao => Mercado
atacadista => Mercado
~\\bassai\\b|carrefour|pao de acucar|st marche|zaffari|angeloni|guanabara|prezunic|condor|muffato|savegnago|tenda atacado|sams club|\\bmakro\\b|hortifruti|sacolao|acougue|quitanda|emporio|\\bdia\\b|\\bbig\\b|\\bextra\\b|\\boba\\b|\\bcomper\\b|\\bbretas\\b|mart minas|supernosso|verdemar|giassi|bistek|koch|\\bfort\\b|nagumo|semar|\\bsonda\\b|\\bhirota\\b|minuto pa|oxxo => Mercado

# --- Transporte ---
~^99\\b|\\b99 ?(app|pop|taxi|tecnologia)\\b => Transporte
uber => Transporte
cabify => Transporte
indriver => Transporte
~\\btaxi\\b|\\bmetro\\b|cptm|sptrans|bilhete unico|\\bonibus\\b|rodoviaria|buser|clickbus => Transporte

# --- Automóvel ---
~\\bipva\\b|detran|licenciamento|estaciona|estapar|zona azul|sem parar|semparar|veloe|conectcar|move mais|pedagio|autoban|ecovias|\\bccr\\b|arteris|\\bzul\\b|parkimetro|indigo|oficina|mecanica|auto ?pecas|autopecas|\\bpneus?\\b|borracharia|lava ?jato|lava rapido|funilaria|autocenter|auto center|retifica|vistoria => Automóvel

# --- Combustível ---
~\\bposto\\b|auto posto|\\bshell\\b|ipiranga|petrobras|br mania|\\bale\\b combust|combustive|raizen|gasolina|\\bpetro\\b|graal => Combustível

# --- Pets ---
~petz|cobasi|petlove|veterin|pet ?shop|\\bpets?\\b|\\w+pet\\b|agropecuaria|racao|clinica vet|\\bdog\\b|\\bcao\\b => Pets e veterinário

# --- Plano dental / saúde ---
~odontoprev|plano dental|dental uni|amil dental|\\bodonto => Saúde e farmácia
~drogaria|droga raia|drogasil|\\braia\\b|pague menos|panvel|farmacia|farma|pacheco|drogal|nissei|venancio|sao joao farm|hospital|clinica|laboratorio|\\bexame|dentista|medic|consulta|psicolog|fisioterap|\\botica\\b|unimed|hapvida|\\bamil\\b|notredame|\\bgndi\\b|\\bdasa\\b|fleury|lavoisier|sabin|pardini|vacina|saude => Saúde e farmácia

# --- Beleza ---
~salao|barbearia|barber|cabeleir|manicure|estetica|depila|boticario|\\bnatura\\b|sephora|eudora|\\bavon\\b|cosmetic|beleza|perfum|\\bspa\\b|esmalteria|sobrancelha|\\bhair\\b|laser => Beleza

# --- Streaming e apps ---
~netflix|spotify|disney|\\bhbo\\b|hbomax|\\bmax\\.com|globoplay|paramount|apple\\.com|itunes|google\\W*one|premiere|google storage|youtube|deezer|crunchyroll|star\\+|starplus|telecine|\\bmubi\\b|chatgpt|openai|claude\\.ai|anthropic|microsoft|office 365|adobe|canva|dropbox|icloud|notion|tinder|bumble|audible|skeelo|ubook|google play|apple music|tidal|twitch|patreon|onlyfans|github|\\bvpn\\b => Streaming e apps

# --- Contas da casa ---
~aluguel|condominio|\\biptu\\b|imobiliaria|quinto ?andar|administradora de (imoveis|condominios) => Aluguel e condomínio
~enel|\\blight\\b|cemig|copel|celesc|coelba|neoenergia|energisa|equatorial|cpfl|eletropaulo|sabesp|copasa|sanepar|cedae|embasa|compesa|\\baguas? (de|do|da|dos)\\b|saneamento|\\bsaae\\b|cagece|caesb|corsan|\\bcasan\\b|comgas|naturgy|ultragaz|liquigas|supergasbras|copagaz|\\bgas\\b => Luz, água e gás
~\\bvivo\\b|\\bclaro\\b|\\btim\\b|\\boi\\b|nextel|net servicos|net virtua|\\bsky\\b|algar|telefonica|recarga|internet|fibra|telecom => Internet e telefone

# --- Seguros ---
~seguro|segurador|tokio marine|mapfre|allianz|liberty|\\bhdi\\b|sompo|suhai|youse|\\bpier\\b|sulamerica|metlife|prudential|icatu|mag seguros|nubank vida|assistencia 24 => Seguros

# --- Academia ---
~totalpass|total pass|wellhub|gympass|smart ?fit|bluefit|bodytech|academia|selfit|bio ritmo|crossfit|pilates|\\byoga\\b|just fit|skyfit|panobianco|\\bgym\\b|fitness => Academia

# --- Casa ---
~leroy merlin|telhanorte|\\bc&c\\b|madeiramadeira|tok ?& ?stok|tok stok|\\betna\\b|camicado|mobly|casa ?& ?video|casa e video|home center|ferragens|material de construcao|construcao|eletrica|lavanderia|5asec|\\bikea\\b|havan|brastemp|electrolux|decorac|moveis|colchao => Casa

# --- Crianças e educação ---
~ri happy|pb ?kids|brinquedo|fralda|pampers|huggies|pediatr|bercario|creche|\\bescola\\b|colegio|\\bbaby\\b|\\bbebe\\b|infantil|\\bkids\\b|toy ?store|lojas? de brinquedos => Crianças
~escola|colegio|faculdade|universidade|udemy|alura|coursera|\\bcurso|livraria|saraiva|estante virtual|papelaria|kalunga|duolingo|rocketseat|hotmart|kiwify|eduzz|ensino|idiomas => Educação

# --- Viagem ---
~airbnb|booking|\\bhotel|pousada|hostel|decolar|123 ?milhas|maxmilhas|latam|gol linhas|voegol|\\bgol\\b|azul linhas|voeazul|smiles|\\bcvc\\b|\\bhurb\\b|trivago|expedia|localiza|movida|unidas|rentcars|passage|aeroporto|turismo|viage => Viagem

# --- Games ---
~steam|\\bvalve\\b|playstation|xbox|nintendo|epic games|\\briot\\b|blizzard|nuuvem|garena|roblox|free fire|\\bea \\b|\\bgames?\\b => Games

# --- Vestuário ---
~renner|riachuelo|\\bc&a\\b|\\bcea\\b|\\bzara\\b|hering|marisa|centauro|decathlon|\\bnike\\b|adidas|netshoes|youcom|arezzo|havaianas|calcado|\\bshoes?\\b|pernambucanas|vestuario|\\bmodas?\\b|\\bboutique\\b => Vestuário

# --- Lazer ---
~cinema|cinemark|cinepolis|kinoplex|\\buci\\b|ingresso|sympla|eventim|ticket|teatro|\\bshow\\b|parque|museu|\\bclube\\b|bilheteria|boliche|karaoke|livelo => Lazer
`;

export function parseRules(text: string): { rules: Rule[]; errors: string[] } {
  const rules: Rule[] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const t = line.trim();
    if (!t || t.startsWith('#')) return;
    const idx = t.lastIndexOf('=>');
    if (idx < 0) {
      errors.push(`Linha ${i + 1}: falta "=>"`);
      return;
    }
    const pattern = t.slice(0, idx).trim();
    const category = t.slice(idx + 2).trim();
    if (!pattern || !category) {
      errors.push(`Linha ${i + 1}: trecho ou categoria vazio`);
      return;
    }
    const rule: Rule = { pattern, category, line: i + 1 };
    if (pattern.startsWith('~')) {
      try {
        rule.regex = new RegExp(stripAccents(pattern.slice(1).trim()), 'i');
      } catch (e) {
        errors.push(`Linha ${i + 1}: expressão inválida (${(e as Error).message})`);
        return;
      }
    } else {
      rule.pattern = norm(pattern);
    }
    rules.push(rule);
  });
  return { rules, errors };
}

/** Nomes próprios comuns no Brasil (para Pix/maquininha de pessoas físicas). */
const FIRST_NAMES = `maria ana francisco francisca antonio antonia joao jose paulo paula pedro lucas luiz luis luiza luisa carlos carla marcos marcio marcia
gabriel gabriela rafael rafaela daniel daniela danielle daniele marcelo marcela bruno bruna eduardo eduarda felipe rodrigo manoel manuel mateus matheus
andre andrea andreia fernando fernanda fabio fabiana leonardo gustavo guilherme leandro tiago thiago anderson ricardo jorge alexandre alexandra roberto roberta
edson diego vitor victor vitoria sergio claudio claudia julio julia juliana juliane vinicius renato renata raimundo raimunda adriano adriana douglas
igor caio henrique samuel davi david arthur heitor bernardo enzo miguel wesley wellington jefferson cristiano cristiane cristina everton william jonathan
patricia aline sandra camila amanda jessica leticia luciana luciano vanessa mariana larissa beatriz luana rita sonia eliane josefa simone natalia nathalia
debora rosangela jaqueline jacqueline aparecida marlene terezinha teresa lucia raquel angela joana luzia elaine regina sabrina tatiane tatiana isabela isabel isabella
carolina caroline priscila michele michelle kelly viviane monica silvia helena alice laura manuela valentina sophia sofia heloisa lorena livia giovanna giovana
yasmin thais talita tamires karina katia denise cintia gisele pamela elisangela solange rosana edna tania ivone vania lais milena bianca flavia ingrid
emily stefany stephanie sara sarah rebeca rebeka murilo otavio rogerio sandro silvio valter walter wagner wanderson washington nathan natan kaique kaua
erick erik fabricio flavio gilberto hugo ivan joaquim jonas josue kevin lauro leonel mauricio mauro nelson nicolas osvaldo otavio raul reinaldo ronaldo
rubens saulo sebastiao severino tomas valdir vagner benedito benedita cleber cleide clara celia cecilia dayane dayana elis eloisa emanuel emanuela
estela fatima gisela glaucia graziela iara irene ivana jade janaina jordana josiane joyce kamila karen keila lara leila ligia lilian lorraine lucimara
luana luna madalena maiara mara marina marta mayara mirela miriam nadia nair neide noemi olivia paloma poliana rayane rosemary rose samara selma
shirley silvana suelen sueli susana tainara taina valeria vera veronica viviana yara agatha agata alana alessandra alexia aline alicia ariane barbara
rayssa raissa raysa beatris betania bruno camile carina catarina dalva diana edilene elza ester evelyn franciele gabriele gabrielly geovana gislaine helen heloise ines
`;
const NAME_SET = new Set(FIRST_NAMES.split(/\s+/).filter(Boolean));
const NAMES_BY_LEN = [...NAME_SET].sort((a, b) => b.length - a.length);
const PROCESSOR_PREFIX =
  /^(infpay|pag|pagseguro|pagbank|sumup|mp|mercadopago|pix|ppro|ec|stone|ton|picpay|pg|ebanx|zp|sum up|cielo|getnet|rede|payu|asaas|iugu|pagarme|vindi|pay|safrapay|mpago|lojinha|loja)\s*\*\s*/;

/** Extrato do Nubank: a contraparte tem CPF (mascarado) = pessoa física; CNPJ = empresa. */
export function hasPersonDoc(desc: string): boolean {
  if (/\bcnpj\b/i.test(desc)) return false;
  return /\bcpf\b/i.test(desc) || /[•*]{2,3}\.?\d{3}\.\d{3}-?[•*]{2}/.test(desc);
}

/** Descrição que começa com um nome próprio comum (ex.: "Danielledossantos", "Infpay* Larissa"). */
export function looksLikePerson(desc: string): boolean {
  let s = norm(desc).replace(/^(pix\s+(no\s+credito|enviado|recebido)?\s*-?\s*|transferencia\s+(enviada|recebida)(\s+pelo\s+pix)?\s*(\(saldo compartilhado\))?\s*-?\s*)/, '');
  let prefixed = false;
  for (let i = 0; i < 2; i++) {
    const m = PROCESSOR_PREFIX.exec(s);
    if (m) {
      s = s.slice(m[0].length);
      prefixed = true;
    }
  }
  s = s.replace(/^[^a-z]+/, '');
  const word = /^[a-z]+/.exec(s)?.[0] ?? '';
  if (!word) return false;
  if (NAME_SET.has(word)) return true; // nome isolado ("Larissa Souza")
  // nome colado ao sobrenome ("Danielledossantos")
  for (const n of NAMES_BY_LEN) {
    if (n.length >= 4 && word.startsWith(n) && word.length - n.length >= 4) return true;
  }
  return prefixed && NAMES_BY_LEN.some((n) => n.length >= 4 && word.startsWith(n));
}

export function matchRules(text: string, rules: Rule[]): string | null {
  const n = norm(text);
  for (const r of rules) {
    if (r.regex ? r.regex.test(n) : n.includes(r.pattern)) return r.category;
  }
  return null;
}

export interface CategoryContext {
  rules: Rule[];
  overrides: Record<string, string>;
}

/** Categoria de uma transação (escolha do usuário > regras > heurística de pessoa). */
export function categorize(tx: Tx, ctx: CategoryContext): string {
  if (tx.type === 'pagamento' || tx.type === 'fatura') return PAYMENT_CAT;
  if (tx.type === 'investimento') return INVEST_CAT;
  const byKey = (key: string, text: string): string => {
    const o = ctx.overrides[key];
    if (o) return o;
    const r = matchRules(text, ctx.rules);
    if (r) return r;
    if (looksLikePerson(text) || hasPersonDoc(text)) return PEOPLE;
    return UNCLASSIFIED;
  };
  if (tx.type === 'receita') {
    return ctx.overrides[tx.key] ?? INCOME_CAT;
  }
  if (tx.type === 'estorno' && tx.refundOf) {
    // estorno herda a categoria da compra original
    if (ctx.overrides[tx.key]) return ctx.overrides[tx.key];
    const c = byKey(merchantKey(tx.refundOf), tx.refundOf);
    return c === UNCLASSIFIED ? REFUND_CAT : c;
  }
  const c = byKey(tx.key, tx.desc);
  return c === UNCLASSIFIED && tx.type === 'estorno' ? REFUND_CAT : c;
}
