// Dias úteis (bancários) no Brasil: sem sábado, domingo e feriados nacionais
// (incluindo Carnaval, Sexta-feira Santa e Corpus Christi, quando os bancos não abrem).
// Feriados estaduais e municipais não entram: a data pode variar um dia em algumas cidades.

/** Regra do dia: "util" = N-ésimo dia útil (N = day); "ultimo" = último dia útil do mês. Sem regra = dia fixo. */
export type DayRule = 'util' | 'ultimo';

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

function easter(y: number): Date {
  // algoritmo de Meeus/Jones/Butcher
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(y, month - 1, day));
}

const cache = new Map<number, Set<string>>();

/** Feriados nacionais (dias sem expediente bancário) do ano, como AAAA-MM-DD. */
export function holidays(y: number): Set<string> {
  const hit = cache.get(y);
  if (hit) return hit;
  const fixed = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '12-25'];
  if (y >= 2024) fixed.push('11-20'); // Consciência Negra, feriado nacional desde 2024
  fixed.push('12-31'); // último dia do ano: bancos sem expediente ao público
  const set = new Set(fixed.map((md) => `${y}-${md}`));
  const e = easter(y).getTime();
  const DAY = 86_400_000;
  for (const off of [-48, -47, -2, 60]) set.add(iso(new Date(e + off * DAY))); // Carnaval (seg e ter), Sexta Santa, Corpus Christi
  cache.set(y, set);
  return set;
}

export function isBusinessDay(date: string): boolean {
  const d = new Date(`${date}T12:00:00Z`);
  const wd = d.getUTCDay();
  return wd !== 0 && wd !== 6 && !holidays(d.getUTCFullYear()).has(date);
}

function shift(date: string, days: number): string {
  return iso(new Date(new Date(`${date}T12:00:00Z`).getTime() + days * 86_400_000));
}

/** O próprio dia, se for útil; senão o próximo dia útil (boleto que vence no fim de semana pode ser pago depois). */
export function nextBusinessDay(date: string): string {
  let d = date;
  while (!isBusinessDay(d)) d = shift(d, 1);
  return d;
}

const lastDayOf = (period: string) => new Date(Date.UTC(+period.slice(0, 4), +period.slice(5, 7), 0)).getUTCDate();

/** N-ésimo dia útil do mês (AAAA-MM). */
export function nthBusinessDay(period: string, n: number): string {
  let d = `${period}-01`;
  let count = 0;
  for (;;) {
    if (isBusinessDay(d)) count++;
    if (count >= n || d.slice(0, 7) !== period) return d;
    d = shift(d, 1);
  }
}

/** Último dia útil do mês (AAAA-MM). */
export function lastBusinessDay(period: string): string {
  let d = `${period}-${pad(lastDayOf(period))}`;
  while (!isBusinessDay(d)) d = shift(d, -1);
  return d;
}

/**
 * Data esperada no mês: dia fixo (limitado ao fim do mês), N-ésimo dia útil ou último dia útil.
 * `roll`: dia fixo que cai em fim de semana ou feriado vai para o próximo dia útil (vencimento de conta).
 */
export function expectedDate(period: string, day: number | undefined, rule?: DayRule, roll = false): string | undefined {
  if (rule === 'ultimo') return lastBusinessDay(period);
  if (rule === 'util') return nthBusinessDay(period, Math.min(Math.max(day ?? 5, 1), 23));
  if (!day) return undefined;
  const fixed = `${period}-${pad(Math.min(day, lastDayOf(period)))}`;
  return roll ? nextBusinessDay(fixed) : fixed;
}

/** Texto curto da regra: "dia 5", "5º dia útil", "último dia útil". */
export function whenLabel(day: number | undefined, rule?: DayRule): string {
  if (rule === 'ultimo') return 'último dia útil';
  if (rule === 'util') return `${day ?? 5}º dia útil`;
  return day ? `dia ${day}` : '';
}

/** Valor do seletor "quando": "d5", "u5", "ult" ou "" (sem dia). */
export function whenValue(day: number | undefined, rule?: DayRule): string {
  if (rule === 'ultimo') return 'ult';
  if (rule === 'util') return `u${day ?? 5}`;
  return day ? `d${day}` : '';
}

export function parseWhen(v: string): { day?: number; dayRule?: DayRule } {
  if (v === 'ult') return { dayRule: 'ultimo' };
  const m = /^([du])(\d{1,2})$/.exec(v);
  if (!m) return {};
  const n = Number(m[2]);
  if (m[1] === 'u') return n >= 1 && n <= 10 ? { day: n, dayRule: 'util' } : {};
  return n >= 1 && n <= 31 ? { day: n } : {};
}
