import * as XLSX from 'xlsx';
import type { Statement } from '../core/types.ts';
import { parseRows, type Cell } from '../core/tabular.ts';
import { ParseError } from '../core/pdfParse.ts';

/** Lê XLS/XLSX/ODS com SheetJS e escolhe a aba com mais linhas reconhecíveis. */
export function readSpreadsheet(bytes: Uint8Array, fileName: string): Statement {
  const wb = XLSX.read(bytes, { type: 'array', cellDates: true, dense: true });
  let lastError: unknown = null;
  let best: Statement | null = null;
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: null, blankrows: false });
    try {
      const st = parseRows(rows, { fileName, source: 'planilha' });
      if (!best || st.txs.length > best.txs.length) best = st;
    } catch (e) {
      lastError = e;
    }
  }
  if (best) return best;
  throw lastError instanceof Error ? lastError : new ParseError('Nenhuma aba da planilha tinha transações reconhecíveis.');
}
