// Testes da visão do ano: meses lado a lado, meses sem dados e áreas que começam no meio do ano.
import { parseCsvBytes } from '../src/core/tabular.ts';
import { emptyData } from '../src/core/analysis.ts';
import { yearsWithData, yearView } from '../src/core/year.ts';
import { baseline } from '../src/core/month.ts';
import type { AppData } from '../src/core/types.ts';
import { assert, assertEq, done, test } from './assert.ts';
import { legacyHousehold } from './legacy.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const pad = (n: number) => String(n).padStart(2, '0');

/** Fatura de cada mês (vence no dia 7 do mês seguinte) com mercado; crianças só a partir de abril; março sem nada. */
function sample(): AppData {
  const data = emptyData();
  data.house = legacyHousehold();
  const market = [400, 420, 0, 410, 380, 900];
  for (let m = 1; m <= 6; m++) {
    if (m === 3) continue;
    const rows = [`2026-${pad(m)}-05,Supermercado Bom Preço,${market[m - 1]}.00`, `2026-${pad(m)}-08,Netflix.Com,55.90`];
    if (m >= 4) rows.push(`2026-${pad(m)}-10,Ri Happy Brinquedos,200.00`);
    data.statements.push(parseCsvBytes(enc(['date,title,amount', ...rows].join('\n')), `Nubank_2026-${pad(m + 1)}-07.csv`));
    data.statements.push(
      parseCsvBytes(enc(['Data,Valor,Identificador,Descrição', `05/${pad(m)}/2026,5000.00,e${m},Transferência recebida - EMPRESA EXEMPLO LTDA`].join('\n')), `NU_1_01${['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN'][m - 1]}2026_28${['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN'][m - 1]}2026.csv`),
    );
  }
  // um mês do ano anterior, sem crianças
  data.statements.push(parseCsvBytes(enc(['date,title,amount', '2025-12-05,Supermercado Bom Preço,300.00'].join('\n')), 'Nubank_2026-01-07.csv'));
  return data;
}

test('anos com dados e meses sem documentos', () => {
  const data = sample();
  assertEq(yearsWithData(data), ['2026', '2025']);
  const y = yearView(data, '2026');
  assertEq(y.periods.length, 12);
  assertEq(y.totals.months, 5);
  assertEq(y.spend[2], undefined, 'março sem dados');
  assertEq(y.spend[6], undefined, 'julho sem dados');
  assertEq(y.coverage[0], { period: '2026-01', faturas: 1, extratos: 1, manual: 0 });
  assertEq(y.income[0], 500000);
});

test('área que começa no meio do ano: média só desde o primeiro mês', () => {
  const y = yearView(sample(), '2026');
  const kids = y.areas.find((a) => a.id === 'criancas')!;
  assertEq(kids.since, '2026-04');
  assertEq(kids.cells.slice(0, 3).map((c) => c.mark), ['antes', 'antes', undefined]);
  assertEq(kids.cells[2].value, undefined, 'março: sem dados');
  assertEq(kids.months, 3);
  assertEq(kids.avg, 20000);
  assertEq(kids.total, 60000);
  assertEq(Math.round(kids.ofIncome! * 1000), 40, '600 de 15.000 de renda nos meses dela');
  assertEq(kids.prevAvg, undefined, 'não existia no ano anterior');
  assert(y.insights.some((s) => s.startsWith('Crianças começou em')), y.insights.join(' | '));
  assert(y.insights.some((s) => s.includes('Crianças não tinha gasto em 2025')), 'novo em relação a 2025');
});

test('mês bem acima da média é marcado e vira padrão', () => {
  const y = yearView(sample(), '2026', undefined, (p) => p);
  const food = y.areas.find((a) => a.id === 'alimentacao')!;
  assertEq(food.months, 5);
  assertEq(food.avg, Math.round((40000 + 42000 + 41000 + 38000 + 90000) / 5));
  assertEq(food.cells[5].mark, 'alto');
  assertEq(food.peak?.period, '2026-06');
  assertEq(food.prevAvg, 30000);
  assert(y.insights.some((s) => s.startsWith('Alimentação: 2026-06 foi o mês mais alto')), y.insights.join(' | '));
  const subs = y.categories.find((c) => c.id === 'Streaming e apps')!;
  assertEq(subs.avg, 5590);
  assertEq(subs.area, 'assinaturas');
});

test('meses incompletos aparecem nos padrões', () => {
  const data = sample();
  data.statements = data.statements.filter((s) => !(s.kind === 'extrato' && s.period === '2026-05'));
  const y = yearView(data, '2026', undefined, (p) => p);
  assert(y.insights[0].includes('2026-05 (sem extrato)'), y.insights[0]);
});

test('sem extrato nos meses anteriores não diz que a área "começou"', () => {
  const data = sample();
  data.statements = data.statements.filter((s) => !(s.kind === 'extrato' && s.period < '2026-04'));
  const y = yearView(data, '2026');
  assert(!y.insights.some((s) => s.startsWith('Crianças começou')), y.insights.join(' | '));
  const kids = y.areas.find((a) => a.id === 'criancas')!;
  assertEq(Math.round(kids.ofIncome! * 1000), 40, 'só meses com renda');
});

test('padrões usam só meses completos; média da renda só nos meses com renda', () => {
  const data = sample();
  data.statements = data.statements.filter((s) => !(s.kind === 'extrato' && s.period === '2026-06'));
  const y = yearView(data, '2026', undefined, (p) => p);
  assert(!y.insights.some((s) => s.startsWith('Alimentação: 2026-06')), 'junho sem extrato não vira pico: ' + y.insights.join(' | '));
  assertEq(y.totals.incomeMonths, 4);
  assertEq(y.totals.months, 5);
});


test('mês só com extrato (sem fatura) fica fora da média e das setas; % da renda = média ÷ renda média', () => {
  const data = sample();
  data.statements.push(parseCsvBytes(enc(['Data,Valor,Identificador,Descrição', '05/07/2026,5000.00,e7,Transferência recebida - EMPRESA EXEMPLO LTDA'].join('\n')), 'NU_1_01JUL2026_31JUL2026.csv'));
  const y = yearView(data, '2026');
  assertEq(y.partial[6], true, 'julho sem fatura');
  const stream = y.categories.find((c) => /Streaming/.test(c.id));
  assert(stream !== undefined, 'tem streaming');
  assertEq(stream!.avg, 5590, 'netflix não cai pela falta da fatura de julho');
  assertEq(stream!.cells[6].mark, 'parcial');
  assertEq(Math.round(stream!.ofIncome! * 10000), Math.round((5590 / 500000) * 10000));
});


test('média de 3 meses (resumo/orçamentos): categoria conta desde o primeiro mês dela', () => {
  const b = baseline(sample(), '2026-07');
  assertEq(b.periods, ['2026-06', '2026-05', '2026-04']);
  assertEq(b.byCategory.get('Crianças'), 20000, 'abril a junho: 200 todo mês');
  const b2 = baseline(sample(), '2026-06');
  assertEq(b2.periods, ['2026-05', '2026-04', '2026-02']);
  assertEq(b2.byCategory.get('Crianças'), 20000, 'fevereiro sem Crianças não puxa a média para baixo');
});

await done();
