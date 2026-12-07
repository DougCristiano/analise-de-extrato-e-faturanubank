import type { DocKind, Statement } from './types.ts';
import { buildTx, dateRange, inferPeriod, isPaymentDesc, type RawTx } from './build.ts';
import { finalize, ParseError } from './pdfParse.ts';
import { norm, parseDate, parseMoney, periodOf, isoDate } from './text.ts';

export type Cell = string | number | boolean | Date | null | undefined;

/** Decodifica bytes de CSV: BOM, UTF-8 com fallback para windows-1252. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3);
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function splitRecords(text: string, sep: string, limit = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field.trim() === '') {
      quoted = true;
      field = '';
    } else if (c === sep) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (rows.length >= limit) return rows;
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Detecta o separador (, ; tab) pela consistência nas primeiras linhas. */
export function detectSeparator(text: string): string {
  const sample = text.slice(0, 20000);
  let best = ',';
  let bestScore = -1;
  for (const sep of [';', ',', '\t', '|']) {
    const rows = splitRecords(sample, sep, 40).filter((r) => r.some((c) => c.trim()));
    if (!rows.length) continue;
    const counts = rows.map((r) => r.length);
    const freq = new Map<number, number>();
    for (const c of counts) freq.set(c, (freq.get(c) ?? 0) + 1);
    let modeCount = 0;
    let mode = 1;
    for (const [k, v] of freq) if (v > modeCount || (v === modeCount && k > mode)) [mode, modeCount] = [k, v];
    if (mode < 2) continue;
    const score = modeCount * 10 + mode;
    if (score > bestScore) {
      bestScore = score;
      best = sep;
    }
  }
  return best;
}

export function parseCsvText(text: string): string[][] {
  const sep = detectSeparator(text);
  return splitRecords(text, sep).filter((r) => r.some((c) => c.trim() !== ''));
}

type Role = 'date' | 'desc' | 'value' | 'holder' | 'card' | 'inst' | 'id' | 'balance' | 'in' | 'out';

function headerRole(h: string): Role | null {
  const n = norm(h);
  if (!n) return null;
  if (/(us\$|usd|dolar|moeda estrangeira|em dolar|valor original|cotacao)/.test(n)) return null;
  if (/^(data|date|dt)\b|data d[aeo]|^dia$/.test(n)) return 'date';
  if (/^(portador|titular|nome no cartao|cardholder|usuario|adicional|nome do portador)/.test(n)) return 'holder';
  if (/(cartao|card|^final\b)/.test(n)) return 'card';
  if (/^parcela/.test(n)) return 'inst';
  if (/^identificador|^id$|^codigo/.test(n)) return 'id';
  if (/^saldo/.test(n)) return 'balance';
  if (/^(entrada|credito|creditos)\b/.test(n)) return 'in';
  if (/^(saida|debito|debitos)\b/.test(n)) return 'out';
  if (/^(valor|amount|value|quantia|montante|preco|total)\b|valor \(?r\$|valor em r\$/.test(n)) return 'value';
  if (/(descricao|description|title|titulo|estabelecimento|lancamento|historico|memo|detalhe|nome|merchant)/.test(n)) return 'desc';
  return null;
}

interface Mapping {
  headerRow: number; // -1 = sem cabeçalho
  cols: Partial<Record<Role, number>>;
}

function findHeader(rows: Cell[][]): Mapping | null {
  const lim = Math.min(rows.length, 30);
  for (let r = 0; r < lim; r++) {
    const cols: Partial<Record<Role, number>> = {};
    rows[r].forEach((c, i) => {
      if (typeof c !== 'string') return;
      const role = headerRole(c);
      if (role && cols[role] === undefined) cols[role] = i;
    });
    if (cols.date !== undefined && (cols.value !== undefined || cols.in !== undefined || cols.out !== undefined) && cols.desc !== undefined) {
      return { headerRow: r, cols };
    }
  }
  return null;
}

/** Sem cabeçalho: deduz as colunas pelo conteúdo. */
function guessColumns(rows: Cell[][]): Mapping | null {
  const sample = rows.slice(0, 200);
  const width = Math.max(...sample.map((r) => r.length));
  const score = Array.from({ length: width }, () => ({ date: 0, money: 0, text: 0, len: 0 }));
  for (const row of sample) {
    row.forEach((c, i) => {
      if (c === null || c === undefined || c === '') return;
      if (parseDate(c)) score[i].date++;
      else if (parseMoney(c) !== null) score[i].money++;
      else if (typeof c === 'string') {
        score[i].text++;
        score[i].len += c.length;
      }
    });
  }
  const n = sample.length;
  const date = score.findIndex((s) => s.date > n * 0.5);
  let value = -1;
  for (let i = width - 1; i >= 0; i--) if (score[i].money > n * 0.5) { value = i; break; }
  let desc = -1;
  let bestLen = 0;
  score.forEach((s, i) => {
    if (s.text > n * 0.3 && s.len > bestLen && i !== date && i !== value) {
      bestLen = s.len;
      desc = i;
    }
  });
  if (date < 0 || value < 0 || desc < 0) return null;
  return { headerRow: -1, cols: { date, value, desc } };
}

export interface TabularOptions {
  fileName: string;
  source: 'csv' | 'planilha' | 'ofx';
  /** quando o formato já diz o banco/tipo (ex.: OFX) */
  bank?: string;
  kind?: DocKind;
}

/** Data no nome do arquivo (ex.: Nubank_2026-12-06.csv = vencimento). */
function dateFromFileName(name: string): string | null {
  const m = /(\d{4})-(\d{2})-(\d{2})/.exec(name) ?? /(\d{4})(\d{2})(\d{2})/.exec(name);
  if (!m) return null;
  return parseDate(`${m[1]}-${m[2]}-${m[3]}`);
}

export function parseRows(rows: Cell[][], opts: TabularOptions): Statement {
  const clean = rows.filter((r) => r && r.some((c) => c !== null && c !== undefined && String(c).trim() !== ''));
  const map = findHeader(clean) ?? guessColumns(clean);
  if (!map) {
    throw new ParseError('Não encontrei colunas de data, descrição e valor nesta planilha.');
  }
  const { cols } = map;
  const header = map.headerRow >= 0 ? clean[map.headerRow].map((c) => norm(String(c ?? ''))) : [];
  const body = clean.slice(map.headerRow + 1);

  interface Row { date: string; desc: string; value: number; holder?: string; card?: string; inst?: string }
  const parsed: Row[] = [];
  for (const r of body) {
    const date = parseDate(r[cols.date!]);
    if (!date) continue;
    let value: number | null = null;
    if (cols.value !== undefined) value = parseMoney(r[cols.value]);
    if (value === null && (cols.in !== undefined || cols.out !== undefined)) {
      const vin = cols.in !== undefined ? parseMoney(r[cols.in]) : null;
      const vout = cols.out !== undefined ? parseMoney(r[cols.out]) : null;
      if (vin) value = Math.abs(vin);
      else if (vout) value = -Math.abs(vout);
    }
    if (value === null) continue;
    const desc = String(r[cols.desc!] ?? '').trim();
    if (!desc) continue;
    if (/^(saldo|total)\b/i.test(norm(desc)) && cols.balance === undefined) continue;
    const row: Row = { date, desc, value };
    if (cols.holder !== undefined && r[cols.holder]) row.holder = String(r[cols.holder]).trim();
    if (cols.card !== undefined && r[cols.card]) {
      const cm = /(\d{4})\D*$/.exec(String(r[cols.card]));
      if (cm) row.card = cm[1];
    }
    if (cols.inst !== undefined && r[cols.inst]) row.inst = String(r[cols.inst]).trim();
    parsed.push(row);
  }
  if (!parsed.length) throw new ParseError('A planilha foi lida, mas nenhuma linha tinha data e valor válidos.');

  // Fatura ou extrato?
  const allDesc = norm(parsed.map((p) => p.desc).join(' | '));
  const extratoHints =
    cols.id !== undefined ||
    cols.balance !== undefined ||
    cols.in !== undefined ||
    /transferencia (recebida|enviada)|pix (recebido|enviado)|compra no debito|transferencia recebida pelo pix|deposito|salario/.test(allDesc) ||
    header.some((h) => /identificador|saldo/.test(h));
  const kind: DocKind = opts.kind ?? (extratoHints ? 'extrato' : 'fatura');

  let raws: RawTx[];
  if (kind === 'fatura') {
    // convenção: compra positiva. Se a maioria vier negativa, inverte.
    // (pagamentos ficam fora da contagem, pois têm sinal oposto ao das compras)
    const sample = parsed.filter((p) => !isPaymentDesc(p.desc));
    const base = sample.length ? sample : parsed;
    const negatives = base.filter((p) => p.value < 0).length;
    const invert = negatives > base.length / 2;
    raws = parsed.map((p) => ({
      date: p.date,
      raw: p.inst && !/\d+\s*\/\s*\d+\s*$/.test(p.desc) ? `${p.desc} - Parcela ${p.inst}` : p.desc,
      amount: invert ? -p.value : p.value,
      holder: p.holder,
      card: p.card,
    }));
  } else {
    // extrato: valor negativo = saída. Núcleo usa positivo = gasto.
    raws = parsed.map((p) => ({ date: p.date, raw: p.desc, amount: -p.value, holder: p.holder, card: p.card }));
  }

  const txs = raws.map((r, i) => buildTx(`tmp#${i}`, r, kind));
  const range = dateRange(txs);
  let period: string;
  let dueDate: string | undefined;
  if (kind === 'fatura') {
    const fd = dateFromFileName(opts.fileName);
    if (fd) {
      dueDate = fd;
      const dt = new Date(fd + 'T12:00:00Z');
      dt.setUTCDate(dt.getUTCDate() - 7);
      period = isoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()).slice(0, 7);
    } else period = inferPeriod(txs);
  } else period = periodOf(range.endDate!);

  return finalize({
    id: '',
    kind,
    bank: opts.bank ?? (/nubank|nu_|^nu\b/i.test(opts.fileName) || (header.join(',') === 'date,title,amount') ? 'nubank' : 'generico'),
    source: opts.source,
    fileName: opts.fileName,
    importedAt: new Date().toISOString(),
    period,
    dueDate,
    ...range,
    summary: {},
    checks: [],
    warnings: [],
    txs,
  });
}

export function parseCsvBytes(bytes: Uint8Array, fileName: string): Statement {
  const text = decodeText(bytes);
  return parseRows(parseCsvText(text), { fileName, source: 'csv' });
}
