// Testes da privacidade do contexto enviado ao Claude (sem rede).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseCsvBytes } from '../src/core/tabular.ts';
import { analyze, emptyData } from '../src/core/analysis.ts';
import { buildContext, Pseudonyms, stripNumbers, unclassifiedItems } from '../src/core/aiContext.ts';
import { assert, assertEq, done, test } from './assert.ts';

const dir = fileURLToPath(new URL('./fixtures/', import.meta.url));
function data() {
  const d = emptyData();
  for (const f of ['Nubank_2026-11-06.csv', 'Nubank_2026-12-06.csv', 'NU_000000_01NOV2026_30NOV2026.csv']) d.statements.push(parseCsvBytes(readFileSync(dir + f), f));
  return d;
}
const lower = (s: string) => s.toLowerCase();

test('só resumos: nenhum lançamento, loja ou pessoa', () => {
  const r = buildContext(data(), '2026-11', 'resumo');
  const t = lower(r.text);
  for (const name of ['coco bambu', 'petz', 'drogasil', 'mariana', 'supermercado extra', 'samsung', 'empresa exemplo', '##### lançamentos']) {
    assert(!t.includes(name), `vazou “${name}”`);
  }
  assert(!r.text.includes('## Lançamentos'), 'não pode ter lista de lançamentos');
  assert(t.includes('netflix'), 'serviço conhecido pode aparecer');
});

test('detalhado anônimo: lojas e pessoas viram pseudônimos reversíveis', () => {
  const r = buildContext(data(), '2026-11', 'anonimo');
  const t = lower(r.text);
  for (const name of ['coco bambu', 'petz', 'mariana', 'supermercado extra', 'empresa exemplo', '123.456']) assert(!t.includes(name), `vazou “${name}”`);
  assert(r.text.includes('## Lançamentos'), 'tem lançamentos');
  const tok = r.text.match(/\[Loja \d+\]/)![0];
  assert(!!r.pseudonyms.real(tok), 'pseudônimo tem nome real local');
  assertEq(r.pseudonyms.reveal(`Gasto em ${tok}.`), `Gasto em ${r.pseudonyms.real(tok)}.`);
  assertEq(r.pseudonyms.reveal('[Loja 999] não existe'), '[Loja 999] não existe');
});

test('completo: lojas com nome real, pessoas e documentos mascarados', () => {
  const r = buildContext(data(), '2026-11', 'completo');
  const t = lower(r.text);
  assert(t.includes('coco bambu'), 'loja real no completo');
  assert(!t.includes('mariana'), 'pessoa vazou');
  assert(!/\d{3}\.\d{3}/.test(r.text.split('## Lançamentos')[1]), 'número de documento vazou');
});

test('remove números de documento e conta', () => {
  assertEq(stripNumbers('MARIANA COSTA - •••.123.456-•• - NU PAGAMENTOS'), 'MARIANA COSTA - NU PAGAMENTOS');
  assertEq(stripNumbers('EMPRESA LTDA - 12.345.678/0001-90'), 'EMPRESA LTDA');
  assertEq(stripNumbers('Agência: 1 Conta: 1234-5'), '');
});

test('itens a classificar: um por loja, sem pessoas', () => {
  const d = data();
  const a = analyze(d.statements[1], { data: d });
  const items = unclassifiedItems(a.txs);
  assert(items.length >= 1, 'tem itens');
  assert(items.every((i) => !/mariana/i.test(i.sent)), 'sem pessoas');
  assertEq(new Set(items.map((i) => i.key)).size, items.length);
});

test('pseudônimos são estáveis', () => {
  const p = new Pseudonyms();
  assertEq(p.token('Loja', 'a', 'A'), '[Loja 1]');
  assertEq(p.token('Loja', 'b', 'B'), '[Loja 2]');
  assertEq(p.token('Loja', 'a', 'A'), '[Loja 1]');
  assertEq(p.split('x [Loja 2] y').map((s) => s.real ?? s.text), ['x ', 'B', ' y']);
});

await done();
