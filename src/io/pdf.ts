// pdf.js na thread principal: o worker é importado e registrado em globalThis.pdfjsWorker,
// assim o pdf.js usa o "fake worker" sem buscar arquivo externo (funciona offline e no HTML único).
import * as pdfjsLib from 'pdfjs-dist';
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs';
import type { PdfJsLike } from './pdfText.ts';

(globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = pdfjsWorker;

export const pdfjs = pdfjsLib as unknown as PdfJsLike;
