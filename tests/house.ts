// Testes da gestão da casa: renda como base, áreas em % da renda.
import { parseCsvBytes } from '../src/core/tabular.ts';
import { emptyData } from '../src/core/analysis.ts';
import { monthView } from '../src/core/month.ts';
import { areaOf, defaultAreas, houseView, OTHER_AREA, OUT_OF_INCOME, EXTRA_INCOME, setCategoryArea, unmappedCategories } from '../src/core/house.ts';
import { DEFAULT_RULES, parseRules } from '../src/core/categories.ts';
import { sanitize } from '../src/ui/storage.ts';
import { billsView, houseCompare, planView, reserveView, suggestBills } from '../src/core/houseplan.ts';
import type { AppData } from '../src/core/types.ts';
import { assert, assertEq, done, test } from './assert.ts';
import { sum } from '../src/core/text.ts';
import { legacyHousehold as emptyHousehold } from './legacy.ts';

import { personalView } from '../src/core/personal.ts';
import { placeStatement } from '../src/core/build.ts';
import { effectiveAllowances, splitView } from '../src/core/split.ts';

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
  const v4 = houseView(data, '2026-11');
  assertEq(v4.areas.find((a) => a.area.id === 'outros')?.value, 30000, 'padrão (4 áreas): loja desconhecida nas despesas aleatórias');
  assertEq(sum(v4.areas.map((a) => a.value)), v4.spend);
  data.house = emptyHousehold();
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
  data.house = emptyHousehold();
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
  // nada associado: os dois salários são previstos; a entrada com valor de salário espera (não soma em dobro),
  // as pequenas (reembolso, venda) contam como entrada e não viram pergunta
  assertEq(v.income.rows.map((r) => r.status), ['previsto', 'previsto']);
  assertEq(v.income.total, 830000 + 38000);
  assertEq(v.income.others.length, 2);
  assertEq(v.income.unconfirmed.reduce((s, g) => s + g.value, 0), 500000);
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
  // com as duas rendas achadas, entrada sem dono volta a contar; "outra renda" conta sempre
  data.house.incomeKeys[key('BICICLETA')] = EXTRA_INCOME;
  v = houseView(data, '2026-11');
  assertEq(v.income.total, 892000, 'venda da bicicleta (300) agora conta');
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

/** Dois meses: outubro e novembro, cada um com fatura (vence no mês seguinte) e extrato. */
function twoMonths(): AppData {
  const data = emptyData();
  const fatura = (due: string, rows: string[]) => parseCsvBytes(enc(['date,title,amount', ...rows].join('\n')), `Nubank_${due}.csv`);
  const extrato = (name: string, rows: string[]) => parseCsvBytes(enc(['Data,Valor,Identificador,Descrição', ...rows].join('\n')), name);
  data.statements = [
    fatura('2026-11-07', ['2026-10-03,Supermercado Bom Preço,500.00', '2026-10-08,Netflix.Com,55.90', '2026-10-12,Posto Shell,200.00']),
    fatura('2026-12-07', ['2026-11-03,Supermercado Bom Preço,700.00', '2026-11-08,Netflix.Com,55.90', '2026-11-12,Posto Shell,300.00', '2026-11-13,Posto Shell,100.00']),
    extrato('NU_1_01OUT2026_31OUT2026.csv', [
      '05/10/2026,5000.00,o1,Transferência recebida - EMPRESA EXEMPLO LTDA',
      '06/10/2026,-1800.00,o2,Transferência enviada pelo Pix - IMOBILIARIA BOA CASA LTDA',
      '08/10/2026,-400.00,o3,Aplicação RDB',
    ]),
    extrato('NU_1_01NOV2026_30NOV2026.csv', [
      '05/11/2026,5000.00,n1,Transferência recebida - EMPRESA EXEMPLO LTDA',
      '06/11/2026,-1800.00,n2,Transferência enviada pelo Pix - IMOBILIARIA BOA CASA LTDA',
      '07/11/2026,-755.90,n3,Pagamento de fatura',
      '20/11/2026,-600.00,n4,Aplicação RDB',
      '25/11/2026,100.00,n5,Resgate RDB',
    ]),
  ];
  data.people = [{ id: 'p1', name: 'Douglas', aliases: [], cards: [] }];
  data.owners = Object.fromEntries(data.statements.map((s) => [s.id, 'p1']));
  data.house = emptyHousehold();
  return data;
}

test('contas da casa: paga pelo extrato, a pagar, atrasada e a fatura no mês do vencimento', () => {
  const data = twoMonths();
  const h = data.house!;
  h.bills = [
    { id: 'c1', name: 'Aluguel', amount: 180000, day: 6, keys: [], match: 'imobiliaria boa casa' },
    { id: 'c2', name: 'Escola', amount: 90000, day: 10, keys: [] },
    { id: 'c3', name: 'Luz', amount: 15000, day: 28, keys: [] },
  ];
  const b = billsView(data, '2026-11', '2026-11-20');
  assertEq(b.rows.map((r) => r.state), ['paga', 'atrasada', 'a pagar']);
  assertEq(b.rows[0].paid, 180000);
  // a fatura que vence em 07/11 é a das compras de outubro, paga pelo extrato de novembro
  assertEq(b.cards.map((c) => [c.st.period, c.due, c.paid, c.state]), [['2026-10', 75590, 75590, 'paga']]);
  assertEq(b.total, 180000 + 90000 + 15000 + 75590);
  assertEq(b.open, 90000 + 15000);
  // marcar à mão vence o automático
  h.billPaid = { '2026-11': { c2: true, c1: false } };
  assertEq(billsView(data, '2026-11', '2026-11-20').rows.map((r) => r.state), ['atrasada', 'paga', 'a pagar']);
  // dezembro: a fatura das compras de novembro vence e ainda não foi paga
  const dez = billsView(data, '2026-12', '2026-12-01');
  assertEq(dez.cards.map((c) => [c.st.period, c.state]), [['2026-11', 'a pagar']]);
});

test('fixo × variável e sugestão de contas', () => {
  const data = twoMonths();
  let v = houseView(data, '2026-11');
  // Netflix é assinatura (fixo); aluguel é categoria fixa
  assertEq(v.fixed, 5590 + 180000);
  assertEq(v.variable, v.spend - v.fixed);
  assertEq(suggestBills(data, v).map((s) => s.amount).sort(), [5590, 180000].sort());
  data.house!.fixedKeys = { [v.txs.find((t) => t.tx.desc.includes('Netflix'))!.tx.key]: false };
  v = houseView(data, '2026-11');
  assertEq(v.fixed, 180000);
});

test('guardado: aplicações − resgates, reserva acumulada e mês em que bateu a meta', () => {
  const data = twoMonths();
  assertEq(houseView(data, '2026-10').saved, 40000);
  assertEq(houseView(data, '2026-11').saved, 50000);
  data.house!.reserve = { initial: 100000, fromStatements: true, goal: 180000, entries: [{ id: 'g1', date: '2026-11-28', amount: 20000 }] };
  const r = reserveView(data);
  assertEq(r.months.map((m) => [m.period, m.saved, m.balance]), [['2026-10', 40000, 140000], ['2026-11', 70000, 210000]]);
  assertEq(r.reachedAt, '2026-11');
  assertEq(r.left, 0);
  data.house!.reserve.fromStatements = false;
  assertEq(reserveView(data).balance, 120000);
  assertEq(reserveView(data).reachedAt, undefined);
  // guardado não é gasto
  const v = houseView(data, '2026-11');
  assertEq(v.free, v.left - v.saved);
});

test('divisão do salário: renda − contas − guardar − dinheiro de cada um', () => {
  const data = twoMonths();
  const h = data.house!;
  h.incomes = [{ id: 'r1', person: 'p1', name: 'Salário', amount: 500000 }];
  h.incomeKeys[houseView(data, '2026-11').month.docs.flatMap((a) => a.txs).find((t) => t.desc.includes('EMPRESA'))!.key] = 'r1';
  h.bills = [{ id: 'c1', name: 'Aluguel', amount: 180000, day: 6, keys: [], match: 'imobiliaria' }];
  h.saveTarget = 10;
  h.allowances = [{ id: 'd1', person: 'p1', amount: 50000, areas: [] }];
  h.personalCats = ['Combustível']; // aqui o posto é gasto pessoal
  const p = planView(data, '2026-11', '2026-11-30');
  assertEq(p.income.total, 500000);
  assertEq(p.bills.total, 180000 + 75590);
  assertEq(p.saveGoal, 50000);
  assertEq(p.allowances[0].spent, 40000, 'posto em novembro');
  assertEq(p.allowances[0].left, 10000);
  assertEq(p.free, 500000 - 255590 - 50000 - 50000);
});

test('dinheiro pessoal: pessoal no cartão da casa sai do depósito; no próprio cartão não; lançamento marcado vence a categoria', () => {
  const data = emptyData();
  const fatura = (due: string, rows: string[]) => parseCsvBytes(enc(['date,title,amount', ...rows].join('\n')), `Nubank_${due}.csv`);
  const casa = fatura('2026-12-07', ['2026-11-03,Supermercado Bom Preço,700.00', '2026-11-05,Cinemark,80.00', '2026-11-06,Outback Steakhouse,150.00', '2026-11-09,Renner,200.00']);
  const dela = fatura('2026-12-07', ['2026-11-10,Cinemark,60.00']);
  dela.id = `${dela.id}-t`; // outro cartão (de outra conta) do mesmo mês
  for (const t of dela.txs) t.id = `${t.id}-t`;
  data.statements = [casa, dela];
  data.people = [{ id: 'p1', name: 'Douglas', aliases: [], cards: [] }, { id: 'p2', name: 'Tainara', aliases: [], cards: [] }];
  data.owners = { [casa.id]: 'p1', [dela.id]: 'p2' };
  data.house = emptyHousehold();
  const h = data.house;
  h.houseAccounts = ['p1'];
  h.allowances = [{ id: 'd1', person: 'p1', amount: 30000, areas: [] }, { id: 'd2', person: 'p2', amount: 40000, areas: [] }];
  // a Renner no cartão da casa foi da Tainara; o Outback foi jantar da família (da casa)
  const tx = (st: typeof casa, d: string) => st.txs.find((t) => t.desc.includes(d))!.id;
  data.notes = { [tx(casa, 'Renner')]: { person: 'p2' }, [tx(casa, 'Outback')]: { scope: 'casa' } };
  // gasto pelo mês da compra (nov); o que a casa paga, pelo vencimento da fatura (dez)
  const v = personalView(data, '2026-11');
  const vd = personalView(data, '2026-12');
  const d = v.rows.find((r) => r.person === 'p1')!;
  const t = v.rows.find((r) => r.person === 'p2')!;
  assertEq([d.spent, d.byHouse, d.deposit], [8000, 0, 30000], 'nov: a fatura com o cinema só é paga em dez');
  assertEq([t.spent, t.left], [26000, 14000]);
  const dd = vd.rows.find((r) => r.person === 'p1')!;
  const td = vd.rows.find((r) => r.person === 'p2')!;
  assertEq([dd.byHouse, dd.deposit], [8000, 22000], 'Douglas: cinema no cartão da casa sai do depósito de dez');
  assertEq([td.byHouse, td.deposit], [20000, 20000], 'Tainara: Renner no cartão da casa sai do depósito; cinema no dela não');
  assertEq(vd.depositTotal, 42000);
  const plan = planView(data, '2026-12', '2026-12-30');
  assertEq(plan.depositTotal, 42000);
  assertEq(plan.free, plan.income.total - plan.bills.total - plan.saveGoal - 42000, 'o Livre desconta o depósito, não o combinado (o resto já está na fatura)');
  const card = v.cards.find((c) => c.st.id === casa.id)!;
  assertEq(card.house, 70000 + 15000, 'mercado + jantar da família');
  assertEq(card.personal.map((x) => [x.name, x.value]), [['Tainara', 20000], ['Douglas', 8000]]);
  assert(!v.cards.some((c) => c.st.id === dela.id), 'o cartão dela não é da casa');
  // a fatura da Tainara (não é da casa) não entra nas contas da casa
  assertEq(billsView(data, '2026-12', '2026-12-01').cards.map((c) => c.st.id), [casa.id]);
  // gasto do Douglas no cartão dela: não é pago pela casa (ela paga com o dinheiro dela)
  data.notes![tx(dela, 'Cinemark')] = { person: 'p1' };
  const v2 = personalView(data, '2026-12');
  assertEq(v2.rows.find((r) => r.person === 'p1')!.deposit, 22000, 'depósito do Douglas não cai');
  delete data.notes![tx(dela, 'Cinemark')];
  const kept = sanitize(JSON.parse(JSON.stringify(data)));
  assertEq(kept.house!.houseAccounts, ['p1']);
  assertEq(kept.notes![tx(casa, 'Outback')].scope, 'casa');
});

test('pessoal no débito da conta da casa: sai do depósito e do Livre (não está em nenhuma fatura)', () => {
  const data = emptyData();
  const ext = parseCsvBytes(enc(['Data,Valor,Identificador,Descrição', '05/11/2026,5000.00,a1,Transferência recebida - EMPRESA EXEMPLO LTDA', '10/11/2026,-210.00,a2,Compra no débito - RESTAURANTE SABOR', '12/11/2026,-80.00,a3,Compra no débito - CINEMARK'].join('\n')), 'NU_1_01NOV2026_30NOV2026.csv');
  data.statements = [ext];
  data.people = [{ id: 'p1', name: 'Douglas', aliases: [], cards: [] }];
  data.owners = { [ext.id]: 'p1' };
  data.house = emptyHousehold();
  const h = data.house;
  h.houseAccounts = ['p1'];
  h.incomes = [{ id: 'r1', person: 'p1', name: 'Salário', amount: 500000 }];
  h.allowances = [{ id: 'd1', person: 'p1', amount: 150000, areas: [] }];
  const p = planView(data, '2026-11', '2026-11-30');
  assertEq(p.allowances[0].byHouse, 29000);
  assertEq(p.allowances[0].deposit, 121000);
  assertEq(p.personalOut, 150000, 'o combinado inteiro sai: 1.210 depositados + 290 já saíram da conta');
  assertEq(p.free, 500000 - p.bills.total - p.saveGoal - 150000);
  assert(personalView(data, '2026-11').cards.some((c) => c.st.id === ext.id), 'a conta da casa aparece com o pessoal');
});

test('fatura de outra pessoa no mesmo mês não apaga a primeira; a mesma fatura exportada de novo substitui', () => {
  const fatura = (rows: string[]) => parseCsvBytes(enc(['date,title,amount', ...rows].join('\n')), 'Nubank_2026-12-07.csv');
  const dele = fatura(['2026-11-03,Supermercado Bom Preço,700.00', '2026-11-05,Cinemark,80.00']);
  const dela = fatura(['2026-11-10,Renner,60.00', '2026-11-12,Padaria Pão Bom,20.00']);
  const a = placeStatement([dele], dela);
  assertEq(a.replaces, undefined);
  assertEq(a.st.id, `${dele.id}~2`);
  assert(a.st.txs.every((t) => t.id.startsWith(`${dele.id}~2#`)), 'lançamentos com id próprio');
  const all = [dele, a.st];
  const deNovo = fatura(['2026-11-03,Supermercado Bom Preço,700.00', '2026-11-05,Cinemark,80.00', '2026-11-20,Posto Shell,100.00']);
  assertEq(placeStatement(all, deNovo).replaces, dele.id, 'a dele atualizada');
  const delaDeNovo = fatura(['2026-11-10,Renner,60.00', '2026-11-12,Padaria Pão Bom,20.00', '2026-11-25,Cinemark,30.00']);
  const b = placeStatement(all, delaDeNovo);
  assertEq([b.replaces, b.st.id], [`${dele.id}~2`, `${dele.id}~2`], 'a dela atualizada, com o id dela');
});

test('itens da área: carro pelo estabelecimento e por lançamento', () => {
  const data = twoMonths();
  const h = data.house!;
  h.items = [{ id: 'i1', area: 'automoveis', name: 'Onix' }, { id: 'i2', area: 'automoveis', name: 'Moto' }];
  let v = houseView(data, '2026-11');
  const posto = v.txs.filter((t) => t.area === 'automoveis');
  h.itemKeys = { [posto[0].tx.key]: 'i1' };
  data.notes = { [posto[1].tx.id]: { item: 'i2' } };
  v = houseView(data, '2026-11');
  assertEq(v.areas.find((a) => a.area.id === 'automoveis')!.items.map((b) => [b.label, b.value]), [['i1', 30000], ['i2', 10000]]);
  data.notes = { [posto[1].tx.id]: { item: '-' } };
  v = houseView(data, '2026-11');
  assertEq(v.areas.find((a) => a.area.id === 'automoveis')!.items.map((b) => [b.label, b.value]), [['i1', 30000], ['', 10000]]);
});

test('comparação com o mês anterior e a média', () => {
  const data = twoMonths();
  const c = houseCompare(data, '2026-11');
  assertEq(c.prevPeriod, '2026-10');
  assertEq(c.byArea.get('alimentacao')!.prev, 50000);
  assertEq(c.byArea.get('automoveis')!.avg, 20000);
  assertEq(c.spend.prev, 50000 + 5590 + 20000 + 180000);
});

test('dados novos da casa sobrevivem ao salvar e abrir', () => {
  const data = twoMonths();
  const h = data.house!;
  h.bills = [{ id: 'c1', name: 'Aluguel', amount: 180000, day: 6, keys: ['k'], match: 'imob' }];
  h.billPaid = { '2026-11': { c1: true, sumiu: true } };
  h.allowances = [{ id: 'd1', person: 'p1', amount: 50000, areas: ['automoveis', 'nao-existe'] }, { id: 'd2', person: 'ninguem', amount: 1, areas: [] }];
  h.saveTarget = 10;
  h.reserve = { initial: 100, fromStatements: false, goal: 1000, entries: [{ id: 'g', date: '2026-11-01', amount: 5 }, { id: 'x', date: 'ruim', amount: 1 }] };
  h.items = [{ id: 'i1', area: 'automoveis', name: 'Onix' }, { id: 'i2', area: 'sumiu', name: 'X' }];
  h.itemKeys = { a: 'i1', b: 'i2' };
  h.fixedKeys = { a: true, b: 'x' as unknown as boolean };
  h.fixedCats = ['Mercado'];
  const o = sanitize(JSON.parse(JSON.stringify(data))).house!;
  assertEq(o.bills, [{ id: 'c1', name: 'Aluguel', amount: 180000, keys: ['k'], day: 6, match: 'imob' }]);
  assertEq(o.billPaid, { '2026-11': { c1: true } });
  assertEq(o.allowances, [{ id: 'd1', person: 'p1', amount: 50000, areas: ['automoveis'] }]);
  assertEq(o.saveTarget, 10);
  assertEq(o.reserve, { initial: 100, fromStatements: false, entries: [{ id: 'g', date: '2026-11-01', amount: 5 }], goal: 1000 });
  assertEq(o.items, [{ id: 'i1', area: 'automoveis', name: 'Onix' }]);
  assertEq(o.itemKeys, { a: 'i1' });
  assertEq(o.fixedKeys, { a: true });
  assertEq(o.fixedCats, ['Mercado']);
});

test('divisão por área e pessoa: mesma % para todos, valor pela renda; área de cada um vira o depósito; teto do cartão', () => {
  const data = emptyData();
  const casa = parseCsvBytes(enc(['date,title,amount', '2026-11-03,Supermercado Bom Preço,700.00', '2026-11-05,Cinemark,80.00', '2026-11-09,Renner,200.00'].join('\n')), 'Nubank_2026-12-07.csv');
  data.statements = [casa];
  data.people = [{ id: 'p1', name: 'Ana', aliases: [], cards: [] }, { id: 'p2', name: 'Bia', aliases: [], cards: [] }, { id: 'p3', name: 'Cida', aliases: [], cards: [] }];
  data.owners = { [casa.id]: 'p1' };
  data.house = emptyHousehold();
  const h = data.house;
  h.houseAccounts = ['p1'];
  h.incomes = [
    { id: 'r1', person: 'p1', name: 'Salário', amount: 200000 },
    { id: 'r2', person: 'p2', name: 'Salário', amount: 1000000 },
    { id: 'r3', person: 'p3', name: 'Aposentadoria', amount: 100000 },
    { id: 'r4', person: 'p3', name: 'Pensão', amount: 400000 },
  ];
  h.areas.find((a) => a.id === 'moradia')!.target = 40;
  const pes = h.areas.find((a) => a.id === 'pessoal')!;
  pes.target = 40;
  pes.personal = true;
  h.saveTarget = 15;
  h.bills = [{ id: 'c1', name: 'Academia da Ana', amount: 30000, keys: [], payer: 'p3', onCard: true }, { id: 'c2', name: 'Internet', amount: 10000, keys: [], onCard: true }];
  h.personalOnCard = ['p2'];
  h.cardExtra = 150000;
  const sv = splitView(data, '2026-11');
  const line = (id: string) => sv.lines.find((l) => l.id === id)!;
  assertEq(line('moradia').values, [80000, 400000, 200000], 'cada um põe 40% da própria renda');
  assertEq(line('moradia').total, 680000);
  assertEq(line('guardar').values, [30000, 150000, 75000]);
  assertEq(line('sem-destino').pct, 5);
  assertEq(sv.pctTotal, 95);
  // Vestuário (Renner) e Lazer (Cinemark) estão na área de cada um: gasto da Ana (dona do cartão)
  assertEq(line('pessoal').realBy, [28000, 0, 0]);
  const cida = sv.people.find((p) => p.person === 'p3')!;
  assertEq([cida.personal, cida.billsTotal, cida.free], [200000, 30000, 170000], 'a academia da Ana sai do pessoal da Cida');
  const al = effectiveAllowances(data, '2026-11');
  assertEq(al.map((a) => [a.person, a.amount]), [['p1', 80000], ['p2', 400000], ['p3', 170000]]);
  assertEq(personalView(data, '2026-11').rows.find((r) => r.person === 'p1')!.deposit, 80000, 'nov: a fatura ainda não foi paga');
  const pv = personalView(data, '2026-12');
  assertEq(pv.rows.find((r) => r.person === 'p1')!.deposit, 80000 - 28000, 'o pessoal da Ana no cartão da casa sai do depósito do mês em que a fatura vence');
  // teto: internet + outros da casa + academia (paga pela Cida, que não gasta no cartão) + pessoal da Bia
  assertEq(sv.ceiling, 10000 + 150000 + 30000 + 400000);
  const kept = sanitize(JSON.parse(JSON.stringify(data))).house!;
  assertEq([kept.areas.find((a) => a.id === 'pessoal')!.personal, kept.bills![0].payer, kept.bills![0].onCard, kept.personalOnCard, kept.cardExtra], [true, 'p3', true, ['p2'], 150000]);
});

test('conta que vem no cartão não soma de novo nas contas do mês (já está na fatura)', () => {
  const data = twoMonths();
  const h = data.house!;
  h.bills = [{ id: 'c1', name: 'Internet', amount: 10000, keys: [], onCard: true }, { id: 'c2', name: 'Aluguel', amount: 180000, keys: [] }];
  const b = billsView(data, '2026-12', '2026-12-01');
  const card = b.cards.reduce((s, c) => s + c.due, 0);
  assertEq(b.total, 180000 + card, 'internet fica de fora do total');
  assertEq(b.rows.length, 2, 'mas continua na lista');
});

await done();
