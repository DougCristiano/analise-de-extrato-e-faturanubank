// 4 grandes áreas (Casa, Lazer, Despesas aleatórias, Investimento) e a sobra das despesas aleatórias.
import { parseRows } from '../src/core/tabular.ts';
import { emptyData } from '../src/core/analysis.ts';
import { defaultAreas, mergeToFour, needsMerge, OTHER_AREA } from '../src/core/house.ts';
import { bufferView, splitView } from '../src/core/split.ts';
import type { AppData, Household } from '../src/core/types.ts';
import { assertEq, done, test } from './assert.ts';

const legacy = (): Household => ({
  areas: [
    { id: 'moradia', name: 'Moradia', categories: ['Aluguel e condomínio'], target: 30 },
    { id: 'alimentacao', name: 'Alimentação', categories: ['Mercado', 'Restaurantes e delivery'], target: 15 },
    { id: 'automoveis', name: 'Automóveis', categories: ['Combustível'], target: 10 },
    { id: 'pessoal', name: 'Pessoal e lazer', categories: ['Lazer', 'Vestuário'], target: 10, personal: true },
    { id: 'pets', name: 'Pets', categories: ['Pets e veterinário'] },
    { id: OTHER_AREA, name: 'Outros', categories: ['A classificar'], target: 5 },
  ],
  incomes: [],
  incomeKeys: {},
  received: {},
  saveTarget: 10,
  items: [{ id: 'i:1', area: 'automoveis', name: 'Onix' }],
  allowances: [{ id: 'al', person: 'p:a', amount: 100, areas: ['pessoal'] }],
});

test('áreas novas: só Casa, Lazer (de cada um) e Despesas aleatórias', () => {
  const a = defaultAreas();
  assertEq(a.map((x) => x.name).join(','), 'Casa,Lazer,Despesas aleatórias');
  assertEq(a.find((x) => x.id === 'lazer')?.personal, true);
  assertEq(needsMerge({ areas: a } as Household), false);
});

test('juntar em 4: soma as %, junta categorias, leva itens e combinados', () => {
  const h = legacy();
  assertEq(needsMerge(h), true);
  mergeToFour(h);
  assertEq(h.areas.map((a) => `${a.id}:${a.target ?? '-'}`).join(','), 'casa:55,lazer:10,outros:5');
  assertEq(h.areas[0].categories.join('|'), 'Aluguel e condomínio|Mercado|Restaurantes e delivery|Combustível|Pets e veterinário');
  assertEq(h.areas[1].personal, true);
  assertEq(h.areas[2].name, 'Despesas aleatórias');
  assertEq(h.items![0].area, 'casa');
  assertEq(h.allowances![0].areas.join(), 'lazer');
  assertEq(h.saveTarget, 10, 'investimento continua o guardar');
  assertEq(needsMerge(h), false);
});

const extrato = (month: string, outros: string) =>
  parseRows(
    [
      ['Data', 'Valor', 'Identificador', 'Descrição'],
      [`${month}-02`, '10000.00', `in-${month}`, 'Transferência recebida pelo Pix - EMPRESA X'],
      [`${month}-12`, `-${outros}`, `x-${month}`, 'Compra no débito - LOJA QUALQUER XYZ'],
    ],
    { fileName: `extrato-${month}.csv`, source: 'csv', bank: 'nubank', kind: 'extrato' },
  );

const withBuffer = (): AppData => {
  const data = emptyData();
  data.people = [{ id: 'p:a', name: 'Ana', aliases: [], cards: [] }] as AppData['people'];
  data.statements = [extrato('2026-09', '300.00'), extrato('2026-10', '900.00')];
  data.house = { areas: defaultAreas(), incomes: [{ id: 'r', person: 'p:a', name: 'Salário', amount: 1000000 }], incomeKeys: {}, received: {} } as unknown as Household;
  data.house!.areas.find((a) => a.id === OTHER_AREA)!.target = 10; // R$ 1.000 por mês
  return data;
};

test('despesas aleatórias: sobra vai para investimento por padrão', () => {
  const data = withBuffer();
  const line = splitView(data, '2026-09').lines.find((l) => l.id === OTHER_AREA)!;
  assertEq(line.real, 30000, 'compra sem categoria cai nas despesas aleatórias');
  const b = bufferView(data, '2026-09')!;
  assertEq(`${b.budget}/${b.real}/${b.left}/${b.choice}`, '100000/30000/70000/investir');
  assertEq(bufferView(data, '2026-10')!.carry, 0, 'sem "acumular", nada passa para o mês seguinte');
});

test('despesas aleatórias: "fica para o mês seguinte" soma ao mês seguinte', () => {
  const data = withBuffer();
  data.house!.bufferChoice = { '2026-09': 'acumular' };
  const b = bufferView(data, '2026-10')!;
  assertEq(`${b.carry}/${b.real}/${b.left}`, '70000/90000/80000', '1.000 + 700 de setembro − 900');
});

done();
