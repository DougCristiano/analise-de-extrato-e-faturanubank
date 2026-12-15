// Testes do Meu carro: previsto de cada mês, real vindo do extrato, parcelas, garantia e informações que faltam.
import { parseCsvBytes } from '../src/core/tabular.ts';
import { emptyData } from '../src/core/analysis.ts';
import { autoLinkLoans, byMember, carAccum, carMonth, newTrack, carSpan, costPlanned, loanCandidates, loanStatus, missingInfo, newCar, upcoming, warranty } from '../src/core/car.ts';
import { sanitize } from '../src/ui/storage.ts';
import { addLoanBill, billsView, loansWithoutBill } from '../src/core/houseplan.ts';
import { carPlannedMonth, projection } from '../src/core/projection.ts';
import { ensureHouse, houseView, isFixed } from '../src/core/house.ts';
import type { AppData, Car } from '../src/core/types.ts';
import { assert, assertEq, done, test } from './assert.ts';
import { expectedDate, lastBusinessDay, nextBusinessDay, nthBusinessDay, parseWhen, whenValue } from '../src/core/businessday.ts';

const enc = (s: string) => new TextEncoder().encode(s);

function car(): Car {
  const c = newCar('k:1', 'Nivus');
  c.price = 11099000;
  c.pickup = '2026-12-15';
  c.loan = { amount: 215000, count: 48, first: '2027-01-10', match: 'volkswagen' };
  c.oneOffs = [
    { id: 'o1', name: 'Entrada', amount: 3500000, date: '2026-12-15' },
    { id: 'o2', name: 'Câmera de ré', amount: 100000, date: '2026-12-15' },
  ];
  const cost = (id: string) => c.costs.find((x) => x.id === id)!;
  Object.assign(cost('ipva'), { start: '2027-01', splits: 3 });
  Object.assign(cost('seguro'), { min: 30000, max: 45000 });
  Object.assign(cost('combustivel'), { amount: 20000 });
  Object.assign(cost('revisao'), { amount: 80000 });
  c.reserveMin = 300000;
  c.reserveMax = 500000;
  return c;
}

function data(): AppData {
  const d = emptyData();
  d.statements.push(
    parseCsvBytes(
      enc(
        [
          'Data,Valor,Identificador,Descrição',
          '05/01/2027,8000.00,e1,Transferência recebida - EMPRESA EXEMPLO LTDA',
          '10/01/2027,-2150.00,e2,Pagamento de boleto efetuado - BANCO VOLKSWAGEN SA',
          '12/01/2027,-180.00,e3,Compra no débito - POSTO SHELL CENTRO',
          '15/01/2027,-1479.95,e4,Pagamento de boleto efetuado - DETRAN RJ IPVA 2027',
          '20/01/2027,-25.00,e5,Compra no débito - ESTAPAR ESTACIONAMENTO',
        ].join('\n'),
      ),
      'NU_1_01JAN2027_31JAN2027.csv',
    ),
  );
  return d;
}

test('previsto: mensal, faixa, IPVA em cotas e revisão depois da retirada', () => {
  const c = car();
  const ipva = c.costs.find((x) => x.id === 'ipva')!;
  assertEq(costPlanned(c, ipva, '2027-01'), { value: 147986, part: [1, 3] }, '4% de 110.990 / 3');
  assertEq(costPlanned(c, ipva, '2027-03')?.value, 443960 - 2 * 147986, 'última cota fecha o total');
  assertEq(costPlanned(c, ipva, '2027-04'), undefined);
  assertEq(costPlanned(c, ipva, '2028-01')?.part, [1, 3], 'todo ano');
  assertEq(costPlanned(c, c.costs.find((x) => x.id === 'seguro')!, '2027-05'), { value: 37500 }, 'meio da faixa');
  const rev = c.costs.find((x) => x.id === 'revisao')!;
  assertEq(costPlanned(c, rev, '2027-11'), undefined);
  assertEq(costPlanned(c, rev, '2027-12'), { value: 80000 }, '12 meses depois da retirada');
  assertEq(costPlanned(c, c.costs.find((x) => x.id === 'combustivel')!, '2026-11'), undefined, 'antes da retirada não há custo');
});

test('sem mês definido vira reserva mensal; sem valor não conta', () => {
  const c = newCar('k:2', 'Carro');
  c.costs.find((x) => x.id === 'revisao')!.amount = 78000;
  assertEq(costPlanned(c, c.costs.find((x) => x.id === 'revisao')!, '2027-03'), { value: 6500, provision: true });
  assertEq(costPlanned(c, c.costs.find((x) => x.id === 'licenciamento')!, '2027-03'), undefined);
  assertEq(missingInfo(c), ['data de retirada (garantia e revisões)', 'valor de IPVA', 'valor de Seguro', 'valor de Combustível', 'mês de Revisão', 'valor de Licenciamento']);
});

test('real do mês vem do extrato: parcela, IPVA, combustível e outros do carro', () => {
  const m = carMonth(data(), car(), '2027-01');
  const r = (id: string) => m.rows.find((x) => x.id === id)!;
  assert(m.hasData, 'mês com extrato');
  assertEq(r('parcela').real, 215000);
  assertEq(r('parcela').n, 1);
  assertEq(r('ipva').real, 147995);
  assertEq(r('combustivel').real, 18000);
  assertEq(r('outros').real, 2500, 'estacionamento');
  assertEq(r('licenciamento').real, 0, 'DETRAN com "ipva" foi para o IPVA');
  assertEq(m.planned, 215000 + 147986 + 37500 + 20000);
  assertEq(m.real, 215000 + 147995 + 18000 + 2500);
});

test('valor digitado vence o automático; mês sem documento só tem o digitado', () => {
  const c = car();
  c.actual = { '2027-01': { combustivel: 25000 }, '2027-02': { seguro: 41000 } };
  const d = data();
  assertEq(carMonth(d, c, '2027-01').rows.find((x) => x.id === 'combustivel')!.real, 25000);
  const feb = carMonth(d, c, '2027-02');
  assert(!feb.hasData, 'fevereiro sem documento');
  assertEq(feb.real, 41000);
  assertEq(feb.rows.find((x) => x.id === 'parcela')!.real, undefined);
  assertEq(feb.plannedWithReal, 37500);
});

test('parcelas pagas, restantes e o que falta pagar', () => {
  const s = loanStatus(data(), car(), '2027-03-20')!;
  assertEq(s.paid, 1);
  assertEq(s.remaining, 47);
  assertEq(s.left, 47 * 215000);
  assertEq(s.current, 3);
  assertEq(s.lastMonth, '2030-12');
  assertEq(s.missing, [], 'fev e mar sem documentos: não acusa');
  const c = car();
  c.actual = { '2027-02': { parcela: 215000 } };
  assertEq(loanStatus(data(), c, '2027-03-20')!.paid, 2);
});

test('garantia: fim e parcelas depois dela; próximos vencimentos', () => {
  const w = warranty(car(), '2027-01-10')!;
  assertEq(w.end, '2029-12-15');
  assertEq(w.loanAfter, 13, 'dez/2029 a dez/2030');
  assertEq(w.afterFrom, '2029-12');
  const up = upcoming(car(), '2027-01-10');
  assertEq(up.filter((u) => u.name.startsWith('IPVA')).map((u) => u.name), ['IPVA (cota 1/3)', 'IPVA (cota 2/3)', 'IPVA (cota 3/3)']);
  assert(up.some((u) => u.period === '2027-02' && u.name.startsWith('Parcela 2/48')), 'próxima parcela');
  assert(up.some((u) => u.name === 'Revisão' && u.period === '2027-12'), 'revisão');
  assert(upcoming(car(), '2030-06-01').some((u) => u.name === 'Última parcela (48ª)' && u.period === '2030-12'), 'última parcela');
});

test('antes do carro existir não há previsto nem real', () => {
  const c = newCar('k:3', 'Carro', '2027-01');
  c.costs.find((x) => x.id === 'combustivel')!.amount = 20000;
  c.loan = { amount: 215000, count: 2 };
  const d = data();
  assertEq(carMonth(d, c, '2026-12').planned, 0);
  assertEq(carMonth(d, c, '2027-01').planned, 235000, 'parcela sem data conta a partir do cadastro');
  assertEq(carMonth(d, c, '2027-03').planned, 20000, 'só 2 parcelas');
  c.created = '2027-02';
  const jan = carMonth(d, c, '2027-01');
  assert(!jan.hasData && jan.real === 0, 'extrato de janeiro não conta: carro é de fevereiro');
});

test('ano e acumulado', () => {
  const d = data();
  const y = carSpan(d, car(), '2027-01', '2027-12');
  assertEq(y.months.length, 12);
  assertEq(y.monthsWithReal, 1);
  const a = carAccum(d, car(), '2027-01-31');
  assertEq(a.from, '2026-12');
  assertEq(a.oneOffs, 3600000);
  assertEq(a.span!.real, 215000 + 147995 + 18000 + 2500);
});

test('dados do carro são validados ao salvar', () => {
  const d = sanitize({ version: 1, statements: [], rulesText: '', overrides: {}, subs: {}, cars: [{ ...car(), loan: { amount: 215000, count: 48, first: 'amanhã' }, actual: { '2027-01': { parcela: 215000, xyz: 5, seguro: -3 } } }, { id: '' }] });
  assertEq(d.cars?.length, 1);
  assertEq(d.cars![0].loan, { amount: 215000, count: 48 });
  assertEq(d.cars![0].actual, { '2027-01': { parcela: 215000 } });
  assertEq(d.cars![0].costs.length, 5);
});


test('painel: boleto da parcela “A classificar” vai para Automóvel; conta cadastrada vira fixo', () => {
  const d = data();
  const before = houseView(d, '2027-01');
  const boleto = before.txs.find((h) => /VOLKSWAGEN/.test(h.tx.raw + h.tx.desc))!;
  assert(boleto !== undefined, 'boleto no mês');
  d.cars = [car()];
  const v = houseView(d, '2027-01');
  const h = v.txs.find((x) => x.tx.id === boleto.tx.id)!;
  if (boleto.tx.category === 'A classificar') {
    assertEq(h.tx.category, 'Automóvel');
    assertEq(v.unclassified, before.unclassified - 1);
  }
  const house = ensureHouse(d);
  assert(!isFixed(house, h.tx), 'sem conta, não é fixo');
  house.bills = [{ id: 'c:1', name: 'Financiamento', amount: 215000, keys: [], match: 'volkswagen' }];
  assert(isFixed(house, h.tx), 'pagamento da conta cadastrada é fixo');
  const streaming = { ...h.tx, key: 'netflix', category: 'Streaming e apps', sub: false };
  house.bills = [];
  assert(isFixed(house, streaming), 'categoria fixa conta como fixo');
  assert(!isFixed(house, streaming, { netflix: false }), 'desmarcado como assinatura: não fica fixo pela categoria');
});

test('parcela sem número de parcelas fica salva e entra todo mês; IPVA com valor fixo vence a %', () => {
  const d = sanitize({ version: 1, statements: [], rulesText: '', overrides: {}, subs: {}, cars: [{ ...car(), loan: { amount: 215000, match: 'volkswagen' } }] });
  const c = d.cars![0];
  assertEq(c.loan, { amount: 215000, count: 0, match: 'volkswagen' }, 'sem count não some ao recarregar');
  assert(missingInfo(c).includes('número de parcelas'), 'avisa que falta o número');
  const up = upcoming(c, '2026-12-13');
  assert(up.some((u) => u.name.startsWith('Parcela (todo mês')), 'próximos vencimentos mostram a parcela');
  const ipva = c.costs.find((x) => x.id === 'ipva')!;
  ipva.amount = 150000;
  ipva.start = '2027-01';
  ipva.splits = 1;
  assertEq(costPlanned(c, ipva, '2027-01')?.value, 150000, 'valor fixo, não 4% do preço');
  c.loan = { amount: 215000, count: 0, first: '2027-01-10' };
  assert(upcoming(c, '2027-03-01').some((u) => u.name.startsWith('Parcela 4 (todo mês')), 'com 1ª e sem número: Parcela n');
});

test('conta da parcela do carro só vale da 1ª à última; previsão dos próximos meses inclui o carro', () => {
  const d = data();
  const c = car();
  d.cars = [c];
  const house = ensureHouse(d);
  house.bills = [{ id: 'c:1', name: 'Parcela do carro', amount: 215000, keys: [], match: 'volkswagen', car: c.id }];
  assertEq(billsView(d, '2026-11', '2026-12-15').rows.length, 0, 'antes da 1ª parcela não há conta');
  assertEq(billsView(d, '2027-01', '2027-01-15').rows.length, 1);
  assertEq(billsView(d, '2031-01', '2031-01-15').rows.length, 0, 'depois da 48ª não há conta');
  assertEq(carPlannedMonth(d, '2027-02'), 215000 + 147986, 'parcela + cota do IPVA');
  const p = projection(d, '2027-01', 2);
  assertEq(p.rows[0].car, 215000 + 147986);
  assert(p.rows[0].committed >= p.rows[0].car, 'carro entra no comprometido');
});

test('conta com “vale de / até”; sugestão de financiamento; parcela nas contas pela tela do carro', () => {
  const d = data();
  const house = ensureHouse(d);
  house.bills = [{ id: 'c:2', name: 'Escola', amount: 90000, keys: [], from: '2027-02', until: '2027-11' }];
  assertEq(billsView(d, '2027-01', '2027-01-15').rows.length, 0, 'antes do “de”');
  assertEq(billsView(d, '2027-02', '2027-02-15').rows.length, 1);
  assertEq(billsView(d, '2027-12', '2027-12-15').rows.length, 0, 'depois do “até”');
  const kept = sanitize(JSON.parse(JSON.stringify(d)));
  assertEq(kept.house!.bills![0].from, '2027-02', 'de/até sobrevivem ao salvar');
  assertEq(kept.house!.bills![0].until, '2027-11');

  const c = loanCandidates(d);
  assertEq(c.length, 1, 'acha o boleto do banco da montadora');
  assertEq(c[0].match, 'banco volkswagen');
  assertEq(c[0].amount, 215000);

  const k = car();
  d.cars = [k];
  assertEq(loansWithoutBill(d, ensureHouse(d)).length, 1);
  assert(addLoanBill(d, k.id, '2026-12') !== null, 'inclui a parcela');
  assertEq(loansWithoutBill(d, ensureHouse(d)).length, 0, 'depois de incluir, não sugere de novo');
  assertEq(addLoanBill(d, k.id, '2026-12'), null, 'não duplica');
});

test('aba personalizada (cachorros): custos por texto, Outros por categoria, membros e salvar', () => {
  const d = emptyData();
  d.statements.push(
    parseCsvBytes(
      enc(
        [
          'Data,Valor,Identificador,Descrição',
          '03/03/2027,-189.90,p1,Compra no débito - CASA DE RACAO BOM PRECO',
          '08/03/2027,-90.00,p2,Compra no débito - PET SHOP BANHO E TOSA AMIGO',
          '12/03/2027,-250.00,p3,Compra no débito - CLINICA VETERINARIA PATA',
          '15/03/2027,-79.90,p4,Compra no débito - PETZ LOJA 12',
          '20/03/2027,-300.00,p5,Compra no débito - SUPERMERCADO EXTRA',
        ].join('\n'),
      ),
      'NU_1_01MAR2027_31MAR2027.csv',
    ),
  );
  const t = newTrack('t:1', 'pets', '2027-01');
  assertEq(t.kind, 'track');
  t.costs.find((c) => c.id === 'racao')!.amount = 20000;
  t.costs.find((c) => c.id === 'vacina')!.amount = 36000;
  t.costs.find((c) => c.id === 'vacina')!.start = '2027-05';
  t.members = ['Thor', 'Mel'];
  t.costs.find((c) => c.id === 'vet')!.who = 'Thor';
  const m = carMonth(d, t, '2027-03');
  const real = (id: string) => m.rows.find((r) => r.id === id)?.real;
  assertEq(real('racao'), 18990, 'ração pelo texto');
  assertEq(real('banho'), 9000, 'banho pelo texto');
  assertEq(real('vet'), 25000, 'veterinário pelo texto');
  assertEq(real('outros'), 7990, 'Petz sem custo cai em Outros pela categoria');
  assertEq(m.real, 18990 + 9000 + 25000 + 7990, 'o mercado não entra');
  assertEq(m.planned, 20000, 'vacina só em maio');
  assertEq(carMonth(d, t, '2027-05').planned, 56000);
  assert(missingInfo(t).every((x) => !x.includes('retirada')), 'aba não pede data de retirada');
  const bm = byMember(t, m);
  assertEq(bm.find((x) => x.who === 'Thor')!.real, 25000);
  assertEq(bm.find((x) => x.who === 'Mel')!.real, 0);
  assertEq(bm.find((x) => x.who === '')!.real, 18990 + 9000 + 7990);
  assertEq(carMonth(d, { ...t, created: '2027-04' }, '2027-03').real, 0, 'antes do “acompanhar desde” não conta');
  d.tracks = [t];
  const kept = sanitize(JSON.parse(JSON.stringify(d)));
  assertEq(kept.tracks!.length, 1);
  assertEq(kept.tracks![0].kind, 'track');
  assertEq(kept.tracks![0].members, ['Thor', 'Mel']);
  assertEq(kept.tracks![0].otherCats, ['Pets e veterinário']);
  assertEq(kept.tracks![0].costs.find((c) => c.id === 'vet')!.who, 'Thor');
  assertEq(kept.cars, undefined, 'aba não vira carro');
});

test('Próximos meses inclui as contas da casa (com vale de/até); gasto único antes do “acompanhar desde” não conta', () => {
  const d = data();
  const house = ensureHouse(d);
  house.bills = [
    { id: 'c:a', name: 'Aluguel', amount: 180000, keys: [], day: 5 },
    { id: 'c:e', name: 'Escola', amount: 90000, keys: [], from: '2027-03', until: '2027-04' },
  ];
  const p = projection(d, '2027-01', 4);
  assertEq(p.rows.map((r) => r.bills), [180000, 270000, 270000, 180000]);
  assert(p.rows.every((r) => r.committed >= r.bills), 'contas no comprometido');
  const t = newTrack('t:2', 'blank', '2027-01');
  t.oneOffs = [{ id: 'o1', name: 'Cama', amount: 30000, date: '2026-12-10' }, { id: 'o2', name: 'Coleira', amount: 5000, date: '2027-01-10' }];
  assertEq(carAccum(d, t, '2027-02-01').oneOffs, 5000, 'só o que é a partir de jan/2027');
  assertEq(carAccum(d, t, '2027-02-01').from, '2027-01');
});

test('dias úteis: último, 5º, feriados móveis e vencimento no fim de semana', () => {
  assertEq(lastBusinessDay('2026-12'), '2026-12-30', '31/12 os bancos não abrem ao público');
  assertEq(lastBusinessDay('2027-01'), '2027-01-29', 'sex 29/01 (31 é domingo)');
  assertEq(nthBusinessDay('2027-01', 5), '2027-01-08', '1º é feriado; 4,5,6,7,8');
  assertEq(lastBusinessDay('2027-03'), '2027-03-31');
  assertEq(nextBusinessDay('2027-02-08'), '2027-02-10', 'Carnaval 2027: 8 e 9/02');
  assertEq(nextBusinessDay('2027-03-26'), '2027-03-29', 'Sexta Santa 26/03/2027');
  assertEq(nextBusinessDay('2026-11-20'), '2026-11-23', 'Consciência Negra (sexta)');
  assertEq(expectedDate('2027-05', 1, undefined, true), '2027-05-03', 'dia 1 (feriado, sábado) → segunda');
  assertEq(expectedDate('2027-05', 1), '2027-05-01', 'sem roll fica no dia');
  assertEq(parseWhen('u5'), { day: 5, dayRule: 'util' });
  assertEq(parseWhen('ult'), { dayRule: 'ultimo' });
  assertEq(parseWhen('d40'), {});
  assertEq(whenValue(5, 'util'), 'u5');
});

test('conta com dia no fim de semana vence no próximo dia útil; renda no último dia útil; regra salva', () => {
  const d = data();
  const house = ensureHouse(d);
  house.bills = [{ id: 'c:a', name: 'Aluguel', amount: 180000, keys: [], day: 31 }, { id: 'c:b', name: 'Condomínio', amount: 60000, keys: [], day: 5, dayRule: 'util' }];
  const v = billsView(d, '2027-01', '2027-01-02');
  assertEq(v.rows.find((r) => r.bill.id === 'c:a')!.dueDate, '2027-02-01', '31/01/2027 é domingo');
  assertEq(v.rows.find((r) => r.bill.id === 'c:b')!.dueDate, '2027-01-08');
  const kept = sanitize(JSON.parse(JSON.stringify(d)));
  assertEq(kept.house!.bills!.find((b) => b.id === 'c:b')!.dayRule, 'util');
});

test('Próximos meses usa a renda cadastrada (mesma base do Painel), não só a que apareceu no extrato', () => {
  const d = data();
  ensureHouse(d).incomes = [
    { id: 'r:a', person: 'p:a', name: 'Salário', amount: 800000, day: 5 },
    { id: 'r:j', person: 'p:j', name: 'Salário', amount: 350000, day: 10 },
  ];
  const p = projection(d, '2027-01', 1);
  assertEq(p.income, 1150000);
  assertEq(p.incomeFrom, 'cadastro');
  assertEq(p.rows[0].leftover, 1150000 - p.rows[0].total);
});

test('conta da parcela cadastrada à mão não conta duas vezes em Próximos meses e vence no dia da 1ª parcela', () => {
  const d = data();
  const c = car();
  d.cars = [c];
  const house = ensureHouse(d);
  house.bills = [{ id: 'c:vw', name: 'Financ VW', amount: 215000, keys: [], match: 'volkswagen' }, { id: 'c:a', name: 'Aluguel', amount: 180000, keys: [], day: 5 }];
  const p = projection(d, '2027-01', 2);
  assertEq(p.rows[0].bills, 180000, 'só o aluguel na coluna de contas');
  assertEq(p.rows[0].car, 215000 + 147986, 'a parcela (e a cota do IPVA) só na coluna do carro');
  assertEq(billsView(d, '2026-12', '2026-12-15').rows.map((r) => r.bill.name), ['Aluguel'], 'antes da 1ª parcela a conta manual da parcela também não vale');
  const r = billsView(d, '2027-02', '2027-02-15').rows.find((x) => x.bill.id === 'c:vw')!;
  assertEq(r.dueDate, '2027-02-10', 'dia da 1ª parcela');
});

test('carro criado sem texto da parcela: ao importar, liga o boleto de mesmo valor ao carro e à conta', () => {
  const d = data();
  const c = car();
  delete c.loan!.match;
  d.cars = [c];
  ensureHouse(d).bills = [{ id: 'c:p', name: 'Parcela do carro', amount: 215000, keys: [], car: c.id }];
  const linked = autoLinkLoans(d);
  assertEq(linked.length, 1);
  assertEq(c.loan!.match, 'banco volkswagen');
  assertEq(d.house!.bills![0].match, 'banco volkswagen');
  assertEq(autoLinkLoans(d).length, 0, 'não liga de novo');
});

done();
