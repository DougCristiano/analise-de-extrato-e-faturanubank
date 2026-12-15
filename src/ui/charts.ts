import type { Bar } from '../core/analysis.ts';
import { brl, pct } from '../core/format.ts';
import { esc } from './dom.ts';

export interface HBarOptions {
  total?: number;
  action?: string; // data-action para clique (filtra transações)
  active?: string;
  labelFn?: (b: Bar) => string;
  max?: number;
  showCount?: boolean;
}

/** Barras horizontais (uma série, azul), com rótulo, valor e % em texto. */
export function hbars(bars: Bar[], opt: HBarOptions = {}): string {
  const list = bars.slice(0, opt.max ?? 12).filter((b) => b.value > 0);
  if (!list.length) return '<div class="empty-chart">Sem dados para mostrar.</div>';
  const peak = Math.max(...list.map((b) => b.value));
  const total = opt.total ?? list.reduce((a, b) => a + b.value, 0);
  const rows = list.map((b) => {
    const label = opt.labelFn ? opt.labelFn(b) : b.label;
    const w = Math.max(0.5, (b.value / peak) * 100);
    const tip = `${label}\n${brl(b.value)} · ${pct(b.value, total, 1)} do total\n${b.count} lançamento${b.count === 1 ? '' : 's'}${b.hint ? '\n' + b.hint : ''}`;
    const tag = opt.action ? 'button' : 'div';
    const attrs = opt.action ? ` type="button" data-action="${opt.action}" data-value="${esc(b.label)}" aria-pressed="${opt.active === b.label}"` : '';
    return `<${tag} class="hbar${opt.active === b.label ? ' active' : ''}"${attrs} data-tip="${esc(tip)}">
      <span class="lbl">${esc(label)}</span>
      <span class="track"><span class="fill" style="width:${w.toFixed(2)}%"></span></span>
      <span class="val num">${brl(b.value)}<small>${pct(b.value, total)}</small></span>
    </${tag}>`;
  });
  return `<div class="hbars">${rows.join('')}</div>`;
}

function niceStep(max: number): number {
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}

function compact(cents: number): string {
  const v = cents / 100;
  if (Math.abs(v) >= 10000) return `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil`;
  return v.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
}

export interface ColOptions {
  height?: number;
  labelFn?: (b: Bar) => string;
  tipFn?: (b: Bar) => string;
  /** rótulos do eixo X a cada N colunas */
  every?: number;
}

/** Colunas verticais em HTML/CSS (uma série, azul), com eixo Y em valores redondos. */
export function columns(bars: Bar[], opt: ColOptions = {}): string {
  if (!bars.length) return '<div class="empty-chart">Sem dados para mostrar.</div>';
  const H = opt.height ?? 180;
  const peak = Math.max(1, ...bars.map((b) => b.value));
  const step = niceStep(peak);
  const yMax = Math.ceil(peak / step) * step;
  const ticks: string[] = [];
  for (let t = 0; t <= yMax + 0.5; t += step) {
    const bottom = (t / yMax) * 100;
    ticks.push(`<div class="tick${t === 0 ? ' base' : ''}" style="bottom:${bottom.toFixed(2)}%"><span>${compact(t)}</span></div>`);
  }
  const every = opt.every ?? Math.max(1, Math.ceil(bars.length / 12));
  const maxIdx = bars.findIndex((b) => b.value === peak);
  const cols = bars.map((b, i) => {
    const label = opt.labelFn ? opt.labelFn(b) : b.label;
    const tip = opt.tipFn ? opt.tipFn(b) : `${label}\n${brl(b.value)}`;
    const h = Math.max(0, (b.value / yMax) * 100);
    // o último mês ganha rótulo só se não ficar colado no anterior
    const showLabel = i % every === 0 || (i === bars.length - 1 && i % every > every / 2);
    return `<div class="col" data-tip="${esc(tip)}">
      <div class="col-plot">${i === maxIdx ? `<span class="vlabel num" style="bottom:${h.toFixed(2)}%">${compact(b.value)}</span>` : ''}${b.value > 0 ? `<span class="colbar" style="height:${h.toFixed(2)}%"></span>` : ''}</div>
      <div class="xlabel">${showLabel ? esc(label) : ''}</div>
    </div>`;
  });
  return `<div class="colchart" style="--plot-h:${H}px" role="img" aria-label="Gráfico de colunas"><div class="ticks">${ticks.join('')}</div><div class="cols">${cols.join('')}</div></div>`;
}

export interface StackPart {
  value: number;
  name: string;
  /** classe de cor: s1 (sólida), s2 (clara), s3 (estimada/hachurada) */
  cls: 's1' | 's2' | 's3';
}

export interface StackCol {
  label: string;
  parts: StackPart[];
  tip?: string;
}

/** Colunas empilhadas (HTML/CSS) com legenda; o total aparece em cima de cada coluna. */
export function stackedColumns(cols: StackCol[], opt: { height?: number } = {}): string {
  if (!cols.length) return '<div class="empty-chart">Sem dados para mostrar.</div>';
  const H = opt.height ?? 180;
  const totals = cols.map((c) => c.parts.reduce((s, p) => s + Math.max(0, p.value), 0));
  const peak = Math.max(1, ...totals);
  const step = niceStep(peak);
  const yMax = Math.ceil(peak / step) * step;
  const ticks: string[] = [];
  for (let t = 0; t <= yMax + 0.5; t += step) {
    ticks.push(`<div class="tick${t === 0 ? ' base' : ''}" style="bottom:${((t / yMax) * 100).toFixed(2)}%"><span>${compact(t)}</span></div>`);
  }
  const names = new Map<string, StackPart['cls']>();
  const html = cols.map((c, i) => {
    const segs = c.parts
      .filter((p) => p.value > 0)
      .map((p) => {
        names.set(p.name, p.cls);
        return `<span class="seg ${p.cls}" style="height:${((p.value / yMax) * 100).toFixed(2)}%"></span>`;
      })
      .join('');
    const tip = c.tip ?? `${c.label}\n${c.parts.map((p) => `${p.name}: ${brl(p.value)}`).join('\n')}`;
    const h = (totals[i] / yMax) * 100;
    return `<div class="col${i % 2 ? ' alt' : ''}" data-tip="${esc(tip)}">
      <div class="col-plot"><span class="vlabel num" style="bottom:${h.toFixed(2)}%">${compact(totals[i])}</span><span class="stack-bar">${segs}</span></div>
      <div class="xlabel">${esc(c.label)}</div>
    </div>`;
  });
  const legend = [...names.entries()].map(([n, cls]) => `<span class="lg"><span class="sw ${cls}"></span>${esc(n)}</span>`).join('');
  return `<div class="colchart stacked" style="--plot-h:${H}px" role="img" aria-label="Gráfico de colunas empilhadas"><div class="ticks">${ticks.join('')}</div><div class="cols">${html.join('')}</div></div><div class="legend">${legend}</div>`;
}
