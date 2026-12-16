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
  /** coluna em destaque (o mês escolhido): as outras ficam mais claras e ela ganha o valor em cima */
  active?: number;
  /** linha tracejada com a média das colunas com valor */
  mean?: boolean;
}

/** "mai/2026" → "mai/26": cabe embaixo da coluna no celular. */
export function shortMonth(label: string): string {
  return label.replace(/^(\p{L}{3})\p{L}*\/\d\d(\d\d)$/u, '$1/$2');
}

/** Colunas verticais em HTML/CSS (uma série, azul), com eixo Y em valores redondos. */
export function columns(bars: Bar[], opt: ColOptions = {}): string {
  if (!bars.length) return '<div class="empty-chart">Sem dados para mostrar.</div>';
  const H = opt.height ?? 180;
  const peak = Math.max(100, ...bars.map((b) => b.value));
  const step = niceStep(peak);
  const yMax = Math.ceil(peak / step) * step;
  const ticks: string[] = [];
  for (let t = 0; t <= yMax + 0.5; t += step) {
    const bottom = (t / yMax) * 100;
    ticks.push(`<div class="tick${t === 0 ? ' base' : ''}" style="bottom:${bottom.toFixed(2)}%"><span>${compact(t)}</span></div>`);
  }
  // rótulos curtos; no celular (menos espaço) o CSS esconde os ímpares quando há muitas colunas
  const every = opt.every ?? Math.max(1, Math.ceil(bars.length / 12));
  const active = opt.active !== undefined && opt.active >= 0 && opt.active < bars.length ? opt.active : undefined;
  const labelIdx = active ?? bars.findIndex((b) => b.value === peak);
  const withValue = bars.filter((b) => b.value > 0);
  const mean = opt.mean && withValue.length > 1 ? withValue.reduce((s, b) => s + b.value, 0) / withValue.length : undefined;
  const cols = bars.map((b, i) => {
    const label = shortMonth(opt.labelFn ? opt.labelFn(b) : b.label);
    const tip = opt.tipFn ? opt.tipFn(b) : `${label}\n${brl(b.value)}`;
    const h = Math.max(0, (b.value / yMax) * 100);
    // o último mês ganha rótulo só se não ficar colado no anterior
    const showLabel = i === active || i % every === 0 || (i === bars.length - 1 && i % every > every / 2);
    const cls = active === undefined ? '' : i === active ? ' on' : ' off';
    return `<div class="col${cls}${i % 2 ? ' odd' : ''}" data-tip="${esc(tip)}">
      <div class="col-plot">${i === labelIdx && b.value > 0 ? `<span class="vlabel num" style="bottom:${h.toFixed(2)}%">${compact(b.value)}</span>` : ''}${b.value > 0 ? `<span class="colbar" style="height:${h.toFixed(2)}%"></span>` : ''}</div>
      <div class="xlabel">${showLabel ? esc(label) : ''}</div>
    </div>`;
  });
  const meanLine = mean !== undefined ? `<div class="mean-line" style="bottom:${((mean / yMax) * 100).toFixed(2)}%"><span>média ${compact(mean)}</span></div>` : '';
  return `<div class="colchart${bars.length > 8 ? ' many' : ''}" style="--plot-h:${H}px" role="img" aria-label="Gráfico de colunas"><div class="ticks">${ticks.join('')}${meanLine}</div><div class="cols">${cols.join('')}</div></div>`;
}

export interface StackPart {
  value: number;
  name: string;
  /** classe de cor: s1 (sólida), s2 (clara), s3 (estimada/hachurada) */
  cls: 's1' | 's2' | 's3';
  /** cor fixa da série (sobrepõe a classe) */
  color?: string;
}

export interface StackCol {
  label: string;
  parts: StackPart[];
  tip?: string;
}

/** Colunas empilhadas (HTML/CSS) com legenda; o total aparece em cima de cada coluna. */
export function stackedColumns(cols: StackCol[], opt: { height?: number; line?: { value: number; name: string } } = {}): string {
  if (!cols.length) return '<div class="empty-chart">Sem dados para mostrar.</div>';
  const H = opt.height ?? 180;
  const totals = cols.map((c) => c.parts.reduce((s, p) => s + Math.max(0, p.value), 0));
  // a linha de referência (renda, meta) só entra na escala se não achatar as colunas; senão vira uma seta no topo
  const barsPeak = Math.max(100, ...totals);
  const lineIn = !!opt.line && opt.line.value > 0 && opt.line.value <= barsPeak * 1.8;
  const peak = Math.max(barsPeak, lineIn ? opt.line!.value : 0);
  const step = niceStep(peak);
  const yMax = Math.ceil(peak / step) * step;
  const ticks: string[] = [];
  if (opt.line && opt.line.value > 0)
    ticks.push(
      lineIn
        ? `<div class="mean-line ref" style="bottom:${((opt.line.value / yMax) * 100).toFixed(2)}%"><span>${esc(opt.line.name)} ${compact(opt.line.value)}</span></div>`
        : '',
    );
  const above = opt.line && opt.line.value > 0 && !lineIn ? `<div class="ref-above"><span>↑ ${esc(opt.line.name)}: <b class="num">${brl(opt.line.value)}</b>, bem acima das colunas</span></div>` : '';
  for (let t = 0; t <= yMax + 0.5; t += step) {
    ticks.push(`<div class="tick${t === 0 ? ' base' : ''}" style="bottom:${((t / yMax) * 100).toFixed(2)}%"><span>${compact(t)}</span></div>`);
  }
  const names = new Map<string, StackPart>();
  const html = cols.map((c, i) => {
    const segs = c.parts
      .filter((p) => p.value > 0)
      .map((p) => {
        names.set(p.name, p);
        return `<span class="seg ${p.cls}" style="height:${((p.value / yMax) * 100).toFixed(2)}%${p.color ? `;background:${p.color}` : ''}"></span>`;
      })
      .join('');
    const tip = c.tip ?? `${c.label}\n${c.parts.map((p) => `${p.name}: ${brl(p.value)}`).join('\n')}`;
    const h = (totals[i] / yMax) * 100;
    return `<div class="col${i % 2 ? ' alt' : ''}" data-tip="${esc(tip)}">
      <div class="col-plot">${totals[i] > 0 ? `<span class="vlabel num" style="bottom:${h.toFixed(2)}%">${compact(totals[i])}</span>` : ''}<span class="stack-bar">${segs}</span></div>
      <div class="xlabel">${esc(shortMonth(c.label))}</div>
    </div>`;
  });
  const legend = [...names.entries()].map(([n, p]) => `<span class="lg"><span class="sw ${p.cls}"${p.color ? ` style="background:${p.color}"` : ''}></span>${esc(n)}</span>`).join('') + (lineIn ? `<span class="lg"><span class="sw line-sw"></span>${esc(opt.line!.name)}</span>` : '');
  return `${above}<div class="colchart stacked" style="--plot-h:${H}px" role="img" aria-label="Gráfico de colunas empilhadas"><div class="ticks">${ticks.join('')}</div><div class="cols">${html.join('')}</div></div><div class="legend">${legend}</div>`;
}

// ---------------------------------------------------------------------------
// Cores fixas por área: a área tem sempre a mesma cor em todo o app (segue a área, não a posição no gráfico).
// Paleta validada (light e dark) na ordem Investimento → Casa → Lazer → Despesas aleatórias.
// ---------------------------------------------------------------------------
// Despesas aleatórias (id 'outros') tem cor fixa (violeta); as outras áreas seguem os slots na ordem.
const AREA_SLOTS = [1, 2, 3, 4, 5, 8];
const TEXTURES = ['45deg', '135deg', '90deg', '0deg'];
export function areaColor(areas: { id: string }[], id: string): string {
  if (id === 'guardar') return 'var(--c6)';
  if (id === 'outros') return 'var(--c7)';
  if (id === 'sem-destino') return 'var(--c-none)';
  const i = areas.filter((a) => a.id !== 'outros').findIndex((a) => a.id === id);
  if (i >= 0 && i < AREA_SLOTS.length) return `var(--c${AREA_SLOTS[i]})`;
  // da 8ª área em diante: textura (listras em ângulos diferentes) para não virar o mesmo cinza
  const k = i - AREA_SLOTS.length;
  if (i >= 0 && k < TEXTURES.length) return `repeating-linear-gradient(${TEXTURES[k]}, var(--c-tex) 0 3px, var(--c-tex-2) 3px 6px)`;
  return 'var(--c-none)';
}

export interface LegendItem {
  name: string;
  color: string;
}
export function legend(items: LegendItem[]): string {
  return `<div class="legend">${items.map((i) => `<span class="lg"><span class="sw" style="background:${i.color}"></span>${esc(i.name)}</span>`).join('')}</div>`;
}

export interface PersonBarPart {
  name: string;
  value: number;
  color: string;
  tip?: string;
}
export interface PersonBar {
  label: string;
  sub?: string;
  parts: PersonBarPart[];
}

/**
 * Uma barra por pessoa, com o comprimento proporcional à renda dela (a maior renda ocupa a linha toda)
 * e um pedaço por área. Pedaços largos mostram o valor; todos têm o valor na dica.
 */
export function personBars(rows: PersonBar[], items: LegendItem[]): string {
  const totals = rows.map((r) => r.parts.reduce((s, p) => s + Math.max(0, p.value), 0));
  const peak = Math.max(1, ...totals);
  const html = rows
    .map((r, i) => {
      const segs = r.parts
        .filter((p) => p.value > 0)
        .map((p) => {
          const share = (p.value / peak) * 100;
          const tip = p.tip ?? `${r.label} · ${p.name}\n${brl(p.value)} · ${pct(p.value, totals[i])} da renda`;
          return `<span class="pb-seg" style="flex:${p.value} 1 0;background:${p.color}" data-tip="${esc(tip)}">${share >= 16 ? `<span class="pb-val num">R$ ${compact(p.value)}</span>` : ''}</span>`;
        })
        .join('');
      const vals = r.parts
        .filter((p) => p.value > 0)
        .map((p) => `<span class="pb-item"><span class="dot" style="background:${p.color}"></span>${esc(p.name)} <b class="num">${brl(p.value)}</b></span>`)
        .join('');
      return `<div class="pb-row"><div class="pb-head"><b>${esc(r.label)}</b>${r.sub ? `<span class="muted small num">${esc(r.sub)}</span>` : ''}</div>
        <div class="pb-track"><div class="pb-bar" style="width:${((totals[i] / peak) * 100).toFixed(2)}%">${segs}</div></div>
        <div class="pb-items small">${vals}</div></div>`;
    })
    .join('');
  return `<div class="pbars" role="img" aria-label="Quanto cada pessoa põe em cada área">${legend(items)}${html}</div>`;
}

export interface TargetBar {
  label: string;
  value: number;
  target: number;
  color: string;
  tip?: string;
  action?: string;
  key?: string;
}

/** Gasto × meta por área: barra do gasto na cor da área, risco na meta, texto com a diferença (nunca só cor). */
export function targetBars(rows: TargetBar[]): string {
  const list = rows.filter((r) => r.value > 0 || r.target > 0);
  if (!list.length) return '<div class="empty-chart">Sem dados para mostrar.</div>';
  const peak = Math.max(1, ...list.map((r) => Math.max(r.value, r.target)));
  return `<div class="tbars">${list
    .map((r) => {
      const w = (r.value / peak) * 100;
      const t = (r.target / peak) * 100;
      const over = r.target > 0 && r.value > r.target;
      const diff = r.target
        ? over
          ? `<span class="lvl-text lvl-bad">${brl(r.value - r.target)} acima</span>`
          : `<span class="muted">${brl(r.target - r.value)} livre</span>`
        : '<span class="muted">sem meta</span>';
      const tip = r.tip ?? `${r.label}\nGasto ${brl(r.value)}${r.target ? `\nMeta ${brl(r.target)} (${pct(r.value, r.target)} usado)` : ''}`;
      const tag = r.action ? 'button' : 'div';
      const attrs = r.action ? ` type="button" data-action="${r.action}" data-value="${esc(r.key ?? r.label)}"` : '';
      return `<${tag} class="tbar"${attrs} data-tip="${esc(tip)}">
        <span class="lbl"><span class="dot" style="background:${r.color}"></span>${esc(r.label)}</span>
        <span class="track">${r.value > 0 ? `<span class="fill" style="width:${Math.max(0.6, w).toFixed(2)}%;background:${r.color}"></span>` : ''}${r.target ? `<span class="goal-tick" style="left:${t.toFixed(2)}%" title="meta"></span>` : ''}</span>
        <span class="val num">${brl(r.value)}<small>${r.target ? `de ${brl(r.target)}` : ''}</small></span>
        <span class="diff small">${diff}</span>
      </${tag}>`;
    })
    .join('')}</div><div class="legend"><span class="lg"><span class="sw tick-sw"></span>meta da área</span></div>`;
}
