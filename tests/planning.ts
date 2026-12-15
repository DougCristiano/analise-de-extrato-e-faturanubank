// Testes de lançamentos manuais, conciliação, divisões, etiquetas e metas.
import { parseCsvBytes } from '../src/core/tabular.ts';
import { emptyData } from '../src/core/analysis.ts';
import { monthPeriods, monthView } from '../src/core/month.ts';
import { parseRules } from '../src/core/categories.ts';
import { effectiveNotes, parseQuick, parseTags, receivables, reconcile } from '../src/core/planning.ts';
import { goalStatus } from '../src/core/goals.ts';
import { sanitize } from '../src/ui/storage.ts';
import type { ManualTx } from '../src/core/types.ts';
import { assert, assertEq, done, test } from './assert.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const fatura = (due: string, rows: string[]) => parseCsvBytes(enc(['date,title,amount', ...rows].join('\n')), `Nubank_${due}.csv`);
const man = (id: string, date: string, desc: string, amount: number, category = 'Mercado', method?: string): ManualTx => ({
  id,
  date,
  desc,
  amount,
  category,
  createdAt: '2026-11-01T00:00:00Z',
  ...(method ? { method } : {}),
});

function sample() {
  const data = emptyData();
  data.statements = [fatura('2026-12-06', ['2026-11-10,Supermercado Bom Preço,450.00', '2026-11-15,Ifood *Restaurante,80.00'])];
  return data;
}

test('entrada rápida entende valor, data, forma de pagamento e entrada', () => {
  const ctx = { rules: parseRules(emptyData().rulesText).rules, overrides: {} };
  const a = parseQuick('35,90 padaria ontem', '2026-11-20', ctx)!;
  assertEq([a.amount, a.desc, a.date], [3590, 'Padaria', '2026-11-19']);
  const b = parseQuick('uber 23.40 pix 05/11', '2026-11-20')!;
  assertEq([b.amount, b.desc, b.date, b.method], [2340, 'Uber', '2026-11-05', 'Pix']);
  const c = parseQuick('+1.200 freela', '2026-11-20')!;
  assertEq([c.amount, c.desc, c.category], [-120000, 'Freela', 'Entradas']);
  const d = parseQuick('feira 42 em dinheiro', '2026-11-20')!;
  assertEq([d.amount, d.desc, d.method], [4200, 'Feira', 'Dinheiro']);
  const e = parseQuick('presente 28/12', '2027-01-03');
  assertEq(e, null);
  const f = parseQuick('presente 50 28/12', '2027-01-03')!;
  assertEq(f.date, '2026-12-28');
  const g = parseQuick('recebi 300 aluguel', '2026-11-20')!;
  assertEq([g.amount, g.desc], [-30000, 'Aluguel']);
});

test('lançamento manual entra no mês e some quando a fatura traz o mesmo gasto', () => {
  const data = sample();
  data.manual = [man('m:1', '2026-11-15', 'Almoço', 8000, 'Restaurantes'), man('m:2', '2026-11-16', 'Feira', 4200, 'Mercado', 'Dinheiro'), man('m:3', '2026-12-02', 'Cinema', 6000, 'Lazer')];
  const matches = reconcile(data);
  assertEq([...matches.entries()], [['m:1', data.statements[0].txs[1].id]]);
  const m = monthView(data, '2026-11');
  // 450 + 80 (fatura) + 42 (feira em dinheiro); o almoço é o mesmo do iFood
  assertEq(m.spend, 45000 + 8000 + 4200);
  assertEq(m.docs.map((d) => d.st.source), ['csv', 'manual']);
  // a categoria digitada passa para a transação importada
  const ifood = m.docs[0].txs.find((t) => t.desc.startsWith('Ifood'))!;
  assertEq(ifood.category, 'Restaurantes');
  assertEq(monthPeriods(data), ['2026-12', '2026-11']);
  // "não é o mesmo": volta a contar separado
  data.manual[0].noMatch = true;
  assertEq(monthView(data, '2026-11').spend, 45000 + 8000 + 8000 + 4200);
});

test('conciliação respeita a janela de datas e casa cada transação uma vez', () => {
  const data = sample();
  data.manual = [man('m:a', '2026-11-01', 'Mercado', 45000), man('m:b', '2026-11-09', 'Mercado', 45000), man('m:c', '2026-11-10', 'Mercado', 45000)];
  const matches = reconcile(data);
  assertEq([...matches.keys()], ['m:b']);
});

test('divisão: só a sua parte conta no mês, e o resto vai para "a receber"', () => {
  const data = sample();
  const tx = data.statements[0].txs[0];
  data.notes = { [tx.id]: { split: { mine: 15000, with: 'Ana' }, tags: ['casa'] } };
  data.budgets = { 'Mercado': 20000 };
  const m = monthView(data, '2026-11');
  assertEq(m.shared, 30000);
  assertEq(m.spend, 15000 + 8000);
  const merc = m.byCategory.find((b) => b.label === 'Mercado');
  assertEq(merc?.value, 15000);
  assertEq(m.byTag, [{ label: 'casa', value: 15000, count: 1 }]);
  const r = receivables(data);
  assertEq(r.totalOpen, 30000);
  assertEq(r.byPerson, [{ name: 'Ana', owed: 30000, count: 1 }]);
  data.notes[tx.id].split!.settled = true;
  assertEq(receivables(data).totalOpen, 0);
  // o documento continua batendo com a fatura (divisão não mexe no Resumo)
  assertEq(m.docs[0].spend, 53000);
});

test('anotações do lançamento manual vão para a transação conciliada', () => {
  const data = sample();
  data.manual = [man('m:1', '2026-11-14', 'iFood com a Bia', 8000, 'Restaurantes')];
  data.notes = { 'm:1': { tags: ['trabalho'], split: { mine: 4000, with: 'Bia' } } };
  const tid = data.statements[0].txs[1].id;
  const n = effectiveNotes(data).byId.get(tid)!;
  assertEq(n.tags, ['trabalho']);
  assertEq(n.split?.with, 'Bia');
  assertEq(receivables(data).open.map((r) => r.id), [tid]);
});

test('etiquetas: separa por vírgula, sem repetir', () => {
  assertEq(parseTags('viagem, Casa ,viagem;#trabalho'), ['viagem', 'Casa', 'trabalho']);
});

test('metas: quanto falta e quanto guardar por mês', () => {
  const g = { id: 'g:1', name: 'Viagem', target: 600000, deadline: '2027-04', createdAt: '', deposits: [{ date: '2026-10-05', amount: 100000 }, { date: '2026-11-05', amount: 50000 }] };
  const s = goalStatus(g, '2026-11');
  assertEq([s.saved, s.left, s.monthsLeft, s.perMonth, s.thisMonth], [150000, 450000, 6, 75000, 50000]);
  const late = goalStatus({ ...g, deadline: '2026-10' }, '2026-11');
  assert(late.late, 'prazo vencido');
  assert(goalStatus({ ...g, target: 100000 }, '2026-11').done, 'concluída');
});

test('backup: campos novos são validados', () => {
  const d = sanitize({
    statements: [],
    manual: [{ id: 'm:1', date: '2026-11-01', desc: 'Feira', amount: 4200, category: 'Mercado', createdAt: '' }, { id: 'm:2', date: 'ontem', amount: 10 }],
    notes: { x: { tags: ['a', 3], split: { mine: -1, with: 'Ana' } }, y: { note: '  ' } },
    goals: [{ id: 'g', name: 'Reserva', target: 100, deposits: [{ date: '2026-11-01', amount: 50 }, { date: 'x', amount: 1 }] }, { id: 'h', target: 0 }],
  });
  assertEq(d.manual!.map((m) => m.id), ['m:1']);
  assertEq(d.notes, { x: { tags: ['a'] } });
  assertEq(d.goals!.map((g) => g.deposits.length), [1]);
});

test('gasto rápido: reembolso não é renda e o "+" solto não vai para a descrição', () => {
  const r = parseQuick('+ 100 reembolso do João pix', '2026-12-15')!;
  assertEq([r.amount, r.desc, r.category, r.method], [-10000, 'Reembolso do João', 'Estornos e reembolsos', 'Pix']);
  assertEq(parseQuick('+100 reembolso', '2026-12-15')!.desc, 'Reembolso');
  assertEq(parseQuick('recebi 50 do pedro', '2026-12-15')!.category, 'Entradas');
});

done();
