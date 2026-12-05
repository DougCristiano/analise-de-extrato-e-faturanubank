// Uso: node --experimental-strip-types tests/run.ts <arquivo> [outros arquivos...]
// Importa os arquivos (pdf/csv/xls/xlsx), analisa cada um e imprime o relatório.
// Sai com código 1 se alguma conferência de total não bater.
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PdfJsLike } from '../src/io/pdfText.ts';
import { importBytes } from '../src/io/importFile.ts';
import { analyze, emptyData } from '../src/core/analysis.ts';
import { UNCLASSIFIED } from '../src/core/categories.ts';
import { brl, dateBR, monthLabel, pct } from '../src/core/format.ts';
import type { AppData, Statement } from '../src/core/types.ts';

export async function nodePdfjs(): Promise<PdfJsLike> {
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  (globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = worker;
  return lib as unknown as PdfJsLike;
}

export async function loadFiles(paths: string[]): Promise<AppData> {
  const pdfjs = await nodePdfjs();
  const data = emptyData();
  for (const p of paths) {
    const bytes = new Uint8Array(readFileSync(p));
    const st = await importBytes(bytes, basename(p), pdfjs);
    data.statements = data.statements.filter((s) => s.id !== st.id).concat(st);
  }
  return data;
}

function line(label: string, value: string) {
  console.log(`  ${label.padEnd(44, ' ')} ${value}`);
}

export function report(st: Statement, data: AppData): boolean {
  const a = analyze(st, { data });
  const title = st.kind === 'fatura' ? `Fatura ${monthLabel(st.period)}` : `Extrato ${st.startDate ? dateBR(st.startDate) : ''} a ${st.endDate ? dateBR(st.endDate) : ''}`;
  console.log(`\n=== ${title} — ${st.fileName} (${st.bank}, ${st.source}) ===`);
  console.log(`  ${st.txs.length} lançamentos${st.dueDate ? `, vencimento ${dateBR(st.dueDate)}` : ''}`);
  for (const w of st.warnings) console.log(`  aviso: ${w}`);

  console.log('\n-- Totais');
  line(st.kind === 'fatura' ? 'Gasto do período' : 'Gastos (saídas)', brl(a.spend));
  if (st.kind === 'extrato') {
    line('Entradas', brl(a.income));
    line('Pagamentos de fatura (fora do gasto)', brl(a.cardBills));
    line('Investimentos/aplicações (fora do gasto)', brl(a.invest));
  }
  line('Parcelas nesta fatura', `${brl(a.instTotal)} (${pct(a.instTotal, a.spend)})`);
  line('Assinaturas/mês', `${brl(a.subsMonthly)} (${brl(a.subsMonthly * 12)}/ano)`);
  line('Parcelas futuras', brl(a.futureInst));

  console.log('\n-- Categorias');
  for (const b of a.byCategory) line(`${b.label} (${b.count})`, `${brl(b.value).padStart(14)}  ${pct(b.value, a.spend)}`);
  if (a.byHolder.length > 1) {
    console.log('\n-- Por pessoa');
    for (const b of a.byHolder) line(b.label, brl(b.value));
  }

  if (a.installments.length) {
    console.log('\n-- Parcelas');
    for (const i of a.installments) {
      line(
        `${i.tx.desc} ${i.n}/${i.total}`,
        `${brl(i.value)} · falta ${brl(i.remaining)} · termina ${monthLabel(i.endPeriod)}${i.endsNow ? ' (termina agora)' : ''}`,
      );
    }
  }
  if (a.subscriptions.length) {
    console.log('\n-- Assinaturas');
    for (const s of a.subscriptions) line(s.desc, `${brl(s.value)} · ${s.reason}`);
  }
  const unc = a.spendTxs.filter((t) => t.category === UNCLASSIFIED);
  if (unc.length) {
    console.log('\n-- A classificar');
    for (const t of unc) line(`${dateBR(t.date)} ${t.desc}`, brl(t.amount));
  }

  if (st.kind === 'fatura') {
    console.log('\n-- Conciliação');
    const p = a.payments;
    line('Saldo da fatura anterior', p.previousBalance === undefined ? 'desconhecido' : `${brl(p.previousBalance)} (${a.previousSource})`);
    for (const al of p.allocations) {
      line(`Pagamento ${dateBR(al.date)}`, `${brl(al.amount)} → ${al.role}${al.role === 'misto' ? ` (${brl(al.toPrevious)} anterior + ${brl(al.toCurrent)} adiantamento)` : ''}`);
    }
    line('Gasto do período', brl(a.spend));
    line('(−) Adiantamentos', brl(p.advances));
    if (p.previousUnpaid !== undefined) line('(+) Saldo anterior não pago', brl(p.previousUnpaid));
    line('= Total a pagar (calculado)', a.due === undefined ? 'indefinido' : brl(a.due));
    if (a.printedDue !== undefined) line('Total a pagar (impresso)', `${brl(a.printedDue)} ${a.dueMatches ? '✓ bate' : '✗ NÃO BATE'}`);
  }

  console.log('\n-- Conferências');
  if (!a.checks.length) console.log('  (o arquivo não traz totais impressos para conferir)');
  for (const c of a.checks) {
    line(c.label, `${c.ok ? '✓' : '✗'} impresso ${brl(c.expected)} · calculado ${brl(c.actual)}`);
  }
  if (a.alerts.length) {
    console.log('\n-- Alertas');
    for (const al of a.alerts) console.log(`  ! ${al}`);
  }
  if (a.highlights.length) {
    console.log('\n-- Destaques');
    for (const h of a.highlights) console.log(`  • ${h}`);
  }
  return a.checksOk;
}

async function main() {
  const files = process.argv.slice(2);
  if (!files.length) {
    console.error('Uso: node --experimental-strip-types tests/run.ts <arquivo.pdf|csv|xlsx> [mais arquivos]');
    process.exit(2);
  }
  let data: AppData;
  try {
    data = await loadFiles(files);
  } catch (e) {
    console.error('Erro ao importar:', (e as Error).message);
    process.exit(1);
  }
  let ok = true;
  for (const st of data.statements) ok = report(st, data) && ok;
  console.log(ok ? '\nTodas as conferências bateram.' : '\nFALHA: alguma conferência não bateu.');
  process.exit(ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
