// Explorar gastos: busca em todos os documentos e lançamentos anotados, por período e filtros combináveis.
import type { AppData, Rule } from './types.ts';
import type { Bar, TxView } from './analysis.ts';
import { parseRules } from './categories.ts';
import { monthPeriods, monthView } from './month.ts';
import { areaOf, houseOf, isFixed, itemOf, NOT_SPEND } from './house.ts';
import { othersShare } from './planning.ts';
import { addMonths, norm, sum } from './text.ts';

export type Source = 'cartao' | 'conta' | 'manual';

export interface ExploreFilter {
  /** AAAA-MM-DD, inclusive */
  from?: string;
  to?: string;
  /** texto livre: descrição, loja, categoria, nota, etiquetas */
  q?: string;
  area?: string;
  category?: string;
  /** id da pessoa; "-" = sem pessoa definida */
  person?: string;
  /** id do item da área; "-" = sem item */
  item?: string;
  fixed?: 'fixo' | 'variavel';
  inst?: 'parcelado' | 'avista';
  source?: Source;
  /** chave da loja (clique numa loja do resultado) */
  key?: string;
  /** centavos */
  min?: number;
  max?: number;
}

/** Campos de texto e de número do filtro (para validar o que vem salvo). */
export const FILTER_TEXT = ['from', 'to', 'q', 'area', 'category', 'person', 'item', 'fixed', 'inst', 'source', 'key'] as const;
export const FILTER_NUM = ['min', 'max'] as const;

/** Valida um filtro vindo dos dados salvos. */
export function parseFilter(raw: unknown): ExploreFilter {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const f: Record<string, string | number> = {};
  for (const k of FILTER_TEXT) if (typeof o[k] === 'string' && o[k]) f[k] = (o[k] as string).slice(0, 120);
  for (const k of FILTER_NUM) if (typeof o[k] === 'number' && Number.isInteger(o[k]) && (o[k] as number) >= 0) f[k] = o[k] as number;
  if (f.from && !/^\d{4}-\d{2}-\d{2}$/.test(f.from as string)) delete f.from;
  if (f.to && !/^\d{4}-\d{2}-\d{2}$/.test(f.to as string)) delete f.to;
  if (f.fixed && f.fixed !== 'fixo' && f.fixed !== 'variavel') delete f.fixed;
  if (f.inst && f.inst !== 'parcelado' && f.inst !== 'avista') delete f.inst;
  if (f.source && !['cartao', 'conta', 'manual'].includes(f.source as string)) delete f.source;
  return f as ExploreFilter;
}

export interface ExploreRow {
  tx: TxView;
  /** sua parte (sem a parte de terceiros nos gastos divididos) */
  value: number;
  area: string;
  fixed: boolean;
  item?: string;
  source: Source;
}

export interface ExploreResult {
  rows: ExploreRow[];
  total: number;
  count: number;
  /** meses (AAAA-MM) com dados dentro do período */
  months: string[];
  /** undefined: nenhum mês completo no período (sem documentos ou só mês sem a fatura). */
  perMonth: number | undefined;
  /** meses do período sem fatura (fora da média por mês) */
  partial: string[];
  biggest?: ExploreRow;
  byCategory: (Bar & { key: string })[];
  byArea: (Bar & { key: string })[];
  byMerchant: (Bar & { key: string })[];
  byMonth: Bar[];
  byPerson: (Bar & { key: string })[];
}

/** Todos os gastos (sua parte) de todos os meses, cada lançamento uma vez. */
export function allSpendRows(data: AppData, rules: Rule[] = parseRules(data.rulesText).rules): ExploreRow[] {
  const house = houseOf(data);
  const seen = new Set<string>();
  const out: ExploreRow[] = [];
  for (const p of monthPeriods(data)) {
    for (const a of monthView(data, p, rules).docs) {
      const source: Source = a.st.source === 'manual' ? 'manual' : a.st.kind === 'fatura' ? 'cartao' : 'conta';
      for (const t of a.spendTxs) {
        if (seen.has(t.id) || NOT_SPEND.has(t.category)) continue;
        seen.add(t.id);
        const value = t.amount - othersShare(t.amount, t.note);
        if (!value) continue;
        const area = areaOf(house.areas, t.category).id;
        const item = itemOf(house, area, t);
        out.push({ tx: t, value, area, fixed: isFixed(house, t, data.subs), source, ...(item ? { item } : {}) });
      }
    }
  }
  return out.sort((a, b) => (a.tx.date < b.tx.date ? 1 : a.tx.date > b.tx.date ? -1 : b.value - a.value));
}

export function matches(r: ExploreRow, f: ExploreFilter): boolean {
  const t = r.tx;
  if (f.from && t.date < f.from) return false;
  if (f.to && t.date > f.to) return false;
  if (f.area && r.area !== f.area) return false;
  if (f.category && t.category !== f.category) return false;
  if (f.person && (t.person || '-') !== f.person) return false;
  if (f.item && (r.item ?? '-') !== f.item) return false;
  if (f.fixed && r.fixed !== (f.fixed === 'fixo')) return false;
  if (f.inst && !!t.inst !== (f.inst === 'parcelado')) return false;
  if (f.source && r.source !== f.source) return false;
  if (f.key && t.key !== f.key) return false;
  if (f.min !== undefined && r.value < f.min) return false;
  if (f.max !== undefined && r.value > f.max) return false;
  if (f.q?.trim()) {
    const hay = norm([t.desc, t.raw, t.category, t.holder ?? '', t.note?.note ?? '', ...(t.note?.tags ?? [])].join(' '));
    if (!norm(f.q).split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  return true;
}

function bars<K extends string>(rows: ExploreRow[], keyOf: (r: ExploreRow) => K, labelOf: (k: K, r: ExploreRow) => string): (Bar & { key: K })[] {
  const map = new Map<K, Bar & { key: K }>();
  for (const r of rows) {
    const k = keyOf(r);
    const b = map.get(k) ?? { key: k, label: labelOf(k, r), value: 0, count: 0 };
    b.value += r.value;
    b.count++;
    map.set(k, b);
  }
  return [...map.values()].sort((a, b) => b.value - a.value);
}

export function explore(data: AppData, f: ExploreFilter, all: ExploreRow[] = allSpendRows(data)): ExploreResult {
  const rows = all.filter((r) => matches(r, f));
  const total = sum(rows.map((r) => r.value));
  // meses com dados dentro do período (para a média por mês: mês sem documento não conta).
  // Com filtro de origem, conta só os meses que têm gasto daquela origem (ex.: só um extrato importado).
  const have = new Set(f.source ? all.filter((r) => r.source === f.source).map((r) => r.tx.date.slice(0, 7)) : monthPeriods(data));
  const fromM = f.from?.slice(0, 7);
  const toM = f.to?.slice(0, 7);
  const months = [...have].filter((p) => (!fromM || p >= fromM) && (!toM || p <= toM)).sort();
  // mês sem fatura (quando há faturas) fica fora da média: faltam as compras no cartão
  const faturaMonths = new Set(data.statements.filter((s) => s.kind === 'fatura').map((s) => s.period));
  const partial = f.source || !faturaMonths.size ? [] : months.filter((p) => !faturaMonths.has(p));
  const full = months.filter((p) => !partial.includes(p));
  const fullTotal = sum(rows.filter((r) => full.includes(r.tx.date.slice(0, 7))).map((r) => r.value));
  const house = houseOf(data);
  const areaName = new Map(house.areas.map((a) => [a.id, a.name]));
  const personName = new Map((data.people ?? []).map((p) => [p.id, p.name]));
  const byMonthMap = new Map(months.map((m) => [m, { label: m, value: 0, count: 0 } as Bar]));
  for (const r of rows) {
    const m = r.tx.date.slice(0, 7);
    const b = byMonthMap.get(m) ?? { label: m, value: 0, count: 0 };
    b.value += r.value;
    b.count++;
    byMonthMap.set(m, b);
  }
  return {
    rows,
    total,
    count: rows.length,
    months,
    perMonth: full.length ? Math.round(fullTotal / full.length) : undefined,
    partial,
    ...(rows.length ? { biggest: rows.reduce((a, b) => (b.value > a.value ? b : a)) } : {}),
    byCategory: bars(rows, (r) => r.tx.category, (k) => k),
    byArea: bars(rows, (r) => r.area, (k) => areaName.get(k) ?? k),
    byMerchant: bars(rows, (r) => r.tx.key, (_, r) => r.tx.subName ?? r.tx.desc),
    byMonth: [...byMonthMap.values()].sort((a, b) => (a.label < b.label ? -1 : 1)),
    byPerson: (data.people ?? []).length ? bars(rows, (r) => r.tx.person || '-', (k) => personName.get(k) ?? 'Sem pessoa definida') : [],
  };
}

// ---------------------------------------------------------------------------
// Atalhos de período
// ---------------------------------------------------------------------------

export const PRESETS: [string, string][] = [
  ['este-mes', 'Este mês'],
  ['mes-passado', 'Mês passado'],
  ['3-meses', 'Últimos 3 meses'],
  ['12-meses', 'Últimos 12 meses'],
  ['este-ano', 'Este ano'],
  ['ano-passado', 'Ano passado'],
  ['tudo', 'Tudo'],
];

function lastDayOf(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return `${period}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

/** Datas de um atalho, a partir de hoje (AAAA-MM-DD). */
export function presetRange(preset: string, today: string): { from?: string; to?: string } {
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  switch (preset) {
    case 'este-mes':
      return { from: `${month}-01`, to: lastDayOf(month) };
    case 'mes-passado': {
      const p = addMonths(month, -1);
      return { from: `${p}-01`, to: lastDayOf(p) };
    }
    case '3-meses':
      return { from: `${addMonths(month, -2)}-01`, to: lastDayOf(month) };
    case '12-meses':
      return { from: `${addMonths(month, -11)}-01`, to: lastDayOf(month) };
    case 'este-ano':
      return { from: `${year}-01-01`, to: `${year}-12-31` };
    case 'ano-passado':
      return { from: `${+year - 1}-01-01`, to: `${+year - 1}-12-31` };
    default:
      return {};
  }
}

/** Filtro sem campos vazios (para salvar). */
export function cleanFilter(f: ExploreFilter): ExploreFilter {
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== '')) as ExploreFilter;
}
