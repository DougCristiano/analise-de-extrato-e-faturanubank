import type { TextItem } from '../core/types.ts';

/** Interface mínima do pdf.js usada aqui (browser ou Node). */
export interface PdfJsLike {
  getDocument(src: { data: Uint8Array; isEvalSupported?: boolean; useSystemFonts?: boolean; disableFontFace?: boolean; verbosity?: number }): {
    promise: Promise<{
      numPages: number;
      getPage(n: number): Promise<{
        getTextContent(): Promise<{ items: unknown[] }>;
        cleanup?(): void;
      }>;
      destroy(): Promise<void>;
    }>;
  };
}

interface RawItem {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
}

/** Extrai os itens de texto com coordenadas de todas as páginas. */
export async function extractItems(pdfjs: PdfJsLike, data: Uint8Array): Promise<TextItem[]> {
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  const out: TextItem[] = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      for (const it of content.items as RawItem[]) {
        if (typeof it.str !== 'string' || !it.transform) continue;
        const [a, b, , d, e, f] = it.transform;
        const h = it.height || Math.hypot(b, d) || Math.abs(a) || 8;
        out.push({ str: it.str, x: e, y: f, h, w: it.width, page: p });
      }
      page.cleanup?.();
    }
  } finally {
    await doc.destroy();
  }
  return out;
}
