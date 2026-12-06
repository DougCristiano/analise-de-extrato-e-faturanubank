// Monta o texto que vai para o Claude, em três níveis de detalhe, e o mapa local de
// pseudônimos ([Loja 3], [Pessoa 1]…) para mostrar os nomes reais na resposta.
// Nada aqui faz rede: só gera texto. Quem envia é a interface, depois de o usuário ver o conteúdo.
import type { AppData, Rule } from './types.ts';
import type { TxView } from './analysis.ts';
import { INCOME_CAT, looksLikePerson, parseRules, PEOPLE } from './categories.ts';
import { knownSubscription } from './subscriptions.ts';
import { baseline, hasPeriod, monthPeriods, monthView } from './month.ts';
import { budgetStatus } from './budgets.ts';
import { projection } from './projection.ts';
import { anomalies } from './anomalies.ts';
import { goalStatus } from './goals.ts';
import { addMonths, merchantKey } from './text.ts';
import { brl, dateBR, monthLabel, pct } from './format.ts';

export type PrivacyLevel = 'resumo' | 'anonimo' | 'completo';

export const LEVEL_INFO: Record<PrivacyLevel, { label: string; desc: string }> = {
  resumo: {
    label: 'Só resumos',
    desc: 'Totais por categoria, orçamentos, histórico mensal, parcelas, assinaturas e projeção. Nenhum lançamento individual, nenhum nome de loja ou pessoa (só serviços conhecidos, como Netflix).',
  },
  anonimo: {
    label: 'Detalhado anônimo',
    desc: 'Resumos + cada lançamento do mês com data, valor e categoria. Lojas viram [Loja 1], [Loja 2]…, pessoas viram [Pessoa 1]…; só este computador sabe quem é quem e troca de volta na resposta.',
  },
  completo: {
    label: 'Completo (pessoas mascaradas)',
    desc: 'Como o anônimo, mas com o nome real das lojas — melhor para entender hábitos. Pessoas (Pix, maquininha) e portadores continuam mascarados; números de documento e conta são removidos.',
  },
};

export type PseudoKind = 'Loja' | 'Pessoa' | 'Portador' | 'Serviço' | 'Meta' | 'Membro';

/** Pseudônimos estáveis dentro de uma conversa; o mapa nunca sai do computador. */
export class Pseudonyms {
  private byKey = new Map<string, string>();
  private realOf = new Map<string, string>();
  private count: Record<PseudoKind, number> = { Loja: 0, Pessoa: 0, Portador: 0, Serviço: 0, Meta: 0, Membro: 0 };

  token(kind: PseudoKind, key: string, real: string): string {
    const k = `${kind}:${key}`;
    let t = this.byKey.get(k);
    if (!t) {
      t = `[${kind} ${++this.count[kind]}]`;
      this.byKey.set(k, t);
      this.realOf.set(t, real);
    }
    return t;
  }

  get size(): number {
    return this.realOf.size;
  }

  real(token: string): string | undefined {
    return this.realOf.get(token);
  }

  /** Divide um texto em pedaços normais e pseudônimos conhecidos (com o nome real). */
  split(text: string): { text: string; real?: string }[] {
    const out: { text: string; real?: string }[] = [];
    let last = 0;
    for (const m of text.matchAll(/\[(Loja|Pessoa|Portador|Serviço|Meta|Membro) \d+\]/g)) {
      const real = this.realOf.get(m[0]);
      if (!real) continue;
      if (m.index! > last) out.push({ text: text.slice(last, m.index) });
      out.push({ text: m[0], real });
      last = m.index! + m[0].length;
    }
    if (last < text.length) out.push({ text: text.slice(last) });
    return out;
  }

  reveal(text: string): string {
    return this.split(text)
      .map((p) => p.real ?? p.text)
      .join('');
  }
}

/** Remove sequências que parecem documento, conta ou telefone. */
export function stripNumbers(s: string): string {
  return s
    .replace(/[•*]+[\d.\-•*]*/g, ' ')
    .replace(/\d[\d.\-/]{3,}\d/g, ' ')
    .replace(/\b(ag[eê]ncia|conta|cpf|cnpj)\b[:\s]*\S*/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/-(\s*-)+/g, '-')
    .replace(/\s+-\s*$/, '')
    .trim();
}

export interface ContextResult {
  text: string;
  pseudonyms: Pseudonyms;
  level: PrivacyLevel;
  period: string;
  /** estimativa grosseira de tokens (português ≈ 3,5 caracteres por token) */
  approxTokens: number;
}

const isPerson = (t: TxView) => t.category === PEOPLE || looksLikePerson(t.desc);

export function buildContext(
  data: AppData,
  period: string,
  level: PrivacyLevel,
  pseudo = new Pseudonyms(),
  rules: Rule[] = parseRules(data.rulesText).rules,
): ContextResult {
  const m = monthView(data, period, rules);
  const base = baseline(data, period, 3, rules);
  const prevP = addMonths(period, -1);
  const prev = hasPeriod(data, prevP) ? monthView(data, prevP, rules) : undefined;
  const budgets = data.budgets ?? {};
  const bs = budgetStatus(budgets, m.byCategory, base.byCategory);
  const proj = projection(data, period, 6, rules);
  const anom = anomalies(data, period, rules);

  // Nome que pode ser mostrado ao Claude para um estabelecimento/serviço
  const merchant = (key: string, desc: string, person: boolean): string => {
    if (person) return pseudo.token('Pessoa', key, desc);
    const known = knownSubscription(desc);
    if (level === 'completo') return stripNumbers(desc) || pseudo.token('Loja', key, desc);
    if (known) return known.name;
    return pseudo.token(level === 'resumo' ? 'Serviço' : 'Loja', key, desc);
  };
  const holderNames = new Map<string, string>();
  const holder = (h?: string) => {
    if (!h) return '';
    if (!holderNames.has(h)) holderNames.set(h, pseudo.token('Portador', h, h));
    return holderNames.get(h)!;
  };

  const L: string[] = [];
  L.push('# Dados financeiros do usuário (gerados localmente pelo app Raio-X da Fatura)');
  L.push(`Nível de detalhe: ${LEVEL_INFO[level].label}.`);
  L.push(
    `Mês de referência: ${monthLabel(period)}. Documentos: ${m.docs.map((a) => (a.st.source === 'manual' ? 'lançamentos digitados à mão' : a.st.kind === 'fatura' ? `fatura do cartão (${monthLabel(a.st.period)})` : `extrato da conta (${a.st.startDate ? dateBR(a.st.startDate) : '?'} a ${a.st.endDate ? dateBR(a.st.endDate) : '?'})`)).join(' + ')}.`,
  );
  L.push('Convenções: valores em reais. Gasto = compras + encargos − estornos. Pagamento da fatura do cartão e aplicações/resgates não são gasto (as compras do cartão já estão na fatura). Nomes entre colchetes, como [Loja 3] ou [Pessoa 1], são pseudônimos.');
  L.push('');
  L.push(`## Resumo de ${monthLabel(period)}`);
  L.push(`- Gasto total: ${brl(m.spend)}`);
  if (m.docs.some((d) => d.st.kind === 'extrato')) L.push(`- Entradas na conta: ${brl(m.income)} (sobra ${brl(m.income - m.spend)} depois dos gastos)`);
  if (prev) L.push(`- Mês anterior (${monthLabel(prevP)}): ${brl(prev.spend)}`);
  if (base.periods.length) L.push(`- Média de ${base.periods.length} mês(es) anterior(es): ${brl(base.spend)}`);
  L.push(`- Parcelas neste mês: ${brl(m.instTotal)}; parcelas futuras já comprometidas: ${brl(m.futureInst)}`);
  L.push(`- Assinaturas: ${brl(m.subsMonthly)}/mês`);
  if (m.shared) L.push(`- Gastos divididos com outras pessoas: ${brl(m.shared)} são a parte delas e já foram descontados do gasto acima`);
  if (m.unclassified) L.push(`- Lançamentos sem categoria ("A classificar"): ${m.unclassified}`);
  L.push('');
  L.push('## Gasto por categoria');
  L.push('categoria | neste mês | média anterior | orçamento (uso)');
  for (const b of m.byCategory) {
    if (b.label === INCOME_CAT) continue;
    const avg = base.byCategory.get(b.label);
    const lim = budgets[b.label];
    L.push(`${b.label} | ${brl(b.value)} (${b.count} lanç.) | ${avg ? brl(avg) : '—'} | ${lim ? `${brl(lim)} (${pct(Math.max(0, b.value), lim)})` : '—'}`);
  }
  const budgetOnly = bs.rows.filter((r) => !m.byCategory.some((b) => b.label === r.category));
  for (const r of budgetOnly) L.push(`${r.category} | R$ 0,00 | ${r.avg ? brl(r.avg) : '—'} | ${brl(r.limit)} (0%)`);
  L.push('');

  const periods = monthPeriods(data).filter((p) => p <= period).slice(0, 6).reverse();
  if (periods.length > 1) {
    L.push('## Histórico mensal');
    for (const p of periods) {
      const v = p === period ? m : monthView(data, p, rules);
      const top = v.byCategory.filter((b) => b.label !== INCOME_CAT).slice(0, 4).map((b) => `${b.label} ${brl(b.value)}`).join(', ');
      L.push(`- ${monthLabel(p)}: gasto ${brl(v.spend)}${v.income ? `, entradas ${brl(v.income)}` : ''}; maiores: ${top}`);
    }
    L.push('');
  }

  const subs = m.docs.flatMap((a) => a.subscriptions);
  if (subs.length) {
    L.push('## Assinaturas detectadas');
    for (const s of subs) {
      const tx = m.docs.flatMap((a) => a.txs).find((t) => t.key === s.key);
      L.push(`- ${merchant(s.key, s.desc, false)}${tx ? ` (${tx.category})` : ''}: ${brl(s.value)}${s.count > 1 ? `, cobrada ${s.count}× no mês` : ''}`);
    }
    L.push('');
  }

  const insts = m.docs.flatMap((a) => a.installments);
  if (insts.length) {
    L.push('## Compras parceladas em andamento');
    if (level === 'resumo') {
      const byCat = new Map<string, { n: number; v: number; rest: number }>();
      for (const i of insts) {
        const c = byCat.get(i.tx.category) ?? { n: 0, v: 0, rest: 0 };
        c.n++;
        c.v += i.value;
        c.rest += i.remaining;
        byCat.set(i.tx.category, c);
      }
      for (const [c, x] of byCat) L.push(`- ${c}: ${x.n} compra(s), ${brl(x.v)}/mês, faltam ${brl(x.rest)}`);
    } else {
      for (const i of insts) {
        L.push(`- ${merchant(i.tx.key, i.tx.desc, isPerson(i.tx))} (${i.tx.category}): parcela ${i.n}/${i.total} de ${brl(i.value)}, faltam ${brl(i.remaining)}, termina ${monthLabel(i.endPeriod)}`);
      }
    }
    L.push('');
  }

  L.push('## Próximos meses (projeção do app)');
  L.push('Parcelas que continuam + assinaturas + gasto variável médio (estimado).');
  for (const r of proj.rows) {
    L.push(`- ${monthLabel(r.period)}: parcelas ${brl(r.installments)}, assinaturas ${brl(r.subscriptions)}, variável ${brl(r.variable)}, total previsto ${brl(r.total)}${r.leftover !== undefined ? `, sobra prevista ${brl(r.leftover)}` : ''}`);
  }
  if (proj.income !== undefined) L.push(`Renda média usada: ${brl(proj.income)}.`);
  L.push('');

  if (m.people.length) {
    const member = (id: string, name: string) => (id ? pseudo.token('Membro', id, name) : 'sem pessoa definida');
    L.push('## Por pessoa da família');
    L.push('Cartão separado pelo portador/final do cartão; conta pelo dono do extrato. Pix entre pessoas da família não conta como gasto nem renda.');
    for (const p of m.people) {
      const top = p.byCategory.slice(0, 4).map((b) => `${b.label} ${brl(b.value)}`).join(', ');
      L.push(`- ${member(p.id, p.name)}: gasto ${brl(p.spend)}${p.income ? `, entradas ${brl(p.income)}` : ''}${p.sentInternal || p.receivedInternal ? `, mandou ${brl(p.sentInternal)} e recebeu ${brl(p.receivedInternal)} entre vocês` : ''}${top ? `; maiores: ${top}` : ''}`);
    }
    L.push('');
  }

  const goals = data.goals ?? [];
  if (goals.length) {
    L.push('## Metas de economia');
    goals.forEach((g) => {
      const st = goalStatus(g, period);
      const name = level === 'completo' ? g.name : pseudo.token('Meta', g.id, g.name);
      L.push(
        `- ${name}: alvo ${brl(g.target)}, guardado ${brl(st.saved)} (${pct(st.saved, g.target)})` +
          (g.deadline ? `, prazo ${monthLabel(g.deadline)}${st.perMonth !== undefined ? `, precisa guardar ${brl(st.perMonth)}/mês` : ''}` : ', sem prazo') +
          (st.done ? ' — concluída' : ''),
      );
    });
    L.push('');
  }

  if (level === 'completo' && m.byTag.length) {
    L.push('## Gasto por etiqueta (definidas pelo usuário)');
    for (const b of m.byTag) L.push(`- ${b.label}: ${brl(b.value)} (${b.count} lanç.)`);
    L.push('');
  }

  if (anom.length || bs.over.length || bs.warn.length) {
    L.push('## Sinais de atenção');
    for (const r of bs.over) L.push(`- ${r.category} passou do orçamento: ${brl(r.spent)} de ${brl(r.limit)}`);
    for (const r of bs.warn) L.push(`- ${r.category} perto do limite: ${brl(r.spent)} de ${brl(r.limit)}`);
    for (const a of anom) {
      let t = a.text;
      if (a.subject && a.subjectKey) t = t.split(a.subject).join(level === 'resumo' && a.kind === 'compra' ? `estabelecimento novo (${a.category})` : merchant(a.subjectKey, a.subject, false));
      L.push(`- ${t}`);
    }
    L.push('');
  }

  if (level !== 'resumo') {
    L.push(`## Lançamentos de ${monthLabel(period)}`);
    L.push('data;origem;tipo;categoria;estabelecimento;valor;parcela;assinatura;pessoa');
    for (const a of m.docs) {
      const origin = a.st.source === 'manual' ? 'manual' : a.st.kind === 'fatura' ? 'cartão' : 'conta';
      for (const t of a.txs) {
        if (t.type === 'pagamento' || t.type === 'fatura') continue;
        const person = isPerson(t) || (t.type === 'receita' && (level === 'anonimo' || looksLikePerson(t.desc)));
        L.push(
          [
            dateBR(t.date),
            origin,
            t.type,
            t.category,
            t.type === 'estorno' && t.refundOf ? merchant(merchantKey(t.refundOf), t.refundOf, person) : merchant(t.key, t.desc, person),
            brl(t.amount) + (t.note?.split ? ` (dividido; sua parte ${brl(Math.min(t.note.split.mine, t.amount))})` : ''),
            t.inst ? `${t.inst.n}/${t.inst.total}` : '',
            t.sub ? 'sim' : '',
            t.person ? pseudo.token('Membro', t.person, (data.people ?? []).find((p) => p.id === t.person)?.name ?? t.person) : holder(t.holder),
          ].join(';'),
        );
      }
    }
    L.push('');
  }

  const text = L.join('\n');
  return { text, pseudonyms: pseudo, level, period, approxTokens: Math.ceil(text.length / 3.5) };
}

export interface ClassifyItem {
  id: string;
  key: string;
  desc: string;
  /** o que será enviado (sem números de documento) */
  sent: string;
  count: number;
  amount: number;
}

/** Lojas "A classificar" do mês, uma por estabelecimento, sem pessoas e sem números. */
export function unclassifiedItems(txs: TxView[]): ClassifyItem[] {
  const map = new Map<string, ClassifyItem>();
  for (const t of txs) {
    if (t.category !== 'A classificar' || isPerson(t)) continue;
    const it = map.get(t.key) ?? { id: `i${map.size + 1}`, key: t.key, desc: t.desc, sent: stripNumbers(t.raw) || stripNumbers(t.desc), count: 0, amount: 0 };
    it.count++;
    it.amount += t.amount;
    map.set(t.key, it);
  }
  return [...map.values()].filter((i) => i.sent.length >= 2);
}
