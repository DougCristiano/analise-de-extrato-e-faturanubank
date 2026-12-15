// Seletor "quando cai / vence": dia fixo (1–31), N-ésimo dia útil ou último dia útil.
import { type DayRule, whenValue } from '../core/businessday.ts';

/** `attrs`: atributos extras do <select> (classe, data-action…), já escapados. */
export function whenSelect(attrs: string, day: number | undefined, rule: DayRule | undefined, label: string, empty = 'dia'): string {
  const cur = whenValue(day, rule);
  const opt = (v: string, t: string) => `<option value="${v}"${v === cur ? ' selected' : ''}>${t}</option>`;
  const fixed = Array.from({ length: 31 }, (_, i) => opt(`d${i + 1}`, `dia ${i + 1}`)).join('');
  const util = Array.from({ length: 10 }, (_, i) => opt(`u${i + 1}`, `${i + 1}º dia útil`)).join('') + opt('ult', 'último dia útil');
  return `<select ${attrs} aria-label="${label}">${opt('', empty)}<optgroup label="Dia fixo">${fixed}</optgroup><optgroup label="Dia útil (muda todo mês)">${util}</optgroup></select>`;
}
