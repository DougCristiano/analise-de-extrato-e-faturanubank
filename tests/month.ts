// Testes da visão do mês e dos orçamentos.
import { parseCsvBytes } from '../src/core/tabular.ts';
import { emptyData } from '../src/core/analysis.ts';
import { baseline, monthPeriods, monthView } from '../src/core/month.ts';
import { budgetStatus, levelOf, suggestBudgets } from '../src/core/budgets.ts';
import { projection } from '../src/core/projection.ts';
import { anomalies } from '../src/core/anomalies.ts';
import { assert, assertEq, done, test } from './assert.ts';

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

function sample2() {
  const data = emptyData();
  data.statements = [
    fatura('2026-10-06', ['2026-09-10,Supermercado Bom Preço,300.00', '2026-09-12,Netflix.Com,55.90', '2026-09-20,Ifood *Restaurante,100.00']),
    fatura('2026-11-06', ['2026-10-10,Supermercado Bom Preço,500.00', '2026-10-12,Netflix.Com,55.90', '2026-10-20,Ifood *Restaurante,100.00']),
    fatura('2026-12-06', [
      '2026-11-10,Supermercado Bom Preço,420.00',
      '2026-11-12,Netflix.Com,59.90',
      '2026-11-20,Ifood *Restaurante,250.00',
      '2026-11-21,Hotel Ibis Centro,400.00',
      '2026-11-22,Loja Eletro - Parcela 1/3,100.00',
      '2026-08-22,Loja Moveis - Parcela 4/5,50.00',
    ]),
  ];
  return data;
}

test('projeção: parcelas que continuam, assinaturas e gasto variável', () => {
  const p = projection(sample2(), '2026-11', 4);
  assertEq(p.rows.map((r) => r.period), ['2026-12', '2027-01', '2027-02', '2027-03']);
  assertEq(p.rows.map((r) => r.installments), [15000, 10000, 0, 0]);
  assertEq(p.rows.map((r) => r.ending.map((e) => e.tx.desc)), [['Loja Moveis'], ['Loja Eletro'], [], []]);
  assertEq(p.subscriptions, 5990);
  // variável = gasto − parcelas − assinaturas, média de nov, out e set
  const nov = 42000 + 25000 + 40000;
  const out = 50000 + 10000;
  const set = 30000 + 10000;
  assertEq(p.variable, Math.round((nov + out + set) / 3));
  assertEq(p.rows[0].total, 15000 + 5990 + p.variable);
  assertEq(p.income, undefined);
});

test('fora do padrão: categoria acima da média, gasto novo, assinatura mais cara, compra grande', () => {
  const list = anomalies(sample2(), '2026-11');
  const kinds = list.map((a) => a.kind).sort();
  assert(kinds.includes('categoria'), 'faltou categoria acima da média');
  assert(kinds.includes('assinatura'), 'faltou assinatura mais cara');
  assert(kinds.includes('compra'), 'faltou compra grande');
  const cat = list.find((a) => a.kind === 'categoria')!;
  assertEq(cat.category, 'Restaurantes e delivery');
  assertEq(cat.excess, 15000);
  assert(!list.some((a) => a.category === 'Mercado'), 'mercado está dentro do normal');
  assert(list.find((a) => a.kind === 'assinatura')!.text.includes('R$ 55,90 → R$ 59,90'), 'texto da assinatura');
  assertEq(anomalies(sample2(), '2026-09'), []);
});

await done();
