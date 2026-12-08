// Testes da gestão da casa: renda como base, áreas em % da renda.
import { parseCsvBytes } from '../src/core/tabular.ts';
import { emptyData } from '../src/core/analysis.ts';
import { monthView } from '../src/core/month.ts';
import { areaOf, defaultAreas, emptyHousehold, houseView, OTHER_AREA, OUT_OF_INCOME, setCategoryArea, unmappedCategories } from '../src/core/house.ts';
import { DEFAULT_RULES, parseRules } from '../src/core/categories.ts';
import { sanitize } from '../src/ui/storage.ts';
import type { AppData } from '../src/core/types.ts';
import { assert, assertEq, done, test } from './assert.ts';

const enc = (s: string) => new TextEncoder().encode(s);

function sample(): AppData {
  const data = emptyData();
  data.statements = [
    parseCsvBytes(
      enc(
        [
          'date,title,amount',
          '2026-11-03,Supermercado Bom Preço,600.00',
          '2026-11-04,Ifood *Restaurante,100.00',
          '2026-11-05,Posto Shell,250.00',
          '2026-11-08,Netflix.Com,55.90',
          '2026-11-10,Ri Happy Brinquedos,150.00',
          '2026-11-12,Drogasil,44.10',
          '2026-11-15,Loja Desconhecida XPTO,300.00',
        ].join('\n'),
      ),
      'Nubank_2026-12-07.csv',
    ),
    parseCsvBytes(
      enc(
        [
          'Data,Valor,Identificador,Descrição',
          '05/11/2026,5000.00,a1,Transferência recebida - EMPRESA EXEMPLO LTDA',
          '06/11/2026,-1800.00,a2,Transferência enviada pelo Pix - IMOBILIARIA BOA CASA LTDA',
          '07/11/2026,-120.00,a3,Pagamento de boleto efetuado - ENEL DISTRIBUICAO',
          '10/11/2026,80.00,a4,Transferência recebida pelo Pix - JOAO PEREIRA',
          '20/11/2026,300.00,a5,Transferência recebida pelo Pix - VENDA DE BICICLETA',
        ].join('\n'),
      ),
      'NU_123_01NOV2026_30NOV2026.csv',
    ),
  ];
  data.people = [
    { id: 'p1', name: 'Douglas', aliases: [], cards: [] },
    { id: 'p2', name: 'Esposa', aliases: [], cards: [] },
  ];
  return data;
}

test('fatura que vence em dezembro conta como gasto de novembro (mês da compra)', () => {
  const data = sample();
  assertEq(data.statements.map((s) => `${s.kind} ${s.period}`), ['fatura 2026-11', 'extrato 2026-11']);
});

test('áreas: cada categoria em uma área e a soma das áreas é o gasto do mês', () => {
  const data = sample();
  const v = houseView(data, '2026-11');
  const m = monthView(data, '2026-11');
  assertEq(v.spend, m.spend);
  const by = Object.fromEntries(v.areas.map((a) => [a.area.id, a.value]));
  assertEq(by.moradia, 180000 + 12000);
  assertEq(by.alimentacao, 60000 + 10000);
  assertEq(by.automoveis, 25000);
  assertEq(by.assinaturas, 5590);
  assertEq(by.criancas, 15000);
  assertEq(by.saude, 4410);
  assertEq(by.outros, 30000, 'loja desconhecida fica em Outros');
});

test('renda sem cadastro: base são as entradas do extrato; % da renda por área', () => {
  const data = sample();
  const v = houseView(data, '2026-11');
  assertEq(v.income.total, 500000 + 8000 + 30000);
  assertEq(v.income.others.length, 3);
  const moradia = v.areas.find((a) => a.area.id === 'moradia')!;
  assertEq(Math.round(moradia.ofIncome! * 1000), Math.round((192000 / 538000) * 1000));
  assertEq(v.left, 538000 - v.spend);
});

test('renda cadastrada: previsto, achado no extrato, digitado e "não é renda"', () => {
  const data = sample();
  data.house = emptyHousehold();
  data.house.incomes = [
    { id: 'r1', person: 'p1', name: 'Salário', amount: 480000 },
    { id: 'r2', person: 'p2', name: 'Salário', amount: 350000 },
  ];
  let v = houseView(data, '2026-11');
  // nada associado: os dois salários são previstos e as entradas contam como outras
  assertEq(v.income.rows.map((r) => r.status), ['previsto', 'previsto']);
  assertEq(v.income.total, 830000 + 538000);
  assertEq(v.income.pending, 830000);

  // a entrada da empresa é o salário do Douglas; o reembolso e a venda não são renda
  const key = (desc: string) => v.month.docs.flatMap((a) => a.txs).find((t) => t.desc.includes(desc))!.key;
  data.house.incomeKeys[key('EMPRESA')] = 'r1';
  data.house.incomeKeys[key('JOAO PEREIRA')] = OUT_OF_INCOME;
  data.house.incomeKeys[key('BICICLETA')] = OUT_OF_INCOME;
  v = houseView(data, '2026-11');
  const [r1, r2] = v.income.rows;
  assertEq([r1.status, r1.value, r1.real], ['extrato', 500000, 500000]);
  assertEq([r2.status, r2.value], ['previsto', 350000]);
  assertEq(v.income.others.length, 0);
  assertEq(v.income.outside.map((g) => g.value), [30000, 8000]);
  assertEq(v.income.total, 850000);

  // salário da esposa caiu em outra conta: digitado
  data.house.received['2026-11'] = { r2: 362000 };
  v = houseView(data, '2026-11');
  assertEq([v.income.rows[1].status, v.income.rows[1].value], ['digitado', 362000]);
  assertEq(v.income.total, 862000);
  assertEq(v.income.pending, 0);
  // digitado vale só para o mês
  assertEq(houseView(data, '2026-12').income.rows.map((r) => r.status), ['previsto', 'previsto']);
});

test('transferência entre pessoas da casa não é renda nem gasto', () => {
  const data = sample();
  data.people![1].name = 'Mariana Souza';
  data.statements.push(
    parseCsvBytes(
      enc(['Data,Valor,Identificador,Descrição', '15/11/2026,900.00,b1,Transferência recebida pelo Pix - MARIANA SOUZA - •••.123.456-••'].join('\n')),
      'NU_999_01NOV2026_30NOV2026.csv',
    ),
  );
  const v = houseView(data, '2026-11');
  assert(!v.income.others.some((g) => g.desc.includes('MARIANA')), 'Pix da esposa não entra na renda');
});

test('meta da área em % da renda', () => {
  const data = sample();
  data.house = emptyHousehold();
  data.house.areas.find((a) => a.id === 'moradia')!.target = 30;
  data.house.areas.find((a) => a.id === 'alimentacao')!.target = 14;
  const v = houseView(data, '2026-11');
  assertEq(v.areas.find((a) => a.area.id === 'moradia')!.level, 'over'); // 35,7%
  assertEq(v.areas.find((a) => a.area.id === 'alimentacao')!.level, 'warn'); // 13,0% de 14% (passa de 90%)
  assertEq(v.areas.find((a) => a.area.id === 'saude')!.level, undefined);
});

test('mover categoria de área e categorias sem área', () => {
  const h = emptyHousehold();
  setCategoryArea(h, 'Transporte', 'pessoal');
  assertEq(areaOf(h.areas, 'Transporte').id, 'pessoal');
  assert(!h.areas.find((a) => a.id === 'automoveis')!.categories.includes('Transporte'), 'saiu da área antiga');
  assertEq(areaOf(h.areas, 'Categoria Nova').id, OTHER_AREA);
  const cats = [...new Set(parseRules(DEFAULT_RULES).rules.map((r) => r.category))];
  assertEq(unmappedCategories(defaultAreas(), cats), [], 'todas as categorias padrão têm área');
});

test('dados da casa são validados ao abrir', () => {
  const raw = {
    statements: [],
    people: [{ id: 'p1', name: 'Douglas', aliases: [], cards: [] }],
    house: {
      areas: [{ id: 'moradia', name: 'Moradia', categories: ['Aluguel e condomínio', 3], target: 30 }, { id: 'moradia', name: 'dup', categories: [] }, { id: 'x', name: 'Ruim', categories: [], target: 500 }],
      incomes: [
        { id: 'r1', person: 'p1', name: 'Salário', amount: 500000, day: 5 },
        { id: 'r2', person: 'p-sumiu', name: 'Salário', amount: 1 },
        { id: 'r3', person: 'p1', name: 'Bico', amount: 12.5 },
      ],
      incomeKeys: { a: 'r1', b: 'r2', c: OUT_OF_INCOME, d: 'qualquer' },
      received: { '2026-11': { r1: 510000, r2: 1 }, lixo: { r1: 1 } },
    },
  };
  const h = sanitize(raw).house!;
  assertEq(h.areas.map((a) => a.id), ['moradia', 'x', OTHER_AREA]);
  assertEq(h.areas[0].categories, ['Aluguel e condomínio']);
  assertEq(h.areas[0].target, 30);
  assertEq(h.areas[1].target, undefined);
  assertEq(h.incomes.map((s) => s.id), ['r1']);
  assertEq(h.incomeKeys, { a: 'r1', c: OUT_OF_INCOME });
  assertEq(h.received, { '2026-11': { r1: 510000 } });
  assertEq(sanitize({ statements: [] }).house, undefined, 'sem casa configurada continua sem');
});

await done();
