// Tela "Hoje": o que a pessoa abre todo dia. Quanto ainda dá para gastar, anotar um gasto,
// as contas que vencem logo e os últimos gastos. O resto (divisão, análise, ajustes) fica a um toque.
import type { AppData } from '../core/types.ts';
import { parseRules } from '../core/categories.ts';
import { cardRoom, salaryDay } from '../core/family.ts';
import { billsView, planView } from '../core/houseplan.ts';
import { hasPeriod, monthView } from '../core/month.ts';
import { houseOf } from '../core/house.ts';
import { brl, dateShort, monthLabel, plural } from '../core/format.ts';
import { addMonths, sum } from '../core/text.ts';
import { esc } from './dom.ts';
import { quickForm, type PlanHost } from './planning.ts';
import type { HouseHost } from './house.ts';

const svg = (d: string) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const TODAY_ICON = svg('<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/>');
export const PLUS_ICON = svg('<path d="M12 5v14M5 12h14"/>');

const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function greeting(now: Date): string {
  const h = now.getHours();
  return h < 5 ? 'Boa noite' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

function whenText(days: number): string {
  if (days < 0) return days === -1 ? 'venceu ontem' : `venceu há ${-days} dias`;
  if (days === 0) return 'vence hoje';
  if (days === 1) return 'vence amanhã';
  return `vence em ${days} dias`;
}

/** O número grande: quanto ainda dá para passar no cartão (ou o livre do mês, sem teto). */
function heroCard(data: AppData, today: string): string {
  const rules = parseRules(data.rulesText).rules;
  const month = today.slice(0, 7);
  const c = cardRoom(data, month, today, rules);
  if (c) {
    const over = c.left < 0;
    const usedPct = c.ceiling > 0 ? Math.min(100, (c.used / c.ceiling) * 100) : 0;
    const pendingTotal = sum(c.pending.map((x) => x.value));
    const pendPct = c.ceiling > 0 ? Math.min(100 - usedPct, (pendingTotal / c.ceiling) * 100) : 0;
    const people = c.people.length
      ? `<ul class="hj-people">${c.people
          .map((p) => {
            const left = p.budget - p.used;
            return `<li><span class="hj-pname">${esc(p.name)} · ${left < 0 ? 'passou' : 'ainda pode'}</span><span class="num ${left < 0 ? 'lvl-text lvl-bad' : ''}">${brl(Math.abs(left))}</span></li>`;
          })
          .join('')}</ul>`
      : '';
    const fresh = c.partial
      ? `<p class="hj-note">${c.until ? `Compras até ${dateShort(c.until)}.` : 'A fatura deste mês ainda não está no app.'} <button class="link-btn" data-action="import">Atualizar com a fatura aberta</button></p>`
      : '';
    return `<section class="card hj-hero${over ? ' is-over' : ''}">
      <div class="hj-hero-label">${over ? 'Passou do limite do cartão' : 'Ainda dá para gastar no cartão'}</div>
      <div class="hj-big num">${over ? '−' : ''}${brl(Math.abs(c.left))}</div>
      <div class="hj-bar" role="img" aria-label="${brl(c.used)} usados de ${brl(c.ceiling)}"><span class="u" style="width:${usedPct.toFixed(1)}%"></span>${pendPct > 0 ? `<span class="p" style="width:${pendPct.toFixed(1)}%"></span>` : ''}</div>
      <div class="hj-legend"><span><i class="u"></i>já passou ${brl(c.used)}</span>${pendingTotal ? `<span><i class="p"></i>contas que ainda vêm ${brl(pendingTotal)}</span>` : ''}<span class="muted">limite ${brl(c.ceiling)}</span></div>
      ${people}${fresh}
      <button class="btn small ghost hj-more" data-action="tab" data-value="plano">Ver a divisão do mês</button>
    </section>`;
  }
  const house = houseOf(data);
  if (!house.incomes.length && !(house.bills ?? []).length && !data.statements.length)
    return `<section class="card hj-hero"><div class="hj-hero-label">Comece por aqui</div><p>Diga quem mora na casa, quanto cada um ganha e quanto quer separar para cada área. Leva uns minutos.</p><p><button class="btn primary" data-action="setup-restart">Configurar a casa</button> <button class="btn" data-action="import">Importar fatura ou extrato</button></p></section>`;
  const p = planView(data, month, today, rules);
  return `<section class="card hj-hero${p.free < 0 ? ' is-over' : ''}">
    <div class="hj-hero-label">${p.free >= 0 ? `Livre em ${monthLabel(month)}` : `Faltou em ${monthLabel(month)}`}</div>
    <div class="hj-big num">${brl(p.free)}</div>
    <p class="hj-note">depois das contas, do investimento e do dinheiro pessoal. Para ver quanto ainda dá para passar no cartão, marque em Contas as que vêm no cartão e em Família quem gasta no cartão da casa.</p>
    <button class="btn small ghost hj-more" data-action="tab" data-value="plano">Ver a divisão do mês</button>
  </section>`;
}

/** Contas a pagar dos próximos 10 dias (e as atrasadas), com o botão de marcar paga. */
function billsCard(data: AppData, today: string): string {
  const rules = parseRules(data.rulesText).rules;
  const month = today.slice(0, 7);
  const b = billsView(data, month, today, rules);
  const items: { name: string; value: number; due?: string; late: boolean; mark?: string }[] = [];
  for (const r of b.rows) {
    if (r.state === 'paga') continue;
    const due = r.dueDate;
    const days = due ? daysBetween(today, due) : undefined;
    if (r.state !== 'atrasada' && days !== undefined && days > 10) continue;
    items.push({ name: r.bill.name, value: r.value, due, late: r.state === 'atrasada' || (days !== undefined && days < 0), mark: r.bill.id });
  }
  for (const c of b.cards) {
    if (c.state === 'paga') continue;
    const days = daysBetween(today, c.dueDate);
    if (c.state !== 'atrasada' && days > 10) continue;
    items.push({ name: `Fatura do cartão (compras de ${monthLabel(c.st.period)})`, value: c.due, due: c.dueDate, late: c.state === 'atrasada' });
  }
  items.sort((x, y) => (x.due ?? '9') < (y.due ?? '9') ? -1 : 1);
  const open = b.rows.filter((r) => r.state !== 'paga').length + b.cards.filter((c) => c.state !== 'paga').length;
  const head = `<header><h2>Contas que vencem logo</h2><button class="btn small ghost" data-action="tab" data-value="contas">Todas as contas</button></header>`;
  if (!b.rows.length && !b.cards.length)
    return `<section class="card hj-bills">${head}<p class="muted">Nenhuma conta cadastrada. <button class="link-btn" data-action="tab" data-value="contas">Cadastrar aluguel, luz, internet…</button></p></section>`;
  if (!items.length)
    return `<section class="card hj-bills">${head}<p class="hj-ok">${open ? `Nada vence nos próximos 10 dias. ${plural(open, 'conta')} de ${monthLabel(month)} ainda ${open === 1 ? 'fica' : 'ficam'} para depois.` : `Todas as contas de ${monthLabel(month)} estão pagas.`}</p></section>`;
  const list = items
    .slice(0, 6)
    .map((x) => {
      const days = x.due ? daysBetween(today, x.due) : undefined;
      const when = days === undefined ? 'sem dia certo' : whenText(days);
      return `<li class="hj-bill${x.late ? ' late' : days !== undefined && days <= 2 ? ' soon' : ''}"><div class="hj-bill-main"><b>${esc(x.name)}</b><span class="small">${x.due ? `${dateShort(x.due)} · ` : ''}${when}</span></div><span class="num hj-bill-val">${brl(x.value)}</span>${x.mark ? `<button class="btn small" data-action="bill-mark" data-key="${esc(x.mark)}" data-value="yes" data-month="${month}">Paguei</button>` : '<span></span>'}</li>`;
    })
    .join('');
  return `<section class="card hj-bills">${head}<ul class="hj-bill-list">${list}</ul>${items.length > 6 ? `<p class="muted small">e mais ${items.length - 6}…</p>` : ''}</section>`;
}

/** Dia do salário: só o progresso e o próximo passo; o detalhe fica na Divisão. */
function salaryCard(data: AppData, today: string): string {
  const month = today.slice(0, 7);
  const sd = salaryDay(data, month, today, parseRules(data.rulesText).rules);
  if (!sd.steps.length) return '';
  const done = sd.steps.filter((x) => x.ok).length;
  const next = sd.steps.find((x) => !x.ok);
  return `<section class="card hj-salary"><header><h2>Dia do salário</h2><span class="sub">${done} de ${sd.steps.length} passos</span></header>
    <div class="hj-steps" role="img" aria-label="${done} de ${sd.steps.length} passos feitos">${sd.steps.map((x) => `<span class="${x.ok ? 'ok' : ''}" title="${esc(x.label)}"></span>`).join('')}</div>
    <p>${next ? `Próximo: <b>${esc(next.label)}</b> <span class="num">${brl(next.expected)}</span>` : 'Tudo feito neste mês.'}</p>
    <button class="btn small ghost" data-action="tab" data-value="plano">Abrir os passos</button>
  </section>`;
}

/** Nome curto do lançamento: sem "Transferência enviada pelo Pix -" e sem CPF, banco e conta. */
function shortDesc(desc: string): string {
  const d = desc.replace(/^(Transfer[êe]ncia (enviada|recebida)( pelo Pix)?|Compra no d[ée]bito( via NuPay)?|Pagamento de boleto efetuado|Pix (enviado|recebido))\s*-\s*/i, '');
  return (d.split(' - ')[0] || desc).trim();
}

/** Últimos gastos (importados e anotados), do mais novo para o mais antigo. */
function recentCard(data: AppData, today: string): string {
  const rules = parseRules(data.rulesText).rules;
  const month = today.slice(0, 7);
  const periods = [month, addMonths(month, -1)].filter((p) => hasPeriod(data, p));
  const seen = new Set<string>();
  const txs = periods
    .flatMap((p) => monthView(data, p, rules).docs.flatMap((a) => a.txs))
    .filter((t) => t.type === 'compra' && t.amount > 0 && !t.internal && t.date <= today && !seen.has(t.id) && seen.add(t.id))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, 7);
  const head = `<header><h2>Últimos gastos</h2><button class="btn small ghost" data-action="tab" data-value="lancamentos">Anotados</button></header>`;
  if (!txs.length) return `<section class="card hj-recent">${head}<p class="muted">Nada ainda neste mês. Anote acima ou importe a fatura aberta.</p></section>`;
  return `<section class="card hj-recent">${head}<ul class="hj-tx-list">${txs
    .map((t) => `<li><span class="hj-tx-date small">${dateShort(t.date)}</span><span class="hj-tx-desc"><span class="ellipsis" title="${esc(t.desc)}">${esc(shortDesc(t.desc))}</span><span class="small muted">${esc(t.category)}</span></span><span class="num">${brl(t.amount)}</span></li>`)
    .join('')}</ul></section>`;
}

export function renderToday(host: HouseHost & PlanHost, today: string): string {
  const data = host.data();
  const now = new Date(`${today}T12:00:00`);
  const real = new Date();
  const dateLine = `${WEEKDAYS[now.getDay()]}, ${now.getDate()} de ${MONTHS[now.getMonth()]}`;
  return `<div class="page-head hj-head"><div><div class="hj-hello">${greeting(real)}</div><h1>${dateLine}</h1></div></div>
  <div class="hj-grid">
    <div class="hj-col">
      ${heroCard(data, today)}
      <section class="card hj-quick"><header><h2>Anotar um gasto ou entrada</h2></header>${quickForm(host, false)}</section>
    </div>
    <div class="hj-col">
      ${billsCard(data, today)}
      ${salaryCard(data, today)}
      ${recentCard(data, today)}
    </div>
  </div>`;
}
