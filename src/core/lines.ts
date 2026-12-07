import type { TextItem } from './types.ts';

/**
 * Reagrupa itens de texto do PDF em linhas pela coordenada Y.
 * A tolerância é proporcional à altura da fonte: data e descrição podem vir
 * desalinhadas em 1px. Dentro da linha, ordena por X.
 */
export function groupLines(items: TextItem[]): string[] {
  return groupRows(items).map((r) => r.text);
}

/** Um bloco de texto contínuo dentro da linha (uma "célula" da tabela). */
export interface Cell {
  x: number;
  /** fim do bloco (x + largura), quando o PDF informa */
  end?: number;
  /** vão desde o bloco anterior da linha */
  gap?: number;
  text: string;
}

export interface Row {
  page: number;
  y: number;
  text: string;
  /** pedaços separados por um vão grande (colunas da tabela) */
  cells: Cell[];
}

/** Como `groupLines`, mas guarda a página e as colunas de cada linha. */
export function groupRows(items: TextItem[]): Row[] {
  const out: Row[] = [];
  const pages = new Map<number, TextItem[]>();
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const list = pages.get(it.page) ?? [];
    list.push(it);
    pages.set(it.page, list);
  }
  const pageNums = [...pages.keys()].sort((a, b) => a - b);
  for (const p of pageNums) {
    const list = pages.get(p)!.slice().sort((a, b) => b.y - a.y || a.x - b.x);
    const rows: { y: number; h: number; items: TextItem[] }[] = [];
    for (const it of list) {
      const h = it.h > 0 ? it.h : 8;
      let row: (typeof rows)[number] | undefined;
      // procura uma linha existente próxima (as mais recentes ficam no fim)
      for (let i = rows.length - 1; i >= 0 && i >= rows.length - 4; i--) {
        const r = rows[i];
        const tol = Math.max(1.5, Math.min(h, r.h) * 0.45);
        if (Math.abs(r.y - it.y) <= tol) {
          row = r;
          break;
        }
      }
      if (row) {
        row.items.push(it);
        row.h = Math.max(row.h, h);
      } else {
        rows.push({ y: it.y, h, items: [it] });
      }
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.items.sort((a, b) => a.x - b.x);
      let line = '';
      let lastEnd: number | null = null;
      const cells: Cell[] = [];
      for (const it of r.items) {
        const h = it.h || 8;
        const gap = lastEnd === null ? null : it.x - lastEnd;
        if (line) {
          const needSpace = gap === null || gap > 0.15 * h;
          if (needSpace && !/\s$/.test(line) && !/^\s/.test(it.str)) line += ' ';
        }
        line += it.str;
        // cada bloco de texto do PDF vira uma célula (só junta pedaços colados)
        const cell = cells[cells.length - 1];
        const end = it.w !== undefined && it.w > 0 ? it.x + it.w : undefined;
        if (!cell || gap === null || gap > 0.1 * h) cells.push({ x: it.x, end, gap: gap ?? undefined, text: it.str });
        else {
          cell.text += it.str;
          cell.end = end;
        }
        lastEnd = end ?? null;
      }
      const clean = line.replace(/\s+/g, ' ').trim();
      if (clean) {
        out.push({
          page: p,
          y: r.y,
          text: clean,
          cells: cells.map((c) => ({ ...c, text: c.text.replace(/\s+/g, ' ').trim() })).filter((c) => c.text),
        });
      }
    }
  }
  return out;
}
