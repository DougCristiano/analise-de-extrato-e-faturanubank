// Testes de ponta a ponta com arquivos sintéticos (nenhum dado real).
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import * as XLSX from 'xlsx';
import { analyze } from '../src/core/analysis.ts';
import { importBytes } from '../src/io/importFile.ts';
import { loadFiles, nodePdfjs } from './run.ts';
import { assert, assertEq, done, test } from './assert.ts';

const dir = fileURLToPath(new URL('./fixtures/', import.meta.url));

test('CSV Nubank: duas faturas, saldo anterior vindo do histórico', async () => {
  const data = await loadFiles([join(dir, 'Nubank_2026-11-06.csv'), join(dir, 'Nubank_2026-12-06.csv')]);
  const nov = data.statements.find((s) => s.period === '2026-11')!;
  const a = analyze(nov, { data });
  assertEq(a.spend, 147706);
  assertEq(a.previousSource, 'historico');
  assertEq(a.previousEstimated, true);
  // out: gasto 1.206,29 (estimado como total a pagar); pagamentos de nov: 1.000 (anterior) + 300 (misto: 206,29 + 93,71)
  assertEq(a.payments.previousBalance, 120629);
  assertEq(a.payments.allocations.map((p) => p.role), ['anterior', 'misto']);
  assertEq(a.payments.advances, 9371);
  assertEq(a.due, 147706 - 9371);
  // recorrência: "Clube do Livro" aparece nas duas faturas com valor parecido
  assert(a.subscriptions.some((s) => s.key === 'clube do livro' && /Recorrente/.test(s.reason)), 'recorrência');
  assert(a.installments.some((i) => i.endsNow), 'parcela termina agora');
});

test('XLSX gerado a partir do CSV dá o mesmo resultado', async () => {
  const csv = readFileSync(join(dir, 'Nubank_2026-12-06.csv'), 'utf8');
  const rows = csv.trim().split(/\r?\n/).map((l, i) => {
    if (i === 0) return ['Data', 'Estabelecimento', 'Valor'];
    const m = /^([^,]+),(.*),(-?[\d.]+)$/.exec(l)!;
    const [y, mo, d] = m[1].split('-').map(Number);
    return [new Date(y, mo - 1, d), m[2].replace(/^"|"$/g, '').replace(/""/g, '"'), Number(m[3])];
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Fatura exportada'], [], ...rows]), 'Fatura');
  const bytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
  const st = await importBytes(bytes, 'fatura-2026-12-06.xlsx', await nodePdfjs());
  assertEq(st.source, 'planilha');
  assertEq(st.txs.length, 17);
  assertEq(st.period, '2026-11');
  assertEq(st.txs[0].date, '2026-10-30');
  const data = { version: 1 as const, statements: [st], rulesText: '', overrides: {}, subs: {} };
  const { DEFAULT_RULES } = await import('../src/core/categories.ts');
  data.rulesText = DEFAULT_RULES;
  assertEq(analyze(st, { data }).spend, 147706);
});

test('CSV de extrato do Nubank', async () => {
  const data = await loadFiles([join(dir, 'NU_000000_01NOV2026_30NOV2026.csv')]);
  const st = data.statements[0];
  assertEq(st.kind, 'extrato');
  const a = analyze(st, { data });
  assertEq(a.income, 520000);
  assertEq(a.cardBills, 280000);
  assertEq(a.invest, 50000);
  assertEq(a.spend, 2350 + 15000 + 18977 + 32110 - 4990 + 3990);
  assert(a.subscriptions.some((s) => /netflix/.test(s.key)), 'netflix no débito é assinatura');
});

test('PDFs sintéticos no layout Nubank (se reportlab estiver disponível)', async () => {
  const out = mkdtempSync(join(tmpdir(), 'raiox-'));
  const r = spawnSync('python3', [fileURLToPath(new URL('../scripts/make_sample_pdfs.py', import.meta.url)), out], { encoding: 'utf8' });
  if (r.status !== 0 || !existsSync(join(out, 'sintetica-fatura-nubank.pdf'))) {
    console.log('      (pulado: python3 + reportlab indisponível)');
    return;
  }
  const data = await loadFiles([join(out, 'sintetica-fatura-nubank.pdf'), join(out, 'sintetica-extrato-nubank.pdf')]);
  for (const st of data.statements) {
    const a = analyze(st, { data });
    assert(a.checks.length >= 3, `${st.fileName}: poucas conferências`);
    assert(a.checksOk, `${st.fileName}: conferência falhou ${JSON.stringify(a.checks.filter((c) => !c.ok))}`);
  }
  const fat = data.statements.find((s) => s.kind === 'fatura')!;
  const a = analyze(fat, { data });
  assertEq(a.due, 258374);
  assertEq(a.dueMatches, true);
  assertEq(a.payments.allocations.map((p) => p.role), ['anterior', 'misto']);
  let err = '';
  try {
    await loadFiles([join(out, 'sintetica-escaneada.pdf')]);
  } catch (e) {
    err = (e as Error).message;
  }
  assert(/escaneado/.test(err), 'PDF sem texto deve pedir CSV/Excel');
});


test('categoria escolhida por você (não de assinatura) desliga a assinatura por repetição', async () => {
  const data = await loadFiles([join(dir, 'Nubank_2026-11-06.csv'), join(dir, 'Nubank_2026-12-06.csv')]);
  const nov = data.statements.find((s) => s.period === '2026-11')!;
  assert(analyze(nov, { data }).subscriptions.some((x) => x.key === 'clube do livro'), 'por repetição');
  data.overrides['clube do livro'] = 'Lazer';
  assert(!analyze(nov, { data }).subscriptions.some((x) => x.key === 'clube do livro'), 'Lazer escolhido por você');
  data.overrides['clube do livro'] = 'Streaming e apps';
  assert(analyze(nov, { data }).subscriptions.some((x) => x.key === 'clube do livro'), 'categoria de assinatura');
});

done();
