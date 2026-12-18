// Entradas extras (13º, bônus): dividir pelas %, tudo para o investimento ou fica com a pessoa.
import { emptyData } from '../src/core/analysis.ts';
import { defaultAreas } from '../src/core/house.ts';
import { effectiveAllowances, splitView } from '../src/core/split.ts';
import type { AppData } from '../src/core/types.ts';
import { assertEq, done, test } from './assert.ts';

const base = (): AppData => {
  const data = emptyData();
  data.people = [
    { id: 'p:a', name: 'Ana Costa', aliases: [], cards: [] },
    { id: 'p:b', name: 'Bia Lima', aliases: [], cards: [] },
  ];
  const areas = defaultAreas().map((a) => ({ ...a, target: a.id === 'casa' ? 50 : a.id === 'lazer' ? 20 : 10 }));
  data.house = { areas, incomes: [{ id: 'r1', person: 'p:a', name: 'Salário', amount: 300000 }, { id: 'r2', person: 'p:b', name: 'Salário', amount: 700000 }], incomeKeys: {}, received: {}, saveTarget: 20 } as AppData['house'];
  return data;
};

const line = (data: AppData, id: string, period = '2026-12') => splitView(data, period).lines.find((l) => l.id === id)!;

test('dividir: soma na renda do mês e cada área recebe a sua %', () => {
  const data = base();
  data.house!.extras = [{ id: 'x1', person: 'p:a', name: '13º', amount: 300000, period: '2026-12', use: 'dividir' }];
  assertEq(line(data, 'casa').values.join(','), '300000,350000', 'Ana: 50% de 3.000 + 3.000');
  assertEq(line(data, 'casa', '2026-11').values[0], 150000, 'outro mês não muda');
});

test('investir: vai inteiro para a linha Investimento', () => {
  const data = base();
  data.house!.extras = [{ id: 'x1', person: 'p:b', name: 'Bônus', amount: 100000, period: '2026-12', use: 'investir' }];
  assertEq(line(data, 'guardar').values.join(','), '60000,240000');
  assertEq(line(data, 'casa').values.join(','), '150000,350000');
});

test('pessoal: vai inteiro para o dinheiro pessoal da pessoa', () => {
  const data = base();
  data.house!.extras = [{ id: 'x1', person: 'p:a', name: 'Férias', amount: 50000, period: '2026-12', use: 'pessoal' }];
  const sp = splitView(data, '2026-12').people.find((p) => p.person === 'p:a')!;
  assertEq(sp.personal, 60000 + 50000);
  assertEq(effectiveAllowances(data, '2026-12').find((a) => a.person === 'p:a')!.amount, 110000);
});

done();
