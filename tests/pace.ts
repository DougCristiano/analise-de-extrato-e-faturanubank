// Ritmo do mês: gasto do dia a dia acumulado e previsão de amanhã. Fatura do cartão marcada como paga à mão.
import { parseRows } from '../src/core/tabular.ts';
import { emptyData } from '../src/core/analysis.ts';
import { pace } from '../src/core/pace.ts';
import { billsView, cardMarkKey } from '../src/core/houseplan.ts';
import type { AppData } from '../src/core/types.ts';
import { assertEq, done, test } from './assert.ts';

// extrato sintético: R$ 10 todo dia; sábado R$ 40; aluguel (conta) no dia 10
const extrato = (month: string, days: number) => {
  const rows: string[][] = [['Data', 'Valor', 'Identificador', 'Descrição']];
  for (let d = 1; d <= days; d++) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    const sat = new Date(`${date}T00:00:00Z`).getUTCDay() === 6;
    rows.push([date, sat ? '-40.00' : '-10.00', `x-${date}`, 'Compra no débito - PADARIA SOL']);
    if (d === 10) rows.push([date, '-1500.00', `al-${date}`, 'Transferência enviada pelo Pix - IMOBILIARIA BOA']);
  }
  return parseRows(rows, { fileName: `extrato-${month}.csv`, source: 'csv', bank: 'nubank', kind: 'extrato' });
};

const base = (): AppData => {
  const data = emptyData();
  data.statements = [extrato('2026-10', 31), extrato('2026-11', 30), extrato('2026-12', 15)];
  data.house = { areas: [], incomes: [], incomeKeys: {}, received: {}, bills: [{ id: 'b:al', name: 'Aluguel', amount: 150000, keys: [], match: 'IMOBILIARIA', day: 10 }] } as unknown as AppData['house'];
  return data;
};

test('acumulado do mês sem as contas cadastradas', () => {
  const p = pace(base(), '2026-12-16')!;
  assertEq(p.dataDay, 15);
  // 1..15/12: sábados 5 e 12 → 13×10 + 2×40 = 210
  assertEq(p.cum[14], 21000);
  assertEq(p.prevTotal, 30 * 1000 + 4 * 3000, 'novembro: 30 dias a R$ 10 + 4 sábados a mais');
});

test('previsão de amanhã pela média do dia da semana', () => {
  const data = base();
  assertEq(pace(data, '2026-12-18')!.tomorrow.value, 4000, 'amanhã é sábado');
  assertEq(pace(data, '2026-12-16')!.tomorrow.value, 1000, 'amanhã é quinta');
});

test('fim do mês: real + média nos dias sem dado', () => {
  const p = pace(base(), '2026-12-16')!;
  // 16..31/12: sábados 19 e 26 → 14×10 + 2×40 = 220
  assertEq(p.projected, 21000 + 22000);
});

test('fatura do cartão marcada como paga à mão', () => {
  const data = emptyData();
  const fat = parseRows([['Data', 'Valor', 'Identificador', 'Descrição'], ['2026-11-10', '500.00', 'f1', 'Mercado Bom']], { fileName: 'fatura.csv', source: 'csv', bank: 'nubank', kind: 'fatura' });
  fat.dueDate = '2026-12-06';
  data.statements = [fat];
  data.house = { areas: [], incomes: [], incomeKeys: {}, received: {}, bills: [] } as unknown as AppData['house'];
  const before = billsView(data, '2026-12', '2026-12-16').cards[0];
  assertEq(before.state !== 'paga', true);
  data.house!.billPaid = { '2026-12': { [cardMarkKey(fat.id)]: true } };
  const after = billsView(data, '2026-12', '2026-12-16');
  assertEq(after.cards[0].state, 'paga');
  assertEq(after.cards[0].manual, true);
  assertEq(after.open, 0);
});

done();
