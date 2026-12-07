// Testes do extrato da conta do Nubank nos 3 formatos (PDF por colunas, CSV, OFX) e do
// "saldo compartilhado" da família. Dados inventados, no mesmo layout dos arquivos reais.
import { groupRows } from '../src/core/lines.ts';
import { parseNubankFatura, parsePdfLines } from '../src/core/pdfParse.ts';
import { parseCsvBytes } from '../src/core/tabular.ts';
import { parseOfxText, isOfx } from '../src/core/ofx.ts';
import { analyze, emptyData } from '../src/core/analysis.ts';
import { monthView } from '../src/core/month.ts';
import { categorize, DEFAULT_RULES, fixRules, hasPersonDoc, parseRules, PEOPLE, RULE_FIXES } from '../src/core/categories.ts';
import { INTERNAL_CAT } from '../src/core/people.ts';
import { sanitize } from '../src/ui/storage.ts';
import type { AppData, Statement, TextItem } from '../src/core/types.ts';
import { assert, assertEq, done, test } from './assert.ts';

const enc = (s: string) => new TextEncoder().encode(s);

// --- PDF: monta os blocos de texto como o pdf.js entrega (x, y, largura) -------------------
const DATE_X = 58;
const DESC_X = 120;
const CP_X = 261.8;
const W = 3.8; // largura média de uma letra
function item(page: number, y: number, x: number, str: string, right = false): TextItem {
  const w = str.length * W;
  return { str, page, y, x: right ? 533 - w : x, w, h: 8 };
}

function pdfItems(): TextItem[] {
  const it: TextItem[] = [];
  const header = (p: number) => {
    it.push(item(p, 780, 401, 'Fulano de Tal'), item(p, 768, 365, 'CPF •••.111.222-•• Agência 0001 Conta'), item(p, 756, 492, '1234567-8'));
    it.push(item(p, 705, 57, '01 DE NOVEMBRO DE 2026 a 30 DE NOVEMBRO DE 2026'), item(p, 705, 469, 'VALORES EM R$'));
  };
  const footer = (p: number) => {
    it.push(item(p, 113, 57, 'Tem alguma dúvida? Mande uma mensagem para nosso time de atendimento pelo chat do app'));
    it.push(item(p, 104, 57, 'metropolitanas) ou 0800 000 0000 (demais localidades). Atendimento 24h.'));
    it.push(item(p, 58, 112, 'Extrato gerado dia 01 de dezembro de 2026 às 15:48'), item(p, 57, 512, `${p} de 2`));
  };
  header(1);
  it.push(item(1, 670, 341, 'Saldo inicial'), item(1, 670, 517, '10,00', true));
  it.push(item(1, 650, 341, 'Rendimento líquido'), item(1, 650, 510, '+0,00', true));
  it.push(item(1, 630, 341, 'Total de entradas'), item(1, 630, 490, '+1.300,00', true));
  it.push(item(1, 610, 341, 'Total de saídas'), item(1, 610, 493, '-1.250,00', true));
  it.push(item(1, 590, 341, 'Saldo final do período'), item(1, 590, 512, '60,00', true));
  it.push(item(1, 560, 57, 'Movimentações'));
  // 03 NOV: entradas
  it.push(item(1, 538, DATE_X, '03 NOV 2026'), item(1, 538, DESC_X, 'Total de entradas'), item(1, 538, 494, '+ 1.300,00', true));
  it.push(item(1, 517, DESC_X, 'Transferência recebida pelo Pix'), item(1, 517, CP_X, 'CICLANO SOUZA - •••.333.444-•• - BANCO'), item(1, 517, 0, '300,00', true));
  it.push(item(1, 497, CP_X, 'X S.A. (0001) Agência: 1 Conta: 22919-'), item(1, 477, CP_X, '5'));
  it.push(item(1, 456, DESC_X, 'Movimento automático para'), item(1, 456, CP_X, 'Beltrana Lima Rocha - CPF •••.5556667-••'), item(1, 456, 0, '1.000,00', true));
  it.push(item(1, 436, DESC_X, 'realização de transação'), item(1, 436, CP_X, '- Conta 1111111-1'));
  it.push(item(1, 416, DESC_X, 'compartilhada'));
  // saídas no mesmo dia; a última quebra de página, com descrição e contraparte num bloco só
  it.push(item(1, 390, DESC_X, 'Total de saídas'), item(1, 390, 494, '- 1.250,00', true));
  it.push(item(1, 370, DESC_X, 'Pagamento de boleto efetuado'), item(1, 370, CP_X, 'ENEL DISTRIBUICAO RIO'), item(1, 370, 0, '200,00', true));
  it.push(item(1, 350, DESC_X, '(saldo compartilhado)'));
  it.push(item(1, 330, DESC_X, 'Pagamento de fatura (saldo'), item(1, 330, 0, '1.000,00', true));
  it.push(item(1, 310, DESC_X, 'compartilhado)'));
  const merged = 'Transferência enviada pelo Pix (saldo ' + 'AGUAS DE NITEROI S/A - CNPJ 02.150.336/0001-';
  // o pdf.js juntou as duas colunas: o texto da contraparte começa perto de CP_X
  it.push({ str: merged, page: 1, y: 290, x: DESC_X, w: (CP_X - DESC_X) / 38 * merged.length, h: 8 }, item(1, 290, 0, '50,00', true));
  footer(1);
  header(2);
  it.push(item(2, 673, DESC_X, 'compartilhado)'), item(2, 673, CP_X + 1.6, '66 - Conta 8201-5'));
  footer(2);
  return it;
}

function pdfStatement(): Statement {
  const rows = groupRows(pdfItems());
  return parsePdfLines(
    rows.map((r) => r.text),
    'NU_1234_01NOV2026_30NOV2026.pdf',
    rows,
  );
}

const CSV = [
  'Data,Valor,Identificador,Descrição',
  '03/11/2026,300.00,a1,Transferência recebida pelo Pix - CICLANO SOUZA - •••.333.444-•• - BANCO X S.A. (0001) Agência: 1 Conta: 22919-5',
  '03/11/2026,1000.00,a2,Movimento automático para realização de transação compartilhada - Beltrana Lima Rocha - CPF •••.5556667-•• - Conta 1111111-1',
  '03/11/2026,-200.00,a3,Pagamento de boleto efetuado (saldo compartilhado) - ENEL DISTRIBUICAO RIO',
  '03/11/2026,-1000.00,a4,Pagamento de fatura (saldo compartilhado)',
  '03/11/2026,-50.00,a5,Transferência enviada pelo Pix (saldo compartilhado) - AGUAS DE NITEROI S/A - CNPJ 02.150.336/0001-66 - Conta 8201-5',
].join('\n');

const OFX = `OFXHEADER:100
DATA:OFXSGML
<OFX><SIGNONMSGSRSV1><SONRS><FI><ORG>NU PAGAMENTOS S.A.</ORG><FID>260</FID></FI></SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>0260</BANKID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>
<BANKTRANLIST>
${CSV.split('\n')
  .slice(1)
  .map((l) => {
    const [d, v, id, ...desc] = l.split(',');
    const [dd, mm, yy] = d.split('/');
    return `<STMTTRN>\n<TRNTYPE>${+v < 0 ? 'DEBIT' : 'CREDIT'}</TRNTYPE>\n<DTPOSTED>${yy}${mm}${dd}000000[-3:BRT]</DTPOSTED>\n<TRNAMT>${v}</TRNAMT>\n<FITID>${id}</FITID>\n<MEMO>${desc.join(',').replace(/&/g, '&amp;')}</MEMO>\n</STMTTRN>`;
  })
  .join('\n')}
</BANKTRANLIST><LEDGERBAL><BALAMT>60.00</BALAMT></LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

const view = (st: Statement) => st.txs.map((t) => [t.date, t.amount, t.desc]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

test('PDF do extrato por colunas: descrição e contraparte quebradas, bloco juntado e quebra de página', () => {
  const st = pdfStatement();
  assertEq(st.kind, 'extrato');
  assertEq(st.txs.length, 5);
  const descs = st.txs.map((t) => t.raw);
  assert(descs.includes('Movimento automático para realização de transação compartilhada - Beltrana Lima Rocha - CPF •••.5556667-•• - Conta 1111111-1'), descs.join(' | '));
  assert(descs.includes('Transferência enviada pelo Pix (saldo compartilhado) - AGUAS DE NITEROI S/A - CNPJ 02.150.336/0001-66 - Conta 8201-5'), descs.join(' | '));
  assert(descs.includes('Transferência recebida pelo Pix - CICLANO SOUZA - •••.333.444-•• - BANCO X S.A. (0001) Agência: 1 Conta: 22919-5'), descs.join(' | '));
  assert(!descs.some((d) => /metropolitanas|Atendimento|VALORES/.test(d)), 'rodapé/cabeçalho não entram na descrição');
  assert(st.checks.length > 0 && st.checks.every((c) => c.expected === c.actual), JSON.stringify(st.checks));
});

test('PDF, CSV e OFX do mesmo extrato dão as mesmas movimentações e o mesmo id', () => {
  const pdf = pdfStatement();
  const csv = parseCsvBytes(enc(CSV), 'NU_1234_01NOV2026_30NOV2026.csv');
  assert(isOfx(OFX), 'reconhece OFX');
  const ofx = parseOfxText(OFX, 'extrato.ofx');
  assertEq(ofx.source, 'ofx');
  assertEq(ofx.bank, 'nubank');
  assertEq(view(pdf), view(csv));
  assertEq(view(ofx), view(csv));
  assertEq(pdf.id, csv.id);
  assertEq(ofx.id, csv.id);
  assertEq([ofx.summary.openingBalance, ofx.summary.closingBalance], [1000, 6000], 'saldo final do OFX e inicial calculado');
});

test('OFX de cartão vira fatura com compra positiva', () => {
  const text = `OFXHEADER:100\n<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><BANKTRANLIST>
<STMTTRN><DTPOSTED>20261105</DTPOSTED><TRNAMT>-45.90</TRNAMT><FITID>c1</FITID><MEMO>Padaria Boa</MEMO></STMTTRN>
<STMTTRN><DTPOSTED>20261110</DTPOSTED><TRNAMT>-12.00</TRNAMT><FITID>c2</FITID><MEMO>Uber</MEMO></STMTTRN>
<STMTTRN><DTPOSTED>20261112</DTPOSTED><TRNAMT>300.00</TRNAMT><FITID>c3</FITID><MEMO>Pagamento recebido</MEMO></STMTTRN>
</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;
  const st = parseOfxText(text, 'Nubank_2026-12-06.ofx');
  assertEq(st.kind, 'fatura');
  assertEq(st.txs.map((t) => [t.amount, t.type]), [[4590, 'compra'], [1200, 'compra'], [-30000, 'pagamento']]);
});

test('saldo compartilhado: “Movimento automático” não é renda nem gasto, e o saldo fecha', () => {
  const data: AppData = emptyData();
  const st = parseCsvBytes(enc(CSV), 'NU_1234_01NOV2026_30NOV2026.csv');
  st.summary = { openingBalance: 1000, closingBalance: 6000 };
  data.statements = [st];
  const a = analyze(st, { data });
  const move = a.txs.find((t) => t.raw.startsWith('Movimento automático'))!;
  assertEq(move.category, INTERNAL_CAT);
  assertEq(move.internal, true);
  assertEq(a.income, 30000, 'só o Pix de fora é renda');
  assertEq(a.spend, 25000, 'boleto + Pix da água');
  assertEq(a.internal, -100000);
  const result = 1000 + a.income - (a.spend + a.cardBills + a.invest + a.internal);
  assertEq(result, 6000, 'saldo inicial + entradas − saídas = saldo final');
  assertEq(monthView(data, '2026-11').income, 30000);
});

test('família: quem mandou pelo saldo compartilhado aparece do lado dela', () => {
  const data: AppData = emptyData();
  const st = parseCsvBytes(enc(CSV), 'NU_1234_01NOV2026_30NOV2026.csv');
  data.statements = [st];
  data.people = [
    { id: 'p:eu', name: 'Fulano de Tal', aliases: [], cards: [] },
    { id: 'p:esposa', name: 'Beltrana Rocha', aliases: [], cards: [] },
  ];
  data.owners = { [st.id]: 'p:eu' };
  const people = monthView(data, '2026-11').people;
  const eu = people.find((p) => p.id === 'p:eu')!;
  const esposa = people.find((p) => p.id === 'p:esposa')!;
  assertEq([eu.receivedInternal, esposa.sentInternal], [100000, 100000]);
  assertEq(eu.income, 30000);
});

test('categorias: “pagamento” não é Games; água; Pix para CPF é pessoa', () => {
  const rules = parseRules(DEFAULT_RULES).rules;
  const cat = (desc: string) =>
    categorize({ id: 'x', date: '2026-11-03', desc, raw: desc, amount: 100, type: 'compra', key: desc.toLowerCase() } as never, { rules, overrides: {} });
  assert(cat('Pagamento de boleto efetuado (saldo compartilhado) - ACADEMIA X LTDA') !== 'Games', 'pagamento ≠ Games');
  assert(cat('Fulana - •••.080.447-•• - NU PAGAMENTOS - IP (0260)') !== 'Games', 'NU PAGAMENTOS ≠ Games');
  assertEq(cat('Steam Games'), 'Games');
  assertEq(cat('Transferência enviada pelo Pix (saldo compartilhado) - AGUAS DE NITEROI S/A - CNPJ 02.150.336/0001-66'), 'Contas e telefonia');
  assertEq(cat('Transferência enviada pelo Pix (saldo compartilhado) - FULANA DE TAL - CPF •••.446.797-•• - Conta 1-1'), PEOPLE);
  assertEq(cat('KAMYLLE XYZ - •••.006.147-•• - CAIXA ECONOMICA FEDERAL (0104)'), PEOPLE);
  assertEq(hasPersonDoc('IN JUNIOR - CNPJ 23.916.843/0001-38'), false);
});

test('regras salvas com o erro antigo são corrigidas ao abrir', () => {
  const [oldGames, newGames] = RULE_FIXES[0];
  const saved = `# minhas regras\nuber => Transporte\n${oldGames}\n`;
  const fixed = fixRules(saved);
  assert(fixed.includes(newGames) && !fixed.includes(oldGames), fixed);
  assert(fixed.includes('uber => Transporte'), 'mantém as regras do usuário');
  assertEq(fixRules(fixed), fixed, 'idempotente');
  assertEq(sanitize({ statements: [], rulesText: saved }).rulesText, fixed);
  assert(DEFAULT_RULES.includes(newGames), 'padrão já vem corrigido');
});

test('fatura: total a pagar vem do RESUMO, não da simulação de parcelamento', () => {
  const lines = [
    'Esta é a sua fatura de dezembro, no valor de',
    'R$ 300,00',
    'FATURA 07 DEZ 2026 EMISSÃO E ENVIO 29 NOV 2026',
    '2. Parcele a sua fatura',
    'Total a pagar R$ 327,15 R$ 347,90',
    'RESUMO DA FATURA ATUAL',
    'Fatura anterior R$ 500,00',
    'Pagamento recebido −R$ 600,00',
    'Total de compras de todos os cartões, 30 OUT a 29 NOV R$ 390,00',
    'Outros lançamentos R$ 10,00',
    'Total a pagar R$ 300,00',
    'TRANSAÇÕES DE 30 OUT A 29 NOV',
    'Fulano de Tal R$ 400,00',
    '05 NOV Loja A R$ 390,00',
    '06 NOV IOF de compra internacional R$ 10,00',
    'Pagamentos −R$ 600,00',
    '31 OUT Pagamento em 31 OUT −R$ 500,00',
    '13 NOV Pagamento em 13 NOV −R$ 100,00',
  ];
  const st = parseNubankFatura(lines, 'Nubank_2026-12-07.pdf');
  assertEq(st.summary.totalDue, 30000);
  assertEq(st.summary.purchasesTotal, 39000);
  assert(st.checks.length >= 4 && st.checks.every((c) => c.expected === c.actual), JSON.stringify(st.checks));
});

test('categorias novas: supermarket, bebidas, pet, laser, lanches, Google One, Premiere, Meli+', () => {
  const rules = parseRules(DEFAULT_RULES).rules;
  const cat = (desc: string) =>
    categorize({ id: 'x', date: '2026-11-03', desc, raw: desc, amount: 100, type: 'compra', key: desc.toLowerCase() } as never, { rules, overrides: {} });
  assertEq(
    ['Supermarket', 'Imperio das Bebidas', 'Americanpet', 'P6espacolaserrj', 'Shopping Hair', 'Pastel do Chorinho', 'Coletivo Gelatos', 'Google Google*One 01m', 'Google Premiere', 'Mp *Melimais'].map(cat),
    ['Mercado', 'Mercado', 'Pets e veterinário', 'Beleza', 'Beleza', 'Restaurantes e delivery', 'Restaurantes e delivery', 'Streaming e apps', 'Streaming e apps', 'Streaming e apps'],
  );
  assertEq(cat('Carpete Novo'), 'A classificar', 'pet no meio da palavra não é pet');
});

await done();
