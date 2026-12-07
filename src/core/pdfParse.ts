import type { SectionCheck, Statement, StatementSummary, Tx } from './types.ts';
import { buildTx, dateRange, inferPeriod, statementId, type RawTx } from './build.ts';
import type { Row } from './lines.ts';
import { isoDate, monthFromAbbr, normalizeSymbols, parseMoney, periodOf, stripAccents, sum, titleCase } from './text.ts';

export class ParseError extends Error {}

const MONEY = String.raw`(\d{1,3}(?:\.\d{3})*,\d{2})`;
const SIGNED_RS = String.raw`(-)?\s*R\$\s*(-)?\s*` + MONEY;

function money(sign1: string | undefined, sign2: string | undefined, v: string): number {
  const c = parseMoney(v) ?? 0;
  return sign1 || sign2 ? -c : c;
}

/** Texto “achatado” para buscas: sem acento, símbolos normalizados. */
function flat(s: string): string {
  return stripAccents(normalizeSymbols(s));
}

function findDate(text: string, re: RegExp): { y: number; m: number; d: number } | undefined {
  const m = re.exec(text);
  if (!m) return undefined;
  const mo = monthFromAbbr(m[2]);
  if (!mo) return undefined;
  return { d: +m[1], m: mo, y: +m[3] };
}

function findAmount(text: string, label: string): number | undefined {
  const re = new RegExp(label + String.raw`\s*:?\s*` + SIGNED_RS, 'i');
  const m = re.exec(text);
  return m ? money(m[1], m[2], m[3]) : undefined;
}

function iso(d: { y: number; m: number; d: number }): string {
  return isoDate(d.y, d.m, d.d);
}

function minusDays(isoStr: string, days: number): string {
  const dt = new Date(isoStr + 'T12:00:00Z');
  dt.setUTCDate(dt.getUTCDate() - days);
  return dt.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Nubank — fatura do cartão
// ---------------------------------------------------------------------------

const SUMMARY_LABELS =
  /^(total|fatura anterior|pagamento minimo|pagamentos? recebidos?|limite|saldo|juros|encargos|valor|outros lancamentos|resumo|proxima fatura|proximas faturas|parcelamento|credito|iof|cet|multa|em aberto)/i;

const RE_NU_TX = new RegExp(
  String.raw`^(\d{1,2}) ([A-Za-z]{3}) (?:(?:[•·*●]\s?){2,4}\s?(\d{4}) )?(.+?) ` + SIGNED_RS + '$',
);
const RE_SECTION = new RegExp(String.raw`^([^\d]+?) ` + SIGNED_RS + '$');

export function isNubankFatura(lines: string[]): boolean {
  const t = flat(lines.join('\n')).toLowerCase();
  return /transacoes/.test(t) && (/nubank|nu pagamentos/.test(t) || /emissao e envio/.test(t) || /total de compras de todos os cartoes/.test(t));
}

export function parseNubankFatura(lines: string[], fileName: string): Statement {
  const norm = lines.map((l) => normalizeSymbols(l).replace(/\s+/g, ' ').trim());
  const markerIdx = norm.findIndex((l) => /^TRANSA[CÇ][OÕ]ES\b/i.test(stripAccents(l).toUpperCase()) || /^TRANSACOES\b/i.test(stripAccents(l)));
  if (markerIdx < 0) throw new ParseError('Não encontrei a seção “TRANSAÇÕES” na fatura do Nubank.');
  const head = flat(norm.slice(0, markerIdx).join('\n'));
  const all = flat(norm.join('\n'));

  // Datas
  const issue = findDate(all, /emissao e envio\s+(\d{1,2}) ([A-Za-z]{3}) (\d{4})/i);
  const due =
    findDate(all, /vencimento:?\s+(\d{1,2}) ([A-Za-z]{3}) (\d{4})/i) ??
    findDate(all, /\bfatura\s+(\d{1,2}) ([A-Za-z]{3}) (\d{4})/i);
  const closing = findDate(all, /fechamento:?\s+(\d{1,2}) ([A-Za-z]{3}) (\d{4})/i);
  const ref = closing ?? issue ?? (due ? (() => {
    const d = minusDays(iso(due), 7);
    return { y: +d.slice(0, 4), m: +d.slice(5, 7), d: +d.slice(8, 10) };
  })() : undefined);
  const refYear = ref?.y ?? new Date().getFullYear();
  const refMonth = ref?.m ?? 12;
  const yearFor = (m: number) => (m > refMonth ? refYear - 1 : refYear);

  // Resumo. Procura primeiro no quadro "RESUMO DA FATURA ATUAL": antes dele vêm as simulações
  // de parcelamento, que também têm "Total a pagar" (com juros).
  const summary: StatementSummary = {};
  const ri = head.search(/resumo da fatura/i);
  const resumo = ri >= 0 ? head.slice(ri) : head;
  const pick = (label: string) => findAmount(resumo, label) ?? (ri >= 0 ? findAmount(head, label) : undefined);
  summary.previousBalance = pick('fatura anterior');
  const pr = pick(String.raw`pagamentos? recebidos?`);
  if (pr !== undefined) summary.paymentReceived = Math.abs(pr);
  summary.purchasesTotal = pick(String.raw`total de compras de todos os cartoes(?:,[^\n]*?)?`);
  summary.otherCharges = pick(String.raw`outros lancamentos`);
  summary.totalDue = pick('total a pagar') ?? findAmount(head, 'valor de');
  for (const k of Object.keys(summary) as (keyof StatementSummary)[]) if (summary[k] === undefined) delete summary[k];

  // Transações
  const raws: RawTx[] = [];
  const checks: SectionCheck[] = [];
  const warnings: string[] = [];
  let section: { label: string; printed: number; payments: boolean; holder?: string; start: number } | null = null;
  const closeSection = () => {
    if (!section) return;
    const actual = sum(raws.slice(section.start).map((r) => r.amount));
    checks.push({ label: `Seção “${section.label}”`, expected: section.printed, actual });
    section = null;
  };

  for (let i = markerIdx + 1; i < norm.length; i++) {
    const line = norm[i];
    const m = RE_NU_TX.exec(line);
    if (m) {
      const mo = monthFromAbbr(m[2]);
      if (mo) {
        const amount = money(m[5], m[6], m[7]);
        raws.push({
          date: isoDate(yearFor(mo), mo, +m[1]),
          raw: m[4].trim(),
          amount,
          card: m[3],
          holder: section?.holder,
          paymentSection: section?.payments,
        });
        continue;
      }
    }
    const s = RE_SECTION.exec(line);
    if (s) {
      const label = s[1].trim();
      const lf = flat(label).toLowerCase();
      if (SUMMARY_LABELS.test(lf) || label.length < 3) continue;
      closeSection();
      const payments = /^pagamentos?\b/.test(lf);
      let holder: string | undefined;
      if (!payments) {
        holder = titleCase(label.replace(/^(compras|transa[cç][oõ]es|lan[cç]amentos|gastos)\s+(de|do|da)\s+/i, '').trim());
      }
      section = { label, printed: money(s[2], s[3], s[4]), payments, holder, start: raws.length };
    }
  }
  closeSection();

  if (!raws.length) throw new ParseError('Encontrei a fatura do Nubank, mas nenhuma transação foi reconhecida.');

  const id0 = 'tmp';
  const txs: Tx[] = raws.map((r, i) => buildTx(`${id0}#${i}`, r, 'fatura'));

  const nonPay = sum(txs.filter((t) => t.type !== 'pagamento').map((t) => t.amount));
  const pay = sum(txs.filter((t) => t.type === 'pagamento').map((t) => t.amount));
  if (summary.purchasesTotal !== undefined) {
    checks.push({
      label: 'Compras + outros lançamentos = transações (sem pagamentos)',
      expected: summary.purchasesTotal + (summary.otherCharges ?? 0),
      actual: nonPay,
    });
  }
  if (summary.paymentReceived !== undefined) {
    checks.push({ label: 'Pagamento recebido = pagamentos listados', expected: summary.paymentReceived, actual: -pay });
  }
  if (
    summary.totalDue !== undefined &&
    summary.previousBalance !== undefined &&
    summary.paymentReceived !== undefined &&
    summary.purchasesTotal !== undefined
  ) {
    checks.push({
      label: 'Resumo: anterior − pagamento + compras + outros = total a pagar',
      expected: summary.totalDue,
      actual: summary.previousBalance - summary.paymentReceived + summary.purchasesTotal + (summary.otherCharges ?? 0),
    });
  }

  const issueIso = issue ? iso(issue) : undefined;
  const period = ref ? `${ref.y}-${String(ref.m).padStart(2, '0')}` : inferPeriod(txs);
  const st: Statement = {
    id: '',
    kind: 'fatura',
    bank: 'nubank',
    source: 'pdf',
    fileName,
    importedAt: new Date().toISOString(),
    period,
    issueDate: issueIso ?? (closing ? iso(closing) : undefined),
    dueDate: due ? iso(due) : undefined,
    ...dateRange(txs),
    summary,
    checks,
    warnings,
    txs,
  };
  return finalize(st);
}

// ---------------------------------------------------------------------------
// Nubank — extrato da conta (melhor esforço; refinado com extratos reais)
// ---------------------------------------------------------------------------

export function isNubankExtrato(lines: string[]): boolean {
  const t = flat(lines.join('\n')).toLowerCase();
  return /saldo inicial/.test(t) && /(total de entradas|total de saidas|movimentacoes)/.test(t) && !/total de compras de todos os cartoes/.test(t);
}

const RE_DAY = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})\b\s*(.*)$/;
const RE_TRAIL_MONEY = /^(.*?)\s*([+-])?\s*(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})$/;


interface ExtratoRaws {
  raws: RawTx[];
  inTotals: number;
  outTotals: number;
}

const RE_MONEY_CELL = /^([+-])?\s*(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})$/;
const RE_DAY_CELL = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/;
const FOOTER = /^(tem alguma duvida|o saldo liquido corresponde|extrato gerado|nao nos responsabilizamos|asseguramos a autenticidade)/;

/** Junta pedaços de uma célula quebrada em várias linhas ("22919-" + "5", "CPF •••." + "446.797"). */
function joinParts(parts: string[]): string {
  let out = '';
  for (const p of parts) {
    if (!out) out = p;
    else if (/[-./]$/.test(out) && /^[\d•/]/.test(p)) out += p;
    else if (/^\//.test(p)) out += p;
    else out += ' ' + p;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Lê o extrato pelas colunas da tabela (descrição | contraparte | valor). Cada célula pode
 * quebrar em várias linhas e a movimentação pode continuar na página seguinte.
 */
function extratoFromRows(rows: Row[]): ExtratoRaws {
  const raws: RawTx[] = [];
  const parts: { desc: string[]; cp: string[] }[] = [];
  let date: string | null = null;
  let mode: 'in' | 'out' | null = null;
  let inTotals = 0;
  let outTotals = 0;
  let started = false;
  let page = 0;
  let inHeader = false;
  let footer = false;
  let descX = 0;
  let cpX = 0;
  for (const row of rows) {
    if (row.page !== page) {
      page = row.page;
      footer = false;
      inHeader = started; // nas páginas seguintes, pula o cabeçalho até "VALORES EM R$"
    }
    const f = flat(row.text).toLowerCase();
    if (footer) continue;
    if (FOOTER.test(f)) {
      footer = true;
      continue;
    }
    if (inHeader) {
      if (/valores em r\$/.test(f)) inHeader = false;
      continue;
    }
    const cells = row.cells.map((c) => ({ ...c, text: normalizeSymbols(c.text).replace(/\s+/g, ' ').trim() })).filter((c) => c.text);
    if (!cells.length) continue;
    const d = RE_DAY_CELL.exec(cells[0].text) ?? RE_DAY.exec(cells[0].text);
    if (d && monthFromAbbr(d[2])) {
      date = isoDate(+d[3], monthFromAbbr(d[2]), +d[1]);
      started = true;
      if (d[4]) cells[0] = { x: cells[0].x, text: d[4].trim() };
      else cells.shift();
      if (!cells.length) continue;
    }
    if (!started) continue;
    const first = flat(cells[0].text).toLowerCase();
    const last = cells[cells.length - 1];
    const lm = RE_MONEY_CELL.exec(last.text);
    if (/^total de (entradas|saidas)/.test(first)) {
      mode = /entradas/.test(first) ? 'in' : 'out';
      descX = cells[0].x;
      const v = lm ? parseMoney(lm[2]) ?? 0 : 0;
      if (mode === 'in') inTotals += v;
      else outTotals += v;
      continue;
    }
    if (/^(saldo (do dia|inicial|final|anterior|em conta)|rendimento|movimentacoes|valores em)/.test(first)) continue;
    if (!date || !mode) continue;
    const textCells = lm ? cells.slice(0, -1) : cells;
    // a coluna da contraparte começa onde aparece o primeiro vão grande depois da descrição
    for (const c of textCells) {
      if (c.x > descX + 20 && c.gap !== undefined && c.gap > 15 && (!cpX || c.x < cpX - 2)) cpX = c.x;
    }
    const column = (x: number): 'desc' | 'cp' => (cpX && x >= cpX - 2 ? 'cp' : 'desc');
    // às vezes o PDF junta descrição e contraparte num bloco só: corta no espaço mais perto da coluna
    for (let i = textCells.length - 1; i >= 0; i--) {
      const c = textCells[i];
      if (!cpX || c.x >= cpX - 2 || c.end === undefined || c.end <= cpX + 10) continue;
      const est = ((cpX - c.x) / (c.end - c.x)) * c.text.length;
      let cut = -1;
      for (let k = c.text.indexOf(' '); k >= 0; k = c.text.indexOf(' ', k + 1)) if (cut < 0 || Math.abs(k - est) < Math.abs(cut - est)) cut = k;
      if (cut <= 0 || Math.abs(cut - est) > 6) continue;
      textCells.splice(i, 1, { ...c, end: cpX, text: c.text.slice(0, cut).trim() }, { ...c, x: cpX, text: c.text.slice(cut + 1).trim() });
    }
    if (lm && textCells.length) {
      const v = parseMoney(lm[2]) ?? 0;
      raws.push({ date, raw: '', amount: mode === 'out' ? v : -v });
      const p = { desc: [] as string[], cp: [] as string[] };
      textCells.forEach((c, i) => (i === 0 ? p.desc : column(c.x) === 'cp' ? p.cp : p.desc).push(c.text));
      parts.push(p);
      continue;
    }
    // continuação da movimentação anterior (descrição ou contraparte quebradas em linhas)
    const p = parts[parts.length - 1];
    if (!p || lm) continue;
    for (const c of textCells) (column(c.x) === 'cp' ? p.cp : p.desc).push(c.text);
  }
  raws.forEach((r, i) => {
    const desc = joinParts(parts[i].desc);
    const cp = joinParts(parts[i].cp);
    r.raw = cp ? `${desc} - ${cp}` : desc;
  });
  return { raws, inTotals, outTotals };
}

function extratoFromLines(norm: string[]): ExtratoRaws {
  const raws: (RawTx & { details: number })[] = [];
  let date: string | null = null;
  let mode: 'in' | 'out' | null = null;
  let inTotals = 0;
  let outTotals = 0;
  let started = false;
  for (const line0 of norm) {
    let line = line0;
    const d = RE_DAY.exec(line);
    if (d && monthFromAbbr(d[2])) {
      date = isoDate(+d[3], monthFromAbbr(d[2]), +d[1]);
      started = true;
      line = d[4].trim();
      if (!line) continue;
    }
    if (!started) continue;
    const f = flat(line).toLowerCase();
    const tm = RE_TRAIL_MONEY.exec(line);
    if (/^total de entradas/.test(f)) {
      mode = 'in';
      if (tm) inTotals += parseMoney(tm[3]) ?? 0;
      continue;
    }
    if (/^total de saidas/.test(f)) {
      mode = 'out';
      if (tm) outTotals += parseMoney(tm[3]) ?? 0;
      continue;
    }
    if (/^(saldo (do dia|inicial|final|anterior|em conta)|rendimento|movimentacoes|valores em|tem alguma duvida|extrato gerado|ouvidoria|nu (pagamentos|financeira)|cnpj|agencia|conta\b|cpf\b|pagina|\d+ de \d+$)/.test(f)) {
      continue;
    }
    if (tm && tm[1] && date && mode) {
      const v = parseMoney(tm[3]) ?? 0;
      raws.push({ date, raw: tm[1].trim(), amount: mode === 'out' ? v : -v, details: 0 });
      continue;
    }
    // linha de detalhe (contraparte do Pix etc.) — completa a descrição anterior
    const last = raws[raws.length - 1];
    if (last && last.details < 1 && line.length > 2 && !/^\d+$/.test(line)) {
      const first = line.split(' - ')[0].trim();
      if (first && !/^[•*.\d-]+$/.test(first)) last.raw += ' - ' + first;
      last.details++;
    }
  }
  return { raws, inTotals, outTotals };
}

export function parseNubankExtrato(lines: string[], fileName: string, rows?: Row[]): Statement {
  const norm = lines.map((l) => normalizeSymbols(l).replace(/\s+/g, ' ').trim());
  const all = flat(norm.join('\n'));
  const summary: StatementSummary = {};
  const amt = (label: string): number | undefined => {
    const re = new RegExp(label + String.raw`\s*:?\s*([+-])?\s*(?:R\$)?\s*([+-])?\s*` + MONEY, 'i');
    const m = re.exec(all);
    return m ? money(m[1] === '-' ? '-' : undefined, m[2] === '-' ? '-' : undefined, m[3]) : undefined;
  };
  summary.openingBalance = amt('saldo inicial');
  summary.closingBalance = amt(String.raw`saldo final(?: do periodo)?`);
  summary.yieldNet = amt(String.raw`rendimento liquido`);
  const tin = amt('total de entradas');
  const tout = amt(String.raw`total de saidas`);
  // totais por dia também usam “Total de entradas”; o do resumo é o primeiro
  if (tin !== undefined) summary.totalIn = Math.abs(tin);
  if (tout !== undefined) summary.totalOut = Math.abs(tout);
  for (const k of Object.keys(summary) as (keyof StatementSummary)[]) if (summary[k] === undefined) delete summary[k];

  const { raws, inTotals, outTotals } = rows?.length ? extratoFromRows(rows) : extratoFromLines(norm);
  if (!raws.length) throw new ParseError('Reconheci um extrato do Nubank, mas nenhuma movimentação foi lida.');

  const txs = raws.map((r, i) => buildTx(`tmp#${i}`, r, 'extrato'));
  const totalIn = -sum(txs.filter((t) => t.amount < 0).map((t) => t.amount));
  const totalOut = sum(txs.filter((t) => t.amount > 0).map((t) => t.amount));
  const checks: SectionCheck[] = [];
  if (inTotals) checks.push({ label: 'Entradas: soma dos totais diários', expected: inTotals, actual: totalIn });
  if (outTotals) checks.push({ label: 'Saídas: soma dos totais diários', expected: outTotals, actual: totalOut });
  if (summary.totalIn !== undefined && summary.totalIn !== inTotals) {
    checks.push({ label: 'Total de entradas do resumo', expected: summary.totalIn, actual: totalIn });
  }
  if (summary.totalOut !== undefined && summary.totalOut !== outTotals) {
    checks.push({ label: 'Total de saídas do resumo', expected: summary.totalOut, actual: totalOut });
  }
  if (summary.openingBalance !== undefined && summary.closingBalance !== undefined) {
    checks.push({
      label: 'Saldo inicial + entradas − saídas = saldo final',
      expected: summary.closingBalance,
      actual: summary.openingBalance + totalIn - totalOut + (summary.yieldNet && !hasYieldTx(txs) ? summary.yieldNet : 0),
    });
  }
  const range = dateRange(txs);
  return finalize({
    id: '',
    kind: 'extrato',
    bank: 'nubank',
    source: 'pdf',
    fileName,
    importedAt: new Date().toISOString(),
    period: periodOf(range.endDate!),
    ...range,
    summary,
    checks,
    warnings: [],
    txs,
  });
}

function hasYieldTx(txs: Tx[]): boolean {
  return txs.some((t) => /rendimento/i.test(t.raw));
}

// ---------------------------------------------------------------------------
// Genérico — linhas "DD/MM descrição 1.234,56"
// ---------------------------------------------------------------------------

const RE_GENERIC = /^(\d{2})\/(\d{2})(?:\/(\d{2}|\d{4}))?\s+(.+?)\s+(-\s*)?(?:R\$\s*)?(-\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})(\s*-|\s+[DC])?$/;

export function parseGeneric(lines: string[], fileName: string): Statement {
  const norm = lines.map((l) => normalizeSymbols(l).replace(/\s+/g, ' ').trim());
  const all = flat(norm.join('\n')).toLowerCase();
  const isExtrato = /extrato/.test(all) && /saldo/.test(all) && !/fatura/.test(all);
  // ano de referência: maior data completa no documento (vencimento/emissão)
  const full = [...all.matchAll(/\b(\d{2})\/(\d{2})\/(\d{4})\b/g)].map((m) => `${m[3]}-${m[2]}-${m[1]}`).sort();
  const ref = full.length ? full[full.length - 1] : new Date().toISOString().slice(0, 10);
  const refYear = +ref.slice(0, 4);
  const refMonth = +ref.slice(5, 7);
  const raws: RawTx[] = [];
  for (const line of norm) {
    const m = RE_GENERIC.exec(line);
    if (!m) continue;
    const d = +m[1];
    const mo = +m[2];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
    let y = m[3] ? +m[3] : mo > refMonth ? refYear - 1 : refYear;
    if (y < 100) y += 2000;
    const desc = m[4].trim();
    if (/^(saldo|total|subtotal)\b/i.test(stripAccents(desc))) continue;
    let v = parseMoney(m[7]) ?? 0;
    const neg = !!(m[5] || m[6] || (m[8] && /-|D/i.test(m[8].trim())));
    if (neg) v = -v;
    // fatura: positivo = compra. extrato: negativo/D = saída (gasto positivo)
    raws.push({ date: isoDate(y, mo, d), raw: desc, amount: isExtrato ? -v : v });
  }
  if (!raws.length) {
    throw new ParseError(
      'Não reconheci transações neste PDF. Se for de outro banco, exporte a fatura/extrato em CSV ou Excel e importe esse arquivo.',
    );
  }
  const kind = isExtrato ? 'extrato' : 'fatura';
  const txs = raws.map((r, i) => buildTx(`tmp#${i}`, r, kind));
  const range = dateRange(txs);
  return finalize({
    id: '',
    kind,
    bank: 'generico',
    source: 'pdf',
    fileName,
    importedAt: new Date().toISOString(),
    period: kind === 'fatura' ? inferPeriod(txs) : periodOf(range.endDate!),
    ...range,
    summary: {},
    checks: [],
    warnings: ['Formato genérico: confira os lançamentos, pois não há totais impressos para conferência.'],
    txs,
  });
}

/** Ponto de entrada para o texto já extraído de um PDF. */
export function parsePdfLines(lines: string[], fileName: string, rows?: Row[]): Statement {
  const text = lines.join('').replace(/\s/g, '');
  if (text.length < 20) {
    throw new ParseError(
      'Este PDF não tem texto (parece escaneado/imagem). Exporte a fatura em CSV ou Excel pelo app do banco e importe esse arquivo.',
    );
  }
  if (isNubankFatura(lines)) return parseNubankFatura(lines, fileName);
  if (isNubankExtrato(lines)) return parseNubankExtrato(lines, fileName, rows);
  return parseGeneric(lines, fileName);
}

/** Define id definitivo e ids das transações. */
export function finalize(st: Statement): Statement {
  st.id = statementId(st);
  st.txs.forEach((t, i) => (t.id = `${st.id}#${i}`));
  return st;
}
