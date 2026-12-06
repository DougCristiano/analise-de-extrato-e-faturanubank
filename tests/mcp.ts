// Testes da ponte com o conector MCP (resumo para o Claude Desktop e gastos anotados por ele).
import { readFileSync } from 'node:fs';
import { parseCsvBytes } from '../src/core/tabular.ts';
import { emptyData } from '../src/core/analysis.ts';
import { buildSnapshot, inboxToManual } from '../src/core/mcpBridge.ts';
import { assert, assertEq, done, test } from './assert.ts';

function sample() {
  const data = emptyData();
  const dir = new URL('./fixtures/', import.meta.url);
  for (const f of ['Nubank_2026-11-06.csv', 'Nubank_2026-12-06.csv', 'NU_000000_01NOV2026_30NOV2026.csv']) data.statements.push(parseCsvBytes(readFileSync(new URL(f, dir)), f));
  return data;
}

test('resumo: só resumos não traz lojas nem pessoas; meses do mais recente', () => {
  const s = buildSnapshot(sample(), 'resumo', new Date('2026-12-06T12:00:00Z'));
  assertEq(s.months.map((m) => m.period), ['2026-11', '2026-10']);
  const all = JSON.stringify(s);
  for (const x of ['Coco Bambu', 'Petz', 'MARIANA', 'Drogasil']) assert(!all.includes(x), `vazou ${x}`);
  assert(s.categories.includes('Mercado'), 'categorias');
});

test('resumo anônimo: mesmo pseudônimo em todos os meses', () => {
  const s = buildSnapshot(sample(), 'anonimo', new Date());
  const nov = s.months[0].context;
  const out = s.months[1].context;
  assert(!JSON.stringify(s).includes('Supermercado Dia'), 'loja mascarada');
  const a: string[] = nov.match(/\[Loja \d+\]/g) ?? [];
  const b: string[] = out.match(/\[Loja \d+\]/g) ?? [];
  assert(a.some((x) => b.includes(x)), 'pseudônimos compartilhados');
});

test('caixa de entrada: valida, categoriza e não repete', () => {
  const data = sample();
  const a = inboxToManual('{"id":"m:mcpabc1","createdAt":1796516520461,"desc":"Padaria do Zé","amount":1230}', data, '2026-12-06')!;
  assertEq([a.date, a.amount, a.desc], ['2026-12-06', 1230, 'Padaria do Zé']);
  const b = inboxToManual('{"id":"m:mcpabc2","desc":"Feira","amount":4250,"date":"2026-11-08","method":"dinheiro","category":"mercado"}', data, '2026-12-06')!;
  assertEq([b.category, b.method], ['Mercado', 'Dinheiro']);
  const c = inboxToManual('{"id":"m:mcpabc3","desc":"Freela","amount":-120000}', data, '2026-12-06')!;
  assertEq(c.category, 'Entradas');
  data.manual = [a];
  assertEq(inboxToManual('{"id":"m:mcpabc1","desc":"Padaria","amount":1230}', data, '2026-12-06'), null);
  for (const bad of ['nada', '{"id":"x","desc":"a","amount":1}', '{"id":"m:mcpz","desc":"","amount":1}', '{"id":"m:mcpz","desc":"a","amount":1.5}', '{"id":"m:mcpz","desc":"a","amount":0}'])
    assertEq(inboxToManual(bad, data, '2026-12-06'), null, bad);
});

done();
