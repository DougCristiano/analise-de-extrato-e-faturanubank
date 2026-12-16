// Testes do Explorar gastos: período livre, filtros combináveis e agrupamentos em vários documentos.
import { parseCsvBytes } from '../src/core/tabular.ts';
import { emptyData } from '../src/core/analysis.ts';
import { allSpendRows, cleanFilter, explore, parseFilter, presetRange } from '../src/core/explore.ts';
import type { AppData } from '../src/core/types.ts';
import { assert, assertEq, done, test } from './assert.ts';
import { legacyHousehold } from './legacy.ts';

const enc = (s: string) => new TextEncoder().encode(s);

function sample(): AppData {
  const data = emptyData();
  data.house = legacyHousehold();
  data.statements.push(
    parseCsvBytes(
      enc(['date,title,amount', '2026-09-03,Supermercado Bom Preço,300.00', '2026-09-10,Posto Shell,200.00', '2026-09-12,Loja Eletro - Parcela 1/3,150.00', '2026-09-20,Netflix.Com,55.90'].join('\n')),
      'Nubank_2026-10-07.csv',
    ),
  );
  data.statements.push(
    parseCsvBytes(enc(['date,title,amount', '2026-10-03,Supermercado Bom Preço,500.00', '2026-10-12,Loja Eletro - Parcela 2/3,150.00', '2026-10-20,Netflix.Com,55.90'].join('\n')), 'Nubank_2026-11-07.csv'),
  );
  data.statements.push(
    parseCsvBytes(
      enc(['Data,Valor,Identificador,Descrição', '05/10/2026,5000.00,e1,Transferência recebida - EMPRESA EXEMPLO LTDA', '06/10/2026,-80.00,e2,Compra no débito - PADARIA PAO QUENTE', '07/10/2026,-1000.00,e3,Aplicação RDB'].join('\n')),
      'NU_1_01OUT2026_31OUT2026.csv',
    ),
  );
  return data;
}

test('junta todos os documentos e deixa de fora renda e investimento', () => {
  const rows = allSpendRows(sample());
  assertEq(rows.length, 8);
  assert(!rows.some((r) => /EMPRESA|RDB/i.test(r.tx.raw)), 'sem renda nem aplicação');
  assertEq(rows[0].tx.date, '2026-10-20', 'mais recente primeiro');
  assertEq(rows.filter((r) => r.source === 'conta').length, 1);
});

test('período, texto e agrupamentos', () => {
  const data = sample();
  const r = explore(data, { from: '2026-10-01', to: '2026-10-31' });
  assertEq(r.count, 4);
  assertEq(r.total, 50000 + 15000 + 5590 + 8000);
  assertEq(r.months, ['2026-10']);
  assertEq(r.biggest?.value, 50000);
  const market = explore(data, { q: 'supermercado' });
  assertEq(market.total, 80000);
  assertEq(market.perMonth, 40000, 'média nos 2 meses com dados');
  assertEq(market.byMonth.map((b) => b.value), [30000, 50000]);
  assertEq(market.byMerchant.length, 1);
  const food = explore(data, { area: 'alimentacao' });
  assertEq(food.total, 88000, 'mercado + padaria (débito)');
  assertEq(explore(data, { q: 'bom preco' }).count, 2, 'busca sem acento');
});

test('filtros combinados: parcelado, origem, fixo e faixa de valor', () => {
  const data = sample();
  assertEq(explore(data, { inst: 'parcelado' }).count, 2);
  assertEq(explore(data, { inst: 'avista', source: 'cartao' }).count, 5);
  const conta = explore(data, { source: 'conta' });
  assertEq(conta.total, 8000);
  assertEq(conta.months, ['2026-10'], 'média só nos meses com extrato');
  assertEq(explore(data, { min: 15000, max: 30000 }).count, 4);
  const fixed = explore(data, { fixed: 'fixo' });
  assert(fixed.rows.every((r) => r.fixed), 'só fixos');
  assert(fixed.rows.some((r) => /netflix/i.test(r.tx.desc)), 'assinatura conta como fixo');
  const key = explore(data, {}).byMerchant[0].key;
  assertEq(explore(data, { key }).byMerchant.length, 1);
});

test('gasto dividido conta só a sua parte', () => {
  const data = sample();
  const t = allSpendRows(data).find((r) => /Posto/.test(r.tx.desc))!;
  data.notes = { [t.tx.id]: { split: { with: 'Ana', mine: 5000 } } };
  const r = explore(data, { q: 'posto' });
  assertEq(r.total, 5000);
});

test('atalhos de período', () => {
  assertEq(presetRange('este-mes', '2026-02-10'), { from: '2026-02-01', to: '2026-02-28' });
  assertEq(presetRange('mes-passado', '2026-01-10'), { from: '2025-12-01', to: '2025-12-31' });
  assertEq(presetRange('3-meses', '2026-12-09'), { from: '2026-10-01', to: '2026-12-31' });
  assertEq(presetRange('ano-passado', '2026-12-09'), { from: '2025-01-01', to: '2025-12-31' });
  assertEq(presetRange('tudo', '2026-12-09'), {});
});

test('filtro salvo é validado', () => {
  assertEq(parseFilter({ from: '2026-01-01', to: 'ontem', q: 'mercado', min: 100, max: -5, fixed: 'x', source: 'conta', evil: 1 }), { from: '2026-01-01', q: 'mercado', source: 'conta', min: 100 });
  assertEq(cleanFilter({ q: '', area: 'saude', min: undefined }), { area: 'saude' });
});

done();
