import type { Installment } from './types.ts';

export const MONTHS_PT = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
const MONTHS_EXTRA: Record<string, number> = { FEB: 2, APR: 4, MAY: 5, AUG: 8, SEP: 9, OCT: 10, DEC: 12 };
export const MONTH_NAMES = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

/** "NOV" -> 11 (aceita também abreviações em inglês). */
export function monthFromAbbr(s: string): number {
  const up = stripAccents(s).toUpperCase().slice(0, 3);
  const i = MONTHS_PT.indexOf(up);
  if (i >= 0) return i + 1;
  return MONTHS_EXTRA[up] ?? 0;
}

export function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** minúsculas, sem acento, espaços colapsados */
export function norm(s: string): string {
  return stripAccents(s).toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Troca sinais de menos unicode e espaços especiais por equivalentes ASCII. */
export function normalizeSymbols(s: string): string {
  return s
    .replace(/[−‒–—﹣－]/g, '-')
    .replace(/[    ]/g, ' ');
}

/**
 * Converte texto monetário em centavos. Aceita BR ("1.234,56"), US ("1,234.56"),
 * sinais "-", "−", parênteses e sufixo "-" / "D" / "C".
 */
export function parseMoney(input: unknown): number | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) ? Math.round(input * 100) : null;
  }
  if (typeof input !== 'string') return null;
  let s = normalizeSymbols(input).trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/^(R\$|BRL|US\$|USD)\s*/i, '').trim();
  if (s.startsWith('-')) {
    neg = !neg;
    s = s.slice(1).trim();
  } else if (s.startsWith('+')) s = s.slice(1).trim();
  s = s.replace(/^(R\$|BRL)\s*/i, '').trim();
  if (/\s*(-|D)$/i.test(s) && /\d/.test(s)) {
    if (s.endsWith('-') || /\sD$/i.test(s)) neg = !neg;
    s = s.replace(/\s*(-|D)$/i, '');
  } else if (/\sC$/i.test(s)) s = s.replace(/\sC$/i, '');
  s = s.replace(/\s/g, '');
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let intPart: string;
  let decPart = '';
  if (lastDot >= 0 && lastComma >= 0) {
    const decSep = lastDot > lastComma ? '.' : ',';
    const i = s.lastIndexOf(decSep);
    intPart = s.slice(0, i).replace(/[.,]/g, '');
    decPart = s.slice(i + 1);
  } else if (lastComma >= 0 || lastDot >= 0) {
    const sep = lastComma >= 0 ? ',' : '.';
    const parts = s.split(sep);
    const last = parts[parts.length - 1];
    if (parts.length === 2 && last.length !== 3) {
      intPart = parts[0];
      decPart = last;
    } else {
      // separador de milhar ("1.234" / "1,234,567")
      intPart = parts.join('');
    }
  } else {
    intPart = s;
  }
  const value = Number((intPart || '0') + '.' + (decPart || '0'));
  if (!Number.isFinite(value)) return null;
  const cents = Math.round(value * 100);
  return neg ? -cents : cents;
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function isoDate(y: number, m: number, d: number): string {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function validYMD(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCDate() === d;
}

/** Converte data em ISO AAAA-MM-DD. Aceita ISO, DD/MM/AAAA, DD/MM/AA, serial do Excel e Date. */
export function parseDate(input: unknown, fallbackYear?: number): string | null {
  if (input instanceof Date) {
    if (isNaN(input.getTime())) return null;
    // SheetJS cria datas no fuso local
    return isoDate(input.getFullYear(), input.getMonth() + 1, input.getDate());
  }
  if (typeof input === 'number') {
    if (input > 20000 && input < 80000) {
      const ms = Math.round((input - 25569) * 86400000);
      const dt = new Date(ms);
      return isoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    }
    return null;
  }
  if (typeof input !== 'string') return null;
  const s = input.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) {
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    return validYMD(y, mo, d) ? isoDate(y, mo, d) : null;
  }
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:\s.*)?$/.exec(s);
  if (m) {
    let y = +m[3];
    if (y < 100) y += 2000;
    const [d, mo] = [+m[1], +m[2]];
    return validYMD(y, mo, d) ? isoDate(y, mo, d) : null;
  }
  m = /^(\d{1,2})\s+(?:de\s+)?([A-Za-zçÇ]{3})[a-zç]*\.?(?:\s+(?:de\s+)?(\d{4}))?$/i.exec(s);
  if (m) {
    const mo = monthFromAbbr(m[2]);
    const y = m[3] ? +m[3] : fallbackYear;
    if (mo && y && validYMD(y, mo, +m[1])) return isoDate(y, mo, +m[1]);
    return null;
  }
  if (fallbackYear) {
    m = /^(\d{1,2})\/(\d{1,2})$/.exec(s);
    if (m && validYMD(fallbackYear, +m[2], +m[1])) return isoDate(fallbackYear, +m[2], +m[1]);
  }
  return null;
}

/** "2026-11" + n meses */
export function addMonths(period: string, n: number): string {
  const [y, m] = period.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${pad2((idx % 12) + 1)}`;
}

export function periodOf(iso: string): string {
  return iso.slice(0, 7);
}

const INST_PATTERNS: RegExp[] = [
  /\s*[-–]?\s*\bparcela\s+(\d{1,3})\s*(?:\/|de)\s*(\d{1,3})\s*$/i,
  /\s*[-–]?\s*\bparc(?:ela)?\.?\s*(\d{1,3})\s*\/\s*(\d{1,3})\s*$/i,
  /\s+[-–]?\s*(\d{2})\s*\/\s*(\d{2})\s*$/,
];

/** Separa a parcela do fim da descrição. */
export function splitInstallment(desc: string): { desc: string; inst?: Installment } {
  for (const re of INST_PATTERNS) {
    const m = re.exec(desc);
    if (m) {
      const n = +m[1];
      const total = +m[2];
      if (n >= 1 && total >= 2 && n <= total && total <= 99) {
        return { desc: desc.slice(0, m.index).trim(), inst: { n, total } };
      }
    }
  }
  return { desc: desc.trim() };
}

/** Descrição legível: espaços colapsados, sem parcela. */
export function cleanDescription(raw: string): string {
  return splitInstallment(normalizeSymbols(raw).replace(/\s+/g, ' ').trim()).desc.replace(/\s*[-–]\s*$/, '');
}

/** Chave normalizada do estabelecimento (minúsculas, sem acento, sem IDs numéricos longos). */
export function merchantKey(desc: string): string {
  const base = norm(splitInstallment(normalizeSymbols(desc)).desc);
  const tokens = base
    .replace(/[^a-z0-9+&]+/g, ' ')
    .split(' ')
    .filter((t) => t && (t.match(/\d/g)?.length ?? 0) < 4);
  return tokens.join(' ').trim() || base;
}

/** Title Case simples para nomes ("FULANA DE TAL" -> "Fulana de Tal"). */
export function titleCase(s: string): string {
  const small = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
  return s
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

export function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}
