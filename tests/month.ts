// Testes da visão do mês e dos orçamentos.
import { parseCsvBytes } from '../src/core/tabular.ts';
import { emptyData } from '../src/core/analysis.ts';
import { baseline, monthPeriods, monthView } from '../src/core/month.ts';
import { budgetStatus, levelOf, suggestBudgets } from '../src/core/budgets.ts';
import { assertEq, done, test } from './assert.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const fatura = (due: string, rows: string[]) => parseCsvBytes(enc(['date,title,amount', ...rows].join('\n')), `Nubank_${due}.csv`);

function sample() {
  const data = emptyData();
  data.statements = [
    fatura('2026-10-06', ['2026-09-10,Supermercado Bom Preço,300.00', '2026-09-12,Netflix.Com,55.90']),
    fatura('2026-11-06', ['2026-10-10,Supermercado Bom Preço,500.00', '2026-10-12,Netflix.Com,55.90']),
    fatura('2026-12-06', ['2026-11-10,Supermercado Bom Preço,450.00', '2026-11-12,Netflix.Com,55.90', '2026-11-15,Ifood *Restaurante,80.00']),
    parseCsvBytes(
      enc(
        [
          'Data,Valor,Identificador,Descrição',
          '01/11/2026,5200.00,a1,Transferência recebida pelo Pix - EMPRESA EXEMPLO LTDA',
          '06/11/2026,-611.80,a2,Pagamento de fatura',
          '08/11/2026,-20.00,a3,Compra no débito - PADARIA PAO QUENTE',
        ].join('\n'),
      ),
      'NU_123_01NOV2026_30NOV2026.csv',
    ),
  ];
  return data;
}

test('mês junta fatura e extrato sem contar o pagamento da fatura', () => {
  const data = sample();
  assertEq(monthPeriods(data), ['2026-11', '2026-10', '2026-09']);
  const m = monthView(data, '2026-11');
  assertEq(m.docs.map((d) => d.st.kind), ['fatura', 'extrato']);
  assertEq(m.spend, 45000 + 5590 + 8000 + 2000);
  assertEq(m.income, 520000);
  const rest = m.byCategory.find((b) => b.label === 'Restaurantes e delivery');
  assertEq(rest?.value, 10000);
  assertEq(rest?.count, 2);
});

test('média dos meses anteriores', () => {
  const data = sample();
  const b = baseline(data, '2026-11');
  assertEq(b.periods, ['2026-10', '2026-09']);
  assertEq(b.byCategory.get('Mercado'), 40000);
  assertEq(b.spend, Math.round((50000 + 5590 + 30000 + 5590) / 2));
});

test('orçamento: níveis, totais e categorias sem orçamento', () => {
  assertEq(levelOf(7900, 10000), 'ok');
  assertEq(levelOf(8000, 10000), 'warn');
  assertEq(levelOf(10000, 10000), 'warn');
  assertEq(levelOf(10001, 10000), 'over');
  const data = sample();
  const m = monthView(data, '2026-11');
  const s = budgetStatus({ Mercado: 40000, 'Streaming e apps': 10000, Viagem: 50000 }, m.byCategory);
  assertEq(s.rows.map((r) => [r.category, r.level]), [
    ['Mercado', 'over'],
    ['Streaming e apps', 'ok'],
    ['Viagem', 'ok'],
  ]);
  assertEq(s.limit, 100000);
  assertEq(s.spent, 45000 + 5590);
  assertEq(s.over[0].left, -5000);
  assertEq(s.unbudgeted.map((b) => b.label), ['Restaurantes e delivery']);
});

test('sugestão de orçamento arredonda a média para cima (R$ 10)', () => {
  const avg = new Map([
    ['Mercado', 40000],
    ['Streaming e apps', 5590],
    ['A classificar', 1000],
    ['Pagamento de fatura', 999],
  ]);
  assertEq(suggestBudgets(avg), { Mercado: 40000, 'Streaming e apps': 6000 });
});

await done();
