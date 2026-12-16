// Fatura aberta: o Nubank só exporta OFX/CSV dela. Vencimento e titular vêm do histórico; quando o PDF
// (fechado) chega, ele substitui o arquivo e as anotações seguem a mesma compra.
import { parseRows } from '../src/core/tabular.ts';
import { parseOfxText } from '../src/core/ofx.ts';
import { placeStatement } from '../src/core/build.ts';
import { carryNotes, inferDueDate, inferHolders, isOpenFatura } from '../src/core/openbill.ts';
import type { Statement } from '../src/core/types.ts';
import { assert, assertEq, done, test } from './assert.ts';

// fatura fechada (com titular por compra, como no PDF): compras de out, vence 07/nov
const closedOct = (): Statement =>
  parseRows(
    [
      ['date', 'title', 'amount', 'titular'],
      ['2026-10-03', 'Mercado Bom Preco', '300.00', 'Douglas'],
      ['2026-10-05', 'Loja Roupa Bonita', '120.00', 'Tainara'],
      ['2026-10-06', 'Celular Top - Parcela 1/10', '200.00', 'Tainara'],
      ['2026-10-08', 'Padaria Sol', '25.00', 'Douglas'],
      ['2026-10-09', 'Padaria Sol', '18.00', 'Tainara'],
    ],
    { fileName: 'Nubank_2026-11-07.csv', source: 'csv', bank: 'nubank', kind: 'fatura' },
  );

const ofxCard = (lines: [string, string, string][]) => `OFXHEADER:100
DATA:OFXSGML
<OFX><SIGNONMSGSRSV1><SONRS><FI><ORG>NU PAGAMENTOS S.A.</ORG><FID>260</FID></FI></SONRS></SIGNONMSGSRSV1>
<CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><BANKTRANLIST>
${lines.map(([d, v, m], i) => `<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${d.replace(/-/g, '')}000000[-3:BRT]<TRNAMT>${v}<FITID>x${i}<MEMO>${m}</STMTTRN>`).join('\n')}
</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;

// fatura aberta de nov, exportada em OFX sem data no nome do arquivo
const openNov = () =>
  parseOfxText(
    ofxCard([
      ['2026-11-02', '-50.00', 'Mercado Bom Preco'],
      ['2026-11-04', '-200.00', 'Celular Top - Parcela 2/10'],
      ['2026-11-05', '-80.00', 'Loja Roupa Bonita'],
      ['2026-11-06', '-9.00', 'Padaria Sol'],
    ]),
    'fatura-aberta.ofx',
  );

test('fatura aberta em OFX ganha o vencimento pelo histórico', () => {
  const hist = [closedOct()];
  assertEq(hist[0].dueDate, '2026-11-07');
  const st = openNov();
  assertEq(st.kind, 'fatura');
  assertEq(st.dueDate, undefined, 'o OFX não traz vencimento');
  assertEq(st.period, '2026-11');
  assertEq(inferDueDate(hist, st), '2026-12-07', 'mesmo dia e mesma distância das outras faturas');
  st.dueDate = inferDueDate(hist, st);
  assert(isOpenFatura(st, '2026-11-20'), 'aberta antes de vencer');
  assert(!isOpenFatura(st, '2026-12-08'), 'depois do vencimento não é mais "aberta"');
  assert(!isOpenFatura(hist[0], '2026-11-01') || hist[0].source !== 'pdf', 'PDF nunca é aberta');
});

test('titular pelo histórico: parcela segue quem comprou; loja de uma pessoa só vai para ela', () => {
  const hist = [closedOct()];
  const st = openNov();
  const n = inferHolders(hist, st);
  const by = Object.fromEntries(st.txs.map((t) => [t.desc, t.holder ?? '']));
  assertEq(by['Mercado Bom Preco'], 'Douglas');
  assertEq(by['Loja Roupa Bonita'], 'Tainara');
  assertEq(st.txs.find((t) => t.inst)?.holder, 'Tainara', 'parcela 2/10 da compra da Tainara');
  assertEq(by['Padaria Sol'], '', 'loja usada pelos dois: fica sem titular (vale o dono da fatura)');
  assertEq(n, 3);
});

test('PDF fechado substitui a fatura aberta e as anotações seguem a mesma compra', () => {
  const hist = [closedOct()];
  const open = openNov();
  open.dueDate = inferDueDate(hist, open);
  const placedOpen = placeStatement(hist, open);
  assertEq(placedOpen.replaces, undefined);
  const existing = [...hist, placedOpen.st];
  const roupa = placedOpen.st.txs.find((t) => t.desc === 'Loja Roupa Bonita')!;
  const notes = { [roupa.id]: { person: 'p:tainara', tags: ['presente'] } };
  // a fatura fechada vem em outra ordem e com descrição um pouco diferente
  const closed = parseRows(
    [
      ['date', 'title', 'amount', 'titular'],
      ['2026-11-01', 'Farmacia Boa', '40.00', 'Douglas'],
      ['2026-11-05', 'LOJA ROUPA BONITA', '80.00', 'Tainara'],
      ['2026-11-02', 'Mercado Bom Preco', '50.00', 'Douglas'],
      ['2026-11-04', 'Celular Top - Parcela 2/10', '200.00', 'Tainara'],
      ['2026-11-06', 'Padaria Sol', '9.00', 'Douglas'],
    ],
    { fileName: 'Nubank_2026-12-07.csv', source: 'csv', bank: 'nubank', kind: 'fatura' },
  );
  const placed = placeStatement(existing, closed);
  assertEq(placed.replaces, placedOpen.st.id, 'substitui (não vira uma segunda fatura do mês)');
  const moved = carryNotes(notes, placedOpen.st, placed.st)!;
  const target = placed.st.txs.find((t) => t.amount === 8000)!;
  assertEq(moved[target.id]?.tags?.[0], 'presente', 'a anotação foi para a compra da loja de roupa');
  assertEq(Object.keys(moved).length, 1);
  assert(!(roupa.id in moved) || roupa.id === target.id, 'o id antigo não carrega a anotação para outra compra');
});

done();
