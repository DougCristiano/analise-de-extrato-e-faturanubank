// Fechamento do mês: retrato dos números, aviso quando algo chega depois e o que sobrevive ao salvar.
import { emptyData } from '../src/core/analysis.ts';
import { closeChanges, closeSnapshot } from '../src/core/close.ts';
import { defaultAreas } from '../src/core/house.ts';
import type { AppData } from '../src/core/types.ts';
import { sanitize } from '../src/ui/storage.ts';
import { assertEq, done, test } from './assert.ts';

const base = (): AppData => {
  const data = emptyData();
  data.people = [{ id: 'p:a', name: 'Ana Costa', aliases: [], cards: [] }];
  const areas = defaultAreas().map((a) => ({ ...a, target: a.id === 'casa' ? 50 : a.id === 'lazer' ? 20 : 10 }));
  data.house = { areas, incomes: [{ id: 'r1', person: 'p:a', name: 'Salário', amount: 500000 }], incomeKeys: {}, received: {}, saveTarget: 20 } as AppData['house'];
  data.manual = [{ id: 'm:1', date: '2026-11-10', desc: 'Cinema', amount: 6000, category: 'Lazer', createdAt: '2026-11-10T10:00:00Z' }];
  return data;
};

test('retrato: renda, separado e gasto por área', () => {
  const s = closeSnapshot(base(), '2026-11', '2026-12-02');
  assertEq(s.at, '2026-12-02', 'data do fechamento');
  assertEq(s.income, 500000, 'renda');
  assertEq(s.planned, 400000, '80% da renda nas áreas');
  const lazer = s.areas.find((a) => a.id === 'lazer')!;
  assertEq(lazer.planned, 100000, 'lazer separado');
  assertEq(lazer.real, 6000, 'lazer gasto');
  assertEq(s.saveGoal, 100000, 'meta de investimento');
});

test('lançamento depois do fechamento aparece como mudança', () => {
  const data = base();
  const before = closeSnapshot(data, '2026-11', '2026-12-02');
  assertEq(closeChanges(before, closeSnapshot(data, '2026-11', '2026-12-03')).length, 0, 'nada mudou');
  data.manual!.push({ id: 'm:2', date: '2026-11-28', desc: 'Restaurante', amount: 12000, category: 'Lazer', createdAt: '2026-12-03T10:00:00Z' });
  const ch = closeChanges(before, closeSnapshot(data, '2026-11', '2026-12-03'));
  assertEq(ch.map((c) => c.label).join(','), 'Gasto nas áreas', 'gasto mudou');
  assertEq(ch[0].after - ch[0].before, 12000, 'diferença');
});

test('o fechamento sobrevive ao salvar e carregar', () => {
  const data = base();
  data.house!.closed = { '2026-11': closeSnapshot(data, '2026-11', '2026-12-02', undefined, 2) };
  const back = sanitize(JSON.parse(JSON.stringify(data)));
  assertEq(back.house?.closed?.['2026-11']?.spent, data.house!.closed['2026-11'].spent, 'gasto');
  assertEq(back.house?.closed?.['2026-11']?.pending, 2, 'pendências');
  assertEq(back.house?.closed?.['2026-11']?.areas.length, data.house!.closed['2026-11'].areas.length, 'áreas');
  const bad = sanitize({ ...JSON.parse(JSON.stringify(data)), house: { ...data.house, closed: { x: { at: 'ontem' } } } });
  assertEq(bad.house?.closed, undefined, 'lixo é descartado');
});

done();
