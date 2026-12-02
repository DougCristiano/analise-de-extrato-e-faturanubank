const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const NUM = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** centavos -> "R$ 1.234,56" (com espaço normal, para facilitar testes e CSV) */
export function brl(cents: number): string {
  return BRL.format(cents / 100).replace(/ /g, ' ').replace('-R$', '−R$');
}

/** centavos -> "1234,56" (para CSV com vírgula decimal) */
export function decimalBR(cents: number): string {
  return NUM.format(cents / 100).replace(/\./g, '');
}

export function pct(part: number, total: number, digits = 0): string {
  if (!total) return '0%';
  return (Math.round((part / total) * 100 * 10 ** digits) / 10 ** digits).toLocaleString('pt-BR') + '%';
}

/** "2026-11" -> "nov/2026" */
export function monthLabel(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return `${MONTHS_SHORT[m - 1]}/${y}`;
}

/** "2026-11-30" -> "30/11/2026" */
export function dateBR(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/** "2026-11-30" -> "30 nov" */
export function dateShort(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${d} ${MONTHS_SHORT[+m - 1]}`;
}

/** plural simples: plural(1, 'lançamento') -> "1 lançamento" */
export function plural(n: number, singular: string, pluralForm = singular + 's'): string {
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? singular : pluralForm}`;
}
