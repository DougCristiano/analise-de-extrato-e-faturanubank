// Saldo família: quem colocou quanto, para onde saiu, gasto pelo app de cada um, dia do salário e limite do cartão.
import { parseRows } from '../src/core/tabular.ts';
import { emptyData } from '../src/core/analysis.ts';
import { defaultAreas } from '../src/core/house.ts';
import { balanceCheck, cardRoom, familyFlow, keepInBalance, salaryDay } from '../src/core/family.ts';
import { houseView } from '../src/core/house.ts';
import { personalView } from '../src/core/personal.ts';
import type { AppData, Household } from '../src/core/types.ts';
import { assertEq, done, test } from './assert.ts';

const MOV = 'Movimento automático para realização de transação compartilhada';
const extrato = () => {
  const st = parseRows(
    [
      ['Data', 'Valor', 'Identificador', 'Descrição'],
      ['2026-10-01', '-300.00', 'a1', 'Pagamento de boleto efetuado (saldo compartilhado) - LUZ DA CIDADE'],
      ['2026-10-01', '210.00', 'a2', `${MOV} - Bia Souza Lima - CPF •••.1-•• - Conta 1-1`],
      ['2026-10-01', '90.00', 'a3', `${MOV} - Ana Costa Reis - CPF •••.2-•• - Conta 2-2`],
      ['2026-10-02', '-1000.00', 'a4', 'Pagamento de fatura (saldo compartilhado)'],
      ['2026-10-02', '700.00', 'a5', `${MOV} - Bia Souza Lima - CPF •••.1-•• - Conta 1-1`],
      ['2026-10-02', '300.00', 'a6', `${MOV} - Ana Costa Reis - CPF •••.2-•• - Conta 2-2`],
      ['2026-10-05', '-400.00', 'a7', 'Transferência enviada pelo Pix (saldo compartilhado) - Ana Costa Reis - CPF •••.2-•• - Conta 9-9'],
      ['2026-10-06', '-200.00', 'a8', 'Transferência enviada pelo Pix (saldo compartilhado) - Bia Souza Lima - CPF •••.1-•• - Conta 7-7'],
      ['2026-10-19', '-79.87', 'a9', `${MOV} - Bia Souza Lima - CPF •••.1-•• - Conta 1-1`],
      ['2026-10-20', '184.75', 'a10', 'Transferência recebida pelo Pix - FULANO DE TAL - •••.3-•• - BANCO X'],
    ],
    { fileName: 'NU_1_01OUT2026_31OUT2026.csv', source: 'csv', bank: 'nubank', kind: 'extrato' },
  );
  st.summary.closingBalance = 50000;
  return st;
};

const base = (): AppData => {
  const data = emptyData();
  data.people = [
    { id: 'p:c', name: 'Caio', aliases: [], cards: [] },
    { id: 'p:b', name: 'Bia Lima', aliases: [], cards: [] },
    { id: 'p:a', name: 'Ana Reis', aliases: [], cards: [] },
  ] as AppData['people'];
  const st = extrato();
  data.statements = [st];
  data.owners = { [st.id]: 'p:c' };
  data.house = {
    areas: defaultAreas(),
    incomes: [
      { id: 'r1', person: 'p:b', name: 'Salário', amount: 700000 },
      { id: 'r2', person: 'p:a', name: 'Salário', amount: 300000 },
    ],
    incomeKeys: {},
    received: {},
    houseAccounts: ['p:c'],
    personalOnCard: ['p:b'],
    saveTarget: 10,
  } as unknown as Household;
  data.house!.areas.find((a) => a.id === 'casa')!.target = 50;
  data.house!.areas.find((a) => a.id === 'lazer')!.target = 20;
  return data;
};

test('saldo família: quem colocou, para onde saiu', () => {
  const f = familyFlow(base(), '2026-10');
  assertEq(f.shared, true);
  assertEq(f.inPeople.map((p) => `${p.name}:${p.value}:${Math.round(p.share * 100)}:${Math.round((p.byIncome ?? 0) * 100)}`).join(','), 'Bia Lima:91000:70:70,Ana Reis:39000:30:30');
  assertEq(f.inOutside, 18475);
  assertEq(f.outCard, 100000);
  assertEq(f.outSpend, 30000);
  assertEq(f.toPeople.map((o) => `${o.name}:${o.sent}:${o.app}`).join(','), 'Ana Reis:40000:0,Bia Lima:20000:7987');
});

test('gasto pelo app dela com o saldo família: é gasto pessoal dela, não transferência', () => {
  const data = base();
  const v = houseView(data, '2026-10');
  const t = v.txs.find((x) => x.tx.id.endsWith('#8'))!;
  assertEq(t.tx.person, 'p:b');
  assertEq(t.area, 'lazer');
  assertEq(personalView(data, '2026-10').rows.find((r) => r.person === 'p:b')!.spent, 7987);
});

test('Pix para a caixinha marcado como investimento conta como guardado', () => {
  const data = base();
  const id = data.statements[0].txs.find((t) => t.desc.includes('Ana Costa') && t.amount > 0 && t.raw.includes('Pix'))!.id;
  assertEq(houseView(data, '2026-10').saved, 0);
  data.house!.transferKind = { [id]: 'investimento' };
  assertEq(houseView(data, '2026-10').saved, 40000);
  const f = familyFlow(data, '2026-10');
  assertEq(f.toPeople.find((o) => o.person === 'p:a')!.invest, 40000);
});

test('dia do salário: investir, depósito de quem paga no débito, contas, reserva', () => {
  const data = base();
  const sd = salaryDay(data, '2026-10', '2026-10-25');
  assertEq(sd.steps.map((s) => s.key).join(','), 'investir,deposito:p:a,reserva', 'reserva = lazer da Bia, que gasta no cartão');
  const dep = sd.steps.find((s) => s.key === 'deposito:p:a')!;
  assertEq(`${dep.expected}/${dep.done}/${dep.ok}`, '60000/40000/false', 'lazer 20% de 3.000 = 600; saiu 400');
  data.house!.investWhen = 'fim';
  data.house!.salaryDone = { '2026-10': ['deposito:p:a'] };
  const sd2 = salaryDay(data, '2026-10', '2026-10-25');
  assertEq(sd2.steps.map((s) => s.key).join(), 'deposito:p:a,investir,reserva');
  assertEq(sd2.steps.find((s) => s.key === 'deposito:p:a')!.ok, true);
});

test('limite do cartão: teto − compras do mês; conferência do saldo', () => {
  const data = base();
  const fat = parseRows(
    [['date', 'title', 'amount'], ['2026-10-03', 'Restaurante Bom', '150.00'], ['2026-10-04', 'Supermercado X', '300.00']],
    { fileName: 'Nubank_2026-11-07.csv', source: 'csv', bank: 'nubank', kind: 'fatura' },
  );
  data.statements.push(fat);
  data.owners![fat.id] = 'p:c';
  data.house!.cardExtra = 100000;
  const c = cardRoom(data, '2026-10', '2026-10-25')!;
  assertEq(c.ceiling, 100000 + 140000, 'mercado no cartão + lazer da Bia (20% de 7.000)');
  assertEq(c.used, 45000);
  assertEq(c.left, 195000);
  data.house!.bills = [{ id: 'c:e', name: 'Escola', amount: 80000, keys: [], match: 'ESCOLA', onCard: true }];
  const c2 = cardRoom(data, '2026-10', '2026-10-25')!;
  assertEq(`${c2.ceiling}/${c2.pending.length}/${c2.left}`, '320000/1/195000', 'a escola entra no teto e fica reservada até cair na fatura');
  const b = balanceCheck(data, '2026-10-25')!;
  assertEq(`${b.balance}/${b.shared}`, '50000/true');
});

test('anotado no cartão baixa o limite até a fatura trazer a mesma compra', () => {
  const data = base();
  const fat = parseRows([['date', 'title', 'amount'], ['2026-10-03', 'Restaurante Bom', '150.00']], { fileName: 'Nubank_2026-11-07.csv', source: 'csv', bank: 'nubank', kind: 'fatura' });
  data.statements.push(fat);
  data.owners![fat.id] = 'p:c';
  data.house!.cardExtra = 100000;
  const before = cardRoom(data, '2026-10', '2026-10-25')!.left;
  data.manual = [{ id: 'm:1', date: '2026-10-20', desc: 'Cinema', amount: 6000, category: 'Lazer', method: 'Cartão da casa', createdAt: '2026-10-20T10:00:00Z' }];
  data.notes = { 'm:1': { person: 'p:b' } };
  const c = cardRoom(data, '2026-10', '2026-10-25')!;
  assertEq(`${c.left}/${c.noted}`, `${before - 6000}/6000`);
  assertEq(c.people.find((p) => p.person === 'p:b')!.used >= 6000, true, 'conta no pessoal de quem gastou');
  // a fatura atualizada traz o cinema: não conta duas vezes
  fat.txs.push({ ...fat.txs[0], id: 'tx-cinema', date: '2026-10-21', desc: 'Cinema', raw: 'Cinema', key: 'cinema', amount: 6000 });
  const c2 = cardRoom(data, '2026-10', '2026-10-25')!;
  assertEq(`${c2.left}/${c2.noted}`, `${before - 6000}/0`);
});

test('saldo família: precisa ficar = contas + cartão + investir/depositar que faltam', () => {
  const data = base();
  data.house!.cardExtra = 100000;
  data.house!.bills = [{ id: 'c:al', name: 'Aluguel', amount: 150000, keys: [], match: 'IMOBILIARIA', day: 28 }];
  const k = keepInBalance(data, '2026-10-25');
  const room = cardRoom(data, '2026-10', '2026-10-25')!;
  const steps = salaryDay(data, '2026-10', '2026-10-25').steps.filter((x) => !x.ok && x.key !== 'contas' && x.key !== 'reserva').reduce((a, x) => a + Math.max(0, x.expected - x.done), 0);
  assertEq(k.need, 150000 + room.used + Math.max(0, room.left) + steps);
  assertEq(k.have, undefined, 'conta compartilhada: o saldo do extrato fica perto de zero, não vale');
  data.house!.balanceNow = { date: '2026-10-24', value: k.need + 5000 };
  assertEq(keepInBalance(data, '2026-10-25').have!.value - k.need, 5000);
  data.house!.balanceNow = { date: '2026-09-30', value: 1 };
  assertEq(keepInBalance(data, '2026-10-25').have, undefined, 'saldo digitado em outro mês não vale');
});

done();
