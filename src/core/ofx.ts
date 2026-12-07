// OFX (Money/Quicken), como o Nubank exporta da conta e do cartão. É SGML: tags sem fechamento.
// Vira as mesmas linhas do CSV do Nubank e passa pelo mesmo leitor de planilhas, para o
// resultado (descrições, ids, categorias) ser igual ao do CSV/PDF do mesmo período.
import type { Statement } from './types.ts';
import { ParseError } from './pdfParse.ts';
import { parseRows } from './tabular.ts';

export function isOfx(text: string): boolean {
  return /^\s*(OFXHEADER|<\?xml[^>]*>\s*<\?OFX|<OFX>)/i.test(text) || /<OFX>/i.test(text.slice(0, 2000));
}

function tag(block: string, name: string): string | undefined {
  const m = new RegExp(`<${name}>([^<\\r\\n]*)`, 'i').exec(block);
  const v = m?.[1]?.trim();
  return v ? decodeEntities(v) : undefined;
}

function decodeEntities(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** 20261103000000[-3:BRT] -> 2026-11-03 */
function ofxDate(v: string | undefined): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(v ?? '');
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export function parseOfxText(text: string, fileName: string): Statement {
  if (!isOfx(text)) throw new ParseError('Este arquivo não parece um OFX.');
  const card = /<CCSTMTRS>|<CREDITCARDMSGSRSV1>/i.test(text);
  const blocks = text.split(/<STMTTRN>/i).slice(1).map((b) => b.split(/<\/STMTTRN>|<\/BANKTRANLIST>/i)[0]);
  const txs: { date: string; amount: string; id: string; desc: string }[] = [];
  for (const b of blocks) {
    const date = ofxDate(tag(b, 'DTPOSTED'));
    const amount = tag(b, 'TRNAMT')?.replace(',', '.');
    const desc = tag(b, 'MEMO') ?? tag(b, 'NAME');
    if (!date || !amount || !/^[+-]?\d+(\.\d+)?$/.test(amount) || !desc) continue;
    txs.push({ date, amount, id: tag(b, 'FITID') ?? '', desc });
  }
  if (!txs.length) throw new ParseError('O OFX foi lido, mas não tem movimentações.');
  const org = `${tag(text, 'ORG') ?? ''} ${tag(text, 'BANKID') ?? ''} ${tag(text, 'FID') ?? ''}`;
  const bank = /nu pagamentos|nubank|\b0?260\b/i.test(org) ? 'nubank' : undefined;
  // Mesmo formato dos CSVs do Nubank: conta = Data,Valor,Identificador,Descrição; cartão = date,title,amount
  const rows = card
    ? [['date', 'title', 'amount'], ...txs.map((t) => [t.date, t.desc, t.amount])]
    : [['Data', 'Valor', 'Identificador', 'Descrição'], ...txs.map((t) => [t.date, t.amount, t.id, t.desc])];
  const st = parseRows(rows, { fileName, source: 'ofx', bank, kind: card ? 'fatura' : 'extrato' });
  // Conta: o OFX traz o saldo no fim do período; com todas as movimentações, sai o saldo inicial.
  const bal = card ? undefined : /<LEDGERBAL>[\s\S]*?<BALAMT>\s*([+-]?\d+(?:[.,]\d+)?)/i.exec(text)?.[1];
  if (bal !== undefined) {
    const closing = Math.round(parseFloat(bal.replace(',', '.')) * 100);
    st.summary.closingBalance = closing;
    st.summary.openingBalance = closing + st.txs.reduce((s, t) => s + t.amount, 0);
  }
  return st;
}
