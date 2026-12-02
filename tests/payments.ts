// Casos unitários da separação de pagamentos (fatura anterior × adiantamentos).
import { amountDue, splitPayments } from '../src/core/payments.ts';
import { analyze, emptyData } from '../src/core/analysis.ts';
import { parseRows } from '../src/core/tabular.ts';
import type { Statement } from '../src/core/types.ts';
import { assertEq, done, test } from './assert.ts';

const P = (id: string, date: string, reais: number) => ({ id, date, amount: Math.round(reais * 100) });

test('anterior paga em 2 partes', () => {
  const s = splitPayments([P('b', '2026-11-10', 1800), P('a', '2026-11-05', 1000)], 280000);
  assertEq(s.allocations.map((a) => `${a.id}:${a.role}`).join(' '), 'a:anterior b:anterior');
  assertEq(s.previousPaid, 280000);
  assertEq(s.advances, 0);
  assertEq(s.previousUnpaid, 0);
  assertEq(amountDue(150000, s), 150000);
});

test('pagamento misto cruza o limite', () => {
  const s = splitPayments([P('a', '2026-11-05', 1500), P('b', '2026-11-20', 1500)], 280000);
  assertEq(s.allocations.map((a) => `${a.id}:${a.role}`).join(' '), 'a:anterior b:misto');
  assertEq(s.allocations[1].toPrevious, 130000);
  assertEq(s.allocations[1].toCurrent, 20000);
  assertEq(s.advances, 20000);
  assertEq(amountDue(278374, s), 258374);
});

test('pagamento com valor exato do saldo anterior é ele, mesmo não sendo o primeiro', () => {
  const s = splitPayments([P('adiant', '2026-11-02', 500), P('fatura', '2026-11-06', 2800)], 280000);
  assertEq(s.allocations.map((a) => `${a.id}:${a.role}`).join(' '), 'adiant:adiantamento fatura:anterior');
  assertEq(s.advances, 50000);
});

test('anterior paga parcialmente', () => {
  const s = splitPayments([P('a', '2026-11-05', 2000)], 280000);
  assertEq(s.allocations[0].role, 'anterior');
  assertEq(s.previousUnpaid, 80000);
  assertEq(s.advances, 0);
  assertEq(amountDue(100000, s), 180000);
});

test('sem pagamentos e anterior em aberto', () => {
  const s = splitPayments([], 50000);
  assertEq(amountDue(100000, s), 150000);
});

test('saldo anterior desconhecido deixa pagamentos indefinidos', () => {
  const s = splitPayments([P('a', '2026-11-05', 100)], undefined);
  assertEq(s.allocations[0].role, 'indefinido');
  assertEq(amountDue(100000, s), undefined);
});

test('saldo anterior credor (negativo) reduz o total', () => {
  const s = splitPayments([P('a', '2026-11-05', 100)], -2000);
  assertEq(s.allocations[0].role, 'adiantamento');
  assertEq(amountDue(100000, s), 100000 - 10000 - 2000);
});

function csvFatura(name: string, rows: [string, string, number][]): Statement {
  return parseRows([['date', 'title', 'amount'], ...rows.map(([d, t, v]) => [d, t, v])], { fileName: name, source: 'csv' });
}

test('CSV usa o total a pagar da fatura anterior do histórico', () => {
  const data = emptyData();
  const out: Statement = csvFatura('Nubank_2026-11-06.csv', [
    ['2026-10-02', 'Mercado Bom Preço', 2000],
    ['2026-10-10', 'Netflix.Com', 800],
  ]);
  out.summary.totalDue = 280000; // fatura anterior importada em PDF (com total impresso)
  const nov = csvFatura('Nubank_2026-12-06.csv', [
    ['2026-11-05', 'Pagamento recebido', -1500],
    ['2026-11-20', 'Pagamento recebido', -1500],
    ['2026-11-12', 'Posto Shell', 250],
    ['2026-11-13', 'Petz', 189.9],
  ]);
  assertEq(out.period, '2026-10');
  assertEq(nov.period, '2026-11');
  data.statements = [out, nov];
  const a = analyze(nov, { data });
  assertEq(a.previousSource, 'historico');
  assertEq(a.payments.previousBalance, 280000);
  assertEq(a.payments.advances, 20000);
  assertEq(a.spend, 43990);
  assertEq(a.due, 43990 - 20000);
});

test('CSV encadeado: fatura anterior também em CSV (total calculado)', () => {
  const data = emptyData();
  const sep = csvFatura('Nubank_2026-10-06.csv', [['2026-09-10', 'Mercado', 1000]]);
  sep.summary.previousBalance = 0;
  const out = csvFatura('Nubank_2026-11-06.csv', [
    ['2026-10-05', 'Pagamento recebido', -1000],
    ['2026-10-10', 'Mercado', 500],
  ]);
  const nov = csvFatura('Nubank_2026-12-06.csv', [
    ['2026-11-05', 'Pagamento recebido', -500],
    ['2026-11-10', 'Mercado', 300],
  ]);
  data.statements = [sep, out, nov];
  const a = analyze(nov, { data });
  assertEq(a.payments.previousBalance, 50000);
  assertEq(a.due, 30000);
});

test('gasto nunca é afetado por pagamentos', () => {
  const data = emptyData();
  const base: [string, string, number][] = [
    ['2026-11-12', 'Posto Shell', 250],
    ['2026-11-13', 'Estorno de "Petz"', -50],
    ['2026-11-14', 'IOF de compra internacional', 2.1],
  ];
  const a1 = csvFatura('a.csv', base);
  const a2 = csvFatura('b.csv', [...base, ['2026-11-05', 'Pagamento recebido', -3000], ['2026-11-06', 'Pagamento de fatura', -10]]);
  data.statements = [a1];
  const r1 = analyze(a1, { data });
  data.statements = [a2];
  const r2 = analyze(a2, { data });
  assertEq(r1.spend, 20210);
  assertEq(r2.spend, 20210);
  assertEq(r2.byCategory.reduce((s, b) => s + b.value, 0), 20210);
});

done();
