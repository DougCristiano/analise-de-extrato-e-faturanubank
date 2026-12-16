// Conta de valor variável (luz, água): o previsto é a média dos últimos pagamentos achados no extrato.
import { parseRows } from '../src/core/tabular.ts';
import { emptyData } from '../src/core/analysis.ts';
import { billExpected, billsView } from '../src/core/houseplan.ts';
import { projection } from '../src/core/projection.ts';
import type { AppData, Bill } from '../src/core/types.ts';
import { assertEq, done, test } from './assert.ts';

const extrato = (month: string, luz: string | null) =>
  parseRows(
    [
      ['Data', 'Valor', 'Identificador', 'Descrição'],
      [`${month}-02`, '5000.00', `in-${month}`, 'Transferência recebida pelo Pix - EMPRESA X'],
      ...(luz ? [[`${month}-10`, `-${luz}`, `luz-${month}`, 'Pagamento de boleto efetuado - ENEL DISTRIBUICAO']] : []),
      [`${month}-15`, '-30.00', `pad-${month}`, 'Compra no débito - PADARIA SOL'],
    ],
    { fileName: `extrato-${month}.csv`, source: 'csv', bank: 'nubank', kind: 'extrato' },
  );

const base = (): { data: AppData; bill: Bill } => {
  const data = emptyData();
  data.statements = [extrato('2026-07', '210.00'), extrato('2026-08', null), extrato('2026-09', '250.00'), extrato('2026-10', '290.00'), extrato('2026-11', null)];
  const bill: Bill = { id: 'c:luz', name: 'Luz', amount: 20000, keys: [], match: 'ENEL', day: 10, variable: true };
  data.house = { areas: [], incomes: [], incomeKeys: {}, received: {}, bills: [bill] } as unknown as AppData['house'];
  return { data, bill };
};

test('conta variável: previsto = média dos 3 últimos pagamentos (pula mês sem pagamento)', () => {
  const { data, bill } = base();
  const e = billExpected(data, bill, '2026-11');
  assertEq(e.history.map((h) => h.period).join(','), '2026-10,2026-09,2026-07');
  assertEq(e.value, 25000, '(290 + 250 + 210) / 3');
});

test('conta fixa continua com o valor digitado; variável sem histórico também', () => {
  const { data, bill } = base();
  assertEq(billExpected(data, { ...bill, variable: undefined }, '2026-11').value, 20000);
  assertEq(billExpected(data, bill, '2026-07').value, 20000, 'antes do 1º pagamento: vale o digitado');
});

test('nas contas do mês: a pagar usa a média; paga usa o valor pago', () => {
  const { data } = base();
  const nov = billsView(data, '2026-11', '2026-11-05').rows[0];
  assertEq(nov.state, 'a pagar');
  assertEq(nov.value, 25000);
  const out = billsView(data, '2026-10', '2026-10-20').rows[0];
  assertEq(out.state, 'paga');
  assertEq(out.value, 29000);
});

test('projeção usa a média da conta variável', () => {
  const { data } = base();
  const p = projection(data, '2026-11', 2);
  assertEq(p.rows[0].bills, 25000);
});

done();
