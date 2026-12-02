// Mostra as linhas que o parser enxerga num PDF (útil para ajustar o layout de um banco).
// Uso: node --experimental-strip-types tests/linhas.ts arquivo.pdf [--anonimizar]
// Com --anonimizar, letras de descrições viram "x" e dígitos de valores/cartões viram "9",
// preservando a estrutura (datas, R$, sinais, palavras-chave como TRANSAÇÕES, Pagamentos, Total).
import { readFileSync } from 'node:fs';
import { groupLines } from '../src/core/lines.ts';
import { extractItems } from '../src/io/pdfText.ts';
import { nodePdfjs } from './run.ts';

const KEEP = /^(data|resumo|atual|m[ií]nimo|limite|movimenta[cç][oõ]es|transa[cç][oõ]es|pagamentos?|total|fatura|anterior|recebido|compras|de|todos|os|cart[oõ]es|outros|lan[cç]amentos|a|pagar|valor|emiss[aã]o|e|envio|vencimento|saldo|inicial|final|entradas|sa[ií]das|do|dia|per[ií]odo|rendimento|l[ií]quido|parcela|estorno|iof|juros|pix|transfer[eê]ncia|enviada|recebida|pelo|compra|no|d[eé]bito|r\$|-r\$|−r\$|jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)$/i;

function anon(line: string): string {
  return line
    .split(' ')
    .map((w, i, arr) => {
      if (KEEP.test(w.replace(/[:.,;]+$/, ""))) return w;
      if (/^\d{1,2}$/.test(w) && i === 0) return w; // dia
      if (/^\d{4}$/.test(w) && /^(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)$/i.test(arr[i - 1] ?? '')) return w; // ano
      if (/\d/.test(w)) return w.replace(/\d/g, '9');
      return w.replace(/[A-Za-zÀ-ÿ]/g, 'x');
    })
    .join(' ');
}

const file = process.argv[2];
if (!file) {
  console.error('Uso: node --experimental-strip-types tests/linhas.ts arquivo.pdf [--anonimizar]');
  process.exit(2);
}
const items = await extractItems(await nodePdfjs(), new Uint8Array(readFileSync(file)));
const lines = groupLines(items);
const doAnon = process.argv.includes('--anonimizar');
for (const l of lines) console.log(doAnon ? anon(l) : l);
