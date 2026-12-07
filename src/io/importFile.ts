import type { Statement } from '../core/types.ts';
import { groupRows } from '../core/lines.ts';
import { ParseError, parsePdfLines } from '../core/pdfParse.ts';
import { decodeText, parseCsvBytes } from '../core/tabular.ts';
import { isOfx, parseOfxText } from '../core/ofx.ts';
import { extractItems, type PdfJsLike } from './pdfText.ts';
import { readSpreadsheet } from './sheet.ts';

export type FileKind = 'pdf' | 'csv' | 'ofx' | 'sheet';

export function detectKind(bytes: Uint8Array, name: string): FileKind | null {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'pdf'; // %PDF
  if (ext === 'pdf') return 'pdf';
  if (['xls', 'xlsx', 'ods', 'xlsm'].includes(ext)) return 'sheet';
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return 'sheet'; // zip (xlsx/ods)
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) return 'sheet'; // xls antigo
  if (['ofx', 'qfx'].includes(ext)) return 'ofx';
  if (['csv', 'txt', 'tsv'].includes(ext)) return 'csv';
  return null;
}

/** Converte os bytes de um arquivo em um Statement. */
export async function importBytes(bytes: Uint8Array, name: string, pdfjs: PdfJsLike): Promise<Statement> {
  const kind = detectKind(bytes, name);
  if (kind === 'pdf') {
    let items;
    try {
      items = await extractItems(pdfjs, bytes.slice());
    } catch (e) {
      const msg = (e as Error)?.name === 'PasswordException' ? 'O PDF está protegido por senha. Remova a senha e tente de novo.' : `Não consegui abrir o PDF (${(e as Error).message}).`;
      throw new ParseError(msg);
    }
    const rows = groupRows(items);
    return parsePdfLines(rows.map((r) => r.text), name, rows);
  }
  if (kind === 'sheet') return readSpreadsheet(bytes, name);
  if (kind === 'ofx') return parseOfxText(decodeText(bytes), name);
  if (kind === 'csv') {
    const text = decodeText(bytes);
    return isOfx(text) ? parseOfxText(text, name) : parseCsvBytes(bytes, name);
  }
  throw new ParseError(`Formato não suportado: ${name}. Use PDF, OFX, CSV, XLS ou XLSX.`);
}
