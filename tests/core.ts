// Testes do núcleo: textos, datas, valores, parcelas, categorias, CSV e PDF (linhas).
import { cleanDescription, merchantKey, parseDate, parseMoney, splitInstallment } from '../src/core/text.ts';
import { categorize, DEFAULT_RULES, looksLikePerson, parseRules, PEOPLE, UNCLASSIFIED } from '../src/core/categories.ts';
import { buildTx } from '../src/core/build.ts';
import { decodeText, detectSeparator, parseCsvBytes, parseCsvText } from '../src/core/tabular.ts';
import { groupLines } from '../src/core/lines.ts';
import { parseNubankFatura, parsePdfLines } from '../src/core/pdfParse.ts';
import { analyze, emptyData } from '../src/core/analysis.ts';
import type { TextItem } from '../src/core/types.ts';
import { assert, assertEq, done, test } from './assert.ts';

test('valores BR e US', () => {
  assertEq(parseMoney('1.234,56'), 123456);
  assertEq(parseMoney('R$ 58,64'), 5864);
  assertEq(parseMoney('−R$ 1.500,00'), -150000);
  assertEq(parseMoney('-R$ 10,00'), -1000);
  assertEq(parseMoney('1,234.56'), 123456);
  assertEq(parseMoney('-58.64'), -5864);
  assertEq(parseMoney('58.6'), 5860);
  assertEq(parseMoney('1.234'), 123400);
  assertEq(parseMoney('(12,00)'), -1200);
  assertEq(parseMoney('12,00 D'), -1200);
  assertEq(parseMoney(12.5), 1250);
  assertEq(parseMoney('abc'), null);
});

test('datas', () => {
  assertEq(parseDate('2026-11-30'), '2026-11-30');
  assertEq(parseDate('30/11/2026'), '2026-11-30');
  assertEq(parseDate('30/11/26'), '2026-11-30');
  assertEq(parseDate(46356), '2026-11-30');
  assertEq(parseDate(new Date(2026, 10, 30)), '2026-11-30');
  assertEq(parseDate('31/02/2026'), null);
  assertEq(parseDate('30 NOV', 2026), '2026-11-30');
});

test('parcelas no fim da descrição', () => {
  assertEq(splitInstallment('Loja - Parcela 2/3'), { desc: 'Loja', inst: { n: 2, total: 3 } });
  assertEq(splitInstallment('LOJA PARC 02/03'), { desc: 'LOJA', inst: { n: 2, total: 3 } });
  assertEq(splitInstallment('LOJA 02/10'), { desc: 'LOJA', inst: { n: 2, total: 10 } });
  assertEq(splitInstallment('LOJA 15/11').inst, undefined); // não é parcela (n > total)
  assertEq(cleanDescription('Mercadolivre*3produtos - Parcela 2/3'), 'Mercadolivre*3produtos');
});

test('chave do estabelecimento', () => {
  assertEq(merchantKey('Drogasil 1234567'), 'drogasil');
  assertEq(merchantKey('Uber *Trip Help.Uber.Com'), 'uber trip help uber com');
  assertEq(merchantKey('Pão de Açúcar - Parcela 1/2'), 'pao de acucar');
  assertEq(merchantKey('99app *99app'), '99app 99app');
});

const { rules, errors } = parseRules(DEFAULT_RULES);
const ctx = { rules, overrides: {} as Record<string, string> };
const cat = (desc: string, amount = 1000) => categorize(buildTx('x', { date: '2026-11-01', raw: desc, amount }, 'fatura'), ctx);

test('regras padrão compilam', () => {
  assertEq(errors, []);
  assert(rules.length > 50, 'poucas regras');
});

test('ordem das regras e trechos ambíguos', () => {
  assertEq(cat('Mercadolivre*3produtos'), 'Compras online');
  assertEq(cat('Mercado Livre'), 'Compras online');
  assertEq(cat('Supermercado Dia'), 'Mercado');
  assertEq(cat('Mercado São Jorge'), 'Mercado');
  assertEq(cat('Ifd*Ifood Club'), 'Streaming e apps');
  assertEq(cat('Ifd*Burger House'), 'Restaurantes e delivery');
  assertEq(cat('Ifood *Restaurante'), 'Restaurantes e delivery');
  assertEq(cat('Uber *One Membership'), 'Streaming e apps');
  assertEq(cat('Uber *Trip Help.Uber.Com'), 'Transporte');
  assertEq(cat('Uber Eats'), 'Restaurantes e delivery');
  assertEq(cat('99app *99app'), 'Transporte');
  assertEq(cat('Tim Celular'), 'Internet e telefone');
  assertEq(cat('Estimulo Papelaria'), 'Educação');
  assertEq(cat('Amil Saude'), 'Saúde e farmácia');
  assertEq(cat('Familia Doces'), UNCLASSIFIED);
  assertEq(cat('Oi Fibra'), 'Internet e telefone');
  assertEq(cat('Oikos Moveis'), 'Casa');
  assertEq(cat('Amazon Prime Canais'), 'Streaming e apps');
  assertEq(cat('Amazon Marketplace'), 'Compras online');
  assertEq(cat('Wellhub Gympass'), 'Academia');
  assertEq(cat('IOF de compra internacional'), 'Encargos e IOF');
  assertEq(cat('Airbnb * Hmxyz'), 'Viagem');
  assertEq(cat('Steamgames.Com'), 'Games');
  assertEq(cat('Petz'), 'Pets e veterinário');
  assertEq(cat('Drogasil'), 'Saúde e farmácia');
  assertEq(cat('Posto Ipiranga'), 'Combustível');
  assertEq(cat('Porto Seguro Auto'), 'Seguros');
});

test('heurística de pessoas', () => {
  assert(looksLikePerson('Danielledossantos'), 'Danielledossantos');
  assert(looksLikePerson('Infpay* Larissa'), 'Infpay* Larissa');
  assert(looksLikePerson('Pag*Joaosilva'), 'Pag*Joaosilva');
  assert(looksLikePerson('Maria Aparecida Souza'), 'Maria Aparecida');
  assert(!looksLikePerson('Mariscos Bar'), 'Mariscos');
  assert(!looksLikePerson('Anapolis Pneus'), 'Anapolis');
  assertEq(cat('Danielledossantos'), PEOPLE);
});

test('estorno herda a categoria da compra original', () => {
  assertEq(cat('Estorno de "Petz"', -1000), 'Pets e veterinário');
  const tx = buildTx('x', { date: '2026-11-01', raw: 'Estorno de "Loja Nova"', amount: -1000 }, 'fatura');
  assertEq(tx.type, 'estorno');
  const c2 = categorize(tx, { rules, overrides: { 'loja nova': 'Casa' } });
  assertEq(c2, 'Casa');
});

test('escolha do usuário tem prioridade sobre regras', () => {
  const tx = buildTx('x', { date: '2026-11-01', raw: 'Supermercado Dia', amount: 1000 }, 'fatura');
  assertEq(categorize(tx, { rules, overrides: { [tx.key]: 'Casa' } }), 'Casa');
});

test('regras do usuário: regex e erros', () => {
  const r = parseRules('~^abc\\d+ => Teste\nloja x => Outra\nsem seta');
  assertEq(r.rules.length, 2);
  assertEq(r.errors.length, 1);
});

test('CSV: separador, BOM, aspas, windows-1252', () => {
  assertEq(detectSeparator('a;b;c\n1;2;3\n'), ';');
  assertEq(detectSeparator('a,b,c\n1,2,3\n'), ',');
  assertEq(detectSeparator('a\tb\tc\n1\t2\t3\n'), '\t');
  assertEq(parseCsvText('a,b\n"x, y","1,5"\n')[1], ['x, y', '1,5']);
  const bom = new Uint8Array([0xef, 0xbb, 0xbf, 0x61]);
  assertEq(decodeText(bom), 'a');
  const latin = new Uint8Array([0x50, 0xe3, 0x6f]); // "Pão" em windows-1252
  assertEq(decodeText(latin), 'Pão');
});

test('CSV do Nubank (date,title,amount)', () => {
  const csv = 'date,title,amount\n2026-11-03,Netflix.Com,44.90\n2026-11-05,Pagamento recebido,-1500.00\n2026-09-07,Mercadolivre*3produtos - Parcela 3/3,58.64\n';
  const st = parseCsvBytes(new TextEncoder().encode(csv), 'Nubank_2026-12-06.csv');
  assertEq(st.kind, 'fatura');
  assertEq(st.bank, 'nubank');
  assertEq(st.period, '2026-11');
  assertEq(st.txs.map((t) => t.type), ['compra', 'pagamento', 'compra']);
  assertEq(st.txs[2].inst, { n: 3, total: 3 });
});

test('CSV com preâmbulo, ; e valores negativos (inverte sinal)', () => {
  const csv = [
    'Banco Exemplo;;',
    'Fatura do cartão;;',
    ';;',
    'Data;Lançamento;Valor (R$);Valor (US$)',
    '01/11/2026;PADARIA DO ZE;-12,50;0',
    '02/11/2026;POSTO SHELL;-200,00;0',
    '03/11/2026;ESTORNO LOJA;30,00;0',
  ].join('\r\n');
  const st = parseCsvBytes(new TextEncoder().encode(csv), 'fatura.csv');
  assertEq(st.txs.map((t) => t.amount), [1250, 20000, -3000]);
  assertEq(st.txs[2].type, 'estorno');
});

test('CSV sem cabeçalho: colunas deduzidas pelo conteúdo', () => {
  const csv = '01/11/2026,Padaria do Zé,12.50\n02/11/2026,Posto Shell,200.00\n03/11/2026,Farmácia,30.00\n';
  const st = parseCsvBytes(new TextEncoder().encode(csv), 'x.csv');
  assertEq(st.txs.length, 3);
  assertEq(st.txs[1].desc, 'Posto Shell');
});

test('CSV de extrato do Nubank (Data,Valor,Identificador,Descrição)', () => {
  const csv = [
    'Data,Valor,Identificador,Descrição',
    '01/11/2026,5200.00,a1,Transferência recebida pelo Pix - EMPRESA EXEMPLO LTDA - 12.345.678/0001-90',
    '01/11/2026,-2800.00,a2,Pagamento de fatura',
    '03/11/2026,-23.50,a3,Compra no débito - PADARIA PAO QUENTE',
    '03/11/2026,-150.00,a4,Transferência enviada pelo Pix - MARIANA COSTA - •••.123.456-••',
    '03/11/2026,-500.00,a5,Aplicação RDB',
  ].join('\n');
  const st = parseCsvBytes(new TextEncoder().encode(csv), 'NU_123_01NOV2026_30NOV2026.csv');
  assertEq(st.kind, 'extrato');
  assertEq(st.txs.map((t) => t.type), ['receita', 'fatura', 'compra', 'compra', 'investimento']);
  const data = emptyData();
  data.statements = [st];
  const a = analyze(st, { data });
  assertEq(a.spend, 17350);
  assertEq(a.income, 520000);
  assertEq(a.cardBills, 280000);
  assertEq(a.txs[3].category, PEOPLE);
  assertEq(a.txs[2].category, 'Restaurantes e delivery');
});

test('linhas do PDF: tolerância de 1px e ordem por X', () => {
  const items: TextItem[] = [
    { str: 'R$ 58,64', x: 500, y: 700, h: 9, w: 40, page: 1 },
    { str: '30 OUT', x: 40, y: 700, h: 9, w: 25, page: 1 },
    { str: 'Loja - Parcela 2/3', x: 150, y: 701, h: 9, w: 80, page: 1 },
    { str: '•••• 6940', x: 90, y: 701, h: 9, w: 40, page: 1 },
    { str: 'outra linha', x: 40, y: 685, h: 9, w: 40, page: 1 },
  ];
  assertEq(groupLines(items), ['30 OUT •••• 6940 Loja - Parcela 2/3 R$ 58,64', 'outra linha']);
});

test('fatura Nubank por linhas: seções, sinal unicode, ano anterior, simulação ignorada', () => {
  const lines = [
    'FATURA 06 JAN 2027 EMISSÃO E ENVIO 29 DEZ 2026',
    'Fatura anterior R$ 100,00',
    'Pagamento recebido −R$ 100,00',
    'Total de compras de todos os cartões R$ 160,00',
    'Outros lançamentos R$ 0,00',
    'Total a pagar R$ 160,00',
    '06 JAN Parcela 1 de 12 R$ 999,00',
    'TRANSAÇÕES DE 29 NOV A 29 DEZ',
    'Fulano de Tal R$ 160,00',
    '30 NOV •••• 6940 Loja A - Parcela 2/3 R$ 60,00',
    '02 DEZ Loja B R$ 120,00',
    '03 DEZ •••• 6940 Estorno de "Loja B" −R$ 20,00',
    'Pagamentos −R$ 100,00',
    '05 DEZ Pagamento em 05 DEZ −R$ 100,00',
  ];
  const st = parseNubankFatura(lines, 'x.pdf');
  assertEq(st.period, '2026-12');
  assertEq(st.txs.length, 4);
  assertEq(st.txs[0].date, '2026-11-30');
  assertEq(st.txs[0].holder, 'Fulano de Tal');
  assertEq(st.txs[2].amount, -2000);
  assertEq(st.txs[3].type, 'pagamento');
  assertEq(st.checks.every((c) => c.expected === c.actual), true);
});

test('fatura com compra de dezembro do ano anterior (mês > fechamento)', () => {
  const lines = ['EMISSÃO E ENVIO 29 NOV 2026', 'TRANSAÇÕES', 'Titular R$ 10,00', '10 DEZ Notebook - Parcela 12/12 R$ 10,00'];
  const st = parsePdfLines(lines, 'x.pdf');
  assertEq(st.txs[0].date, '2025-12-10');
});

test('PDF genérico (DD/MM descrição valor)', () => {
  const lines = ['Banco X - Fatura', 'Vencimento 10/12/2026', '05/11 PADARIA CENTRAL 12,50', '06/11 PAGAMENTO EFETUADO 300,00-', '07/11 LOJA PARC 01/03 100,00'];
  const st = parsePdfLines(lines, 'x.pdf');
  assertEq(st.bank, 'generico');
  assertEq(st.txs.map((t) => [t.date, t.type, t.amount]), [
    ['2026-11-05', 'compra', 1250],
    ['2026-11-06', 'pagamento', -30000],
    ['2026-11-07', 'compra', 10000],
  ]);
  assertEq(st.txs[2].inst, { n: 1, total: 3 });
});

test('assinaturas: conhecidas, recorrência, duplicadas e streaming caro', () => {
  const mk = (period: string, rows: [string, string, number, string?][]) => {
    const csv = 'date,title,amount,portador\n' + rows.map((r) => r.join(',')).join('\n');
    const due = `${period}-06`;
    return parseCsvBytes(new TextEncoder().encode(csv), `Nubank_${due}.csv`);
  };
  const oct = mk('2026-11', [['2026-10-10', 'Academia Corpo Livre', 99.9, 'Ana'], ['2026-10-11', 'Loja Aleatoria', 50, 'Ana']]);
  const nov = mk('2026-12', [
    ['2026-11-10', 'Academia Corpo Livre', 104.9, 'Ana'],
    ['2026-11-11', 'Loja Aleatoria', 80, 'Ana'],
    ['2026-11-12', 'Netflix.Com', 44.9, 'Ana'],
    ['2026-11-13', 'Netflix.Com', 44.9, 'Bia'],
    ['2026-11-14', 'Disney Plus', 279.9, 'Ana'],
    ['2026-11-15', 'Padaria Pao Doce', 12, 'Ana'],
  ]);
  const data = emptyData();
  data.statements = [oct, nov];
  const a = analyze(nov, { data });
  const keys = a.subscriptions.map((s) => s.key).sort();
  assertEq(keys, ['academia corpo livre', 'disney plus', 'netflix com']);
  assert(a.alerts.some((x) => /cobrada 2× em portadores diferentes/.test(x)), 'alerta de duplicada');
  assert(a.alerts.some((x) => /acima de R\$ 150/.test(x)), 'alerta streaming caro');
  data.subs = { 'academia corpo livre': false, 'padaria pao doce': true };
  const b = analyze(nov, { data });
  assertEq(b.subscriptions.map((s) => s.key).sort(), ['disney plus', 'netflix com', 'padaria pao doce']);
});

done();
