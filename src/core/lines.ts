import type { TextItem } from './types.ts';

/**
 * Reagrupa itens de texto do PDF em linhas pela coordenada Y.
 * A tolerância é proporcional à altura da fonte: data e descrição podem vir
 * desalinhadas em 1px. Dentro da linha, ordena por X.
 */
export function groupLines(items: TextItem[]): string[] {
  const out: string[] = [];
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
      for (const it of r.items) {
        if (line) {
          const h = it.h || 8;
          const needSpace = lastEnd === null || it.x - lastEnd > 0.15 * h;
          if (needSpace && !/\s$/.test(line) && !/^\s/.test(it.str)) line += ' ';
        }
        line += it.str;
        lastEnd = it.w !== undefined && it.w > 0 ? it.x + it.w : null;
      }
      const clean = line.replace(/\s+/g, ' ').trim();
      if (clean) out.push(clean);
    }
  }
  return out;
}
