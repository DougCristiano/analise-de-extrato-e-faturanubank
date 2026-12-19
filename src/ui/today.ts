// Tela "Hoje": o que a pessoa abre todo dia. Quanto ainda dá para gastar, anotar um gasto,
// as contas que vencem logo e os últimos gastos. O resto (divisão, análise, ajustes) fica a um toque.
import type { AppData } from '../core/types.ts';
import { parseRules } from '../core/categories.ts';
import { cardRoom, keepInBalance, salaryDay } from '../core/family.ts';
import { billsView, cardMarkKey, planView, suggestBills } from '../core/houseplan.ts';
import { hasPeriod, monthPeriods, monthView } from '../core/month.ts';
import { pace } from '../core/pace.ts';
import { EXTRA_INCOME, houseOf, houseView, OUT_OF_INCOME } from '../core/house.ts';
import { personName } from '../core/people.ts';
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
          .join('')}</ul><p class="muted small">O de cada um é o pessoal dele; as compras da casa no cartão saem só do total.</p>`
      : '';
    // o mês anterior (fatura já importada) passou do limite: avisa aqui, para o número de hoje não parecer que está tudo bem
    const prevM = addMonths(month, -1);
    const pc0 = cardRoom(data, prevM, today, rules);
    const prevOver = pc0 && !pc0.partial && pc0.left < 0 ? `<p class="hj-note warn">Em ${monthLabel(prevM)} as compras no cartão passaram <b>${brl(-pc0.left)}</b> do limite de ${brl(pc0.ceiling)} (fatura que vence agora). <button class="link-btn" data-action="goto" data-tab="plano" data-value="${prevM}">Ver</button></p>` : '';
    const fresh = c.partial
      ? `<p class="hj-note">${c.until ? `Fatura importada com compras até ${dateShort(c.until)}.` : 'A fatura deste mês ainda não foi importada.'} ${c.noted ? 'O que você anota no cartão já entra aqui.' : 'Anote as compras no cartão (botão “Cartão” abaixo) para o número ficar certo até a fatura chegar.'} <button class="link-btn" data-action="import">Importar a fatura aberta</button></p>`
      : '';
    return `<section class="card hj-hero${over ? ' is-over' : ''}">
      <div class="hj-hero-label">${over ? 'Passou do limite do cartão' : 'Ainda dá para gastar no cartão'}</div>
      <div class="hj-big num">${over ? '−' : ''}${brl(Math.abs(c.left))}</div>
      <div class="hj-bar" role="img" aria-label="${brl(c.used)} usados de ${brl(c.ceiling)}"><span class="u" style="width:${usedPct.toFixed(1)}%"></span>${pendPct > 0 ? `<span class="p" style="width:${pendPct.toFixed(1)}%"></span>` : ''}</div>
      <div class="hj-legend"><span><i class="u"></i>já passou ${brl(c.used)}${c.noted ? ` (${brl(c.noted)} anotado por você)` : ''}</span>${pendingTotal ? `<span><i class="p"></i>contas que ainda vêm ${brl(pendingTotal)}</span>` : ''}<span class="muted">limite ${brl(c.ceiling)}</span></div>
      ${people}${prevOver}${fresh}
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
  const items: { name: string; value: number; due?: string; late: boolean; mark?: string; month: string }[] = [];
  // contas do mês passado que ficaram sem pagar não somem quando o mês vira
  const prevM = addMonths(month, -1);
  if (Number(today.slice(8, 10)) <= 10 && monthPeriods(data).some((p) => p <= prevM) && !houseOf(data).closed?.[prevM]) {
    const pb = billsView(data, prevM, today, rules);
    for (const r of pb.rows) if (r.state !== 'paga' && !r.bill.onCard && r.dueDate && r.dueDate < today) items.push({ name: `${r.bill.name} (${monthLabel(prevM)})`, value: r.value, due: r.dueDate, late: true, mark: r.bill.id, month: prevM });
  }
  for (const r of b.rows) {
    if (r.state === 'paga' || r.bill.onCard) continue; // a que vem no cartão é paga junto com a fatura
    const due = r.dueDate;
    const days = due ? daysBetween(today, due) : undefined;
    if (r.state !== 'atrasada' && days !== undefined && days > 10) continue;
    items.push({ name: r.bill.name, value: r.value, due, late: r.state === 'atrasada' || (days !== undefined && days < 0), mark: r.bill.id, month });
  }
  for (const c of b.cards) {
    if (c.state === 'paga') continue;
    const days = daysBetween(today, c.dueDate);
    if (c.state !== 'atrasada' && days > 10) continue;
    items.push({ name: `Fatura do cartão (compras de ${monthLabel(c.st.period)})`, value: c.due - c.paid, due: c.dueDate, late: c.state === 'atrasada' || days < 0, mark: cardMarkKey(c.st.id), month });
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
      return `<li class="hj-bill${x.late ? ' late' : days !== undefined && days <= 2 ? ' soon' : ''}"><div class="hj-bill-main"><b>${esc(x.name)}</b><span class="small">${x.due ? `${dateShort(x.due)} · ` : ''}${when}</span></div><span class="num hj-bill-val">${brl(x.value)}</span>${x.mark ? `<button class="btn small" data-action="bill-mark" data-key="${esc(x.mark)}" data-value="yes" data-month="${x.month}">Paguei</button>` : '<span></span>'}</li>`;
    })
    .join('');
  return `<section class="card hj-bills">${head}<ul class="hj-bill-list">${list}</ul>${items.length > 6 ? `<p class="muted small"><button class="link-btn" data-action="tab" data-value="contas">e mais ${items.length - 6} — ver todas</button></p>` : ''}</section>`;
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
    .filter((t) => ((t.type === 'compra' && t.amount > 0) || (t.amount < 0 && t.id.startsWith('m:'))) && !t.internal && t.date <= today && !seen.has(t.id) && seen.add(t.id))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, 7);
  const head = `<header><h2>Últimos gastos</h2><button class="btn small ghost" data-action="tab" data-value="lancamentos">Anotados</button></header>`;
  if (!txs.length) return `<section class="card hj-recent">${head}<p class="muted">Nada ainda neste mês. Anote acima ou importe a fatura aberta.</p></section>`;
  return `<section class="card hj-recent">${head}<ul class="hj-tx-list">${txs
    .map((t) => `<li><span class="hj-tx-date small">${dateShort(t.date)}</span><span class="hj-tx-desc"><span class="ellipsis" title="${esc(t.desc)}">${esc(shortDesc(t.desc))}</span><span class="small muted">${esc(t.category)}</span></span><span class="num${t.amount < 0 ? ' good' : ''}">${t.amount < 0 ? '+' + brl(-t.amount) : brl(t.amount)}</span></li>`)
    .join('')}</ul></section>`;
}

/** Ritmo do mês: o gasto do dia a dia acumulado, o mês passado ao lado e a previsão de amanhã e do fim do mês. */
function paceCard(data: AppData, today: string): string {
  const rules = parseRules(data.rulesText).rules;
  const pc = pace(data, today, rules);
  if (!pc || pc.basisDays < 7) return '';
  const month = pc.period;
  const tDate = pc.tomorrow.date;
  const tb = billsView(data, tDate.slice(0, 7), today, rules);
  const dueTomorrow = [
    ...tb.rows.filter((r) => r.state !== 'paga' && !r.bill.onCard && r.dueDate === tDate).map((r) => ({ name: r.bill.name, value: r.value })),
    ...tb.cards.filter((c) => c.state !== 'paga' && c.dueDate === tDate).map((c) => ({ name: 'Fatura do cartão', value: c.due - c.paid })),
  ];
  const wd = WEEKDAYS[new Date(`${tDate}T12:00:00Z`).getUTCDay()];
  const room = cardRoom(data, month, today, rules);
  const daysLeft = pc.days - pc.todayDay + 1;
  const perDay = room && room.left > 0 ? Math.floor(room.left / daysLeft) : undefined;
  // gráfico: este mês (real e estimado) e o mês passado, acumulados
  const W = 300;
  const H = 110;
  const top = Math.max(pc.projCum.at(-1) ?? 0, pc.prev?.at(-1) ?? 0, 1);
  const x = (d: number) => (Math.min(d, pc.days) / pc.days) * W; // d = fim do dia d (0 = começo do mês)
  const y = (v: number) => H - (v / top) * (H - 6) - 1;
  const path = (pts: [number, number][]) => pts.map(([d, v], i) => `${i ? 'L' : 'M'}${x(d).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const real: [number, number][] = pc.dataDay ? [[0, 0], ...pc.cum.map((v, i) => [i + 1, v] as [number, number])] : [];
  const est = pc.projCum.map((v, i) => [pc.dataDay + i, v] as [number, number]);
  const prevPts: [number, number][] = pc.prev ? [[0, 0], ...pc.prev.slice(0, pc.days).map((v, i) => [i + 1, v] as [number, number])] : [];
  const prevMonth = monthLabel(addMonths(month, -1));
  const hits = Array.from({ length: pc.days }, (_, i) => {
    const d = i + 1;
    const isReal = d <= pc.dataDay;
    const v = isReal ? pc.cum[i] : pc.projCum[d - pc.dataDay];
    const tip = `Dia ${d}\n${monthLabel(month)}: ${brl(v ?? 0)} ${isReal ? 'acumulado' : 'estimado'}${pc.prev?.[i] !== undefined ? `\n${prevMonth}: ${brl(pc.prev[i])}` : ''}`;
    return `<span data-tip="${esc(tip)}"></span>`;
  }).join('');
  const chart = `<div class="pace-chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" x2="${W}" y1="${H - 1}" y2="${H - 1}" class="pc-base"/>
      <line x1="${x(pc.todayDay - 0.5).toFixed(1)}" x2="${x(pc.todayDay - 0.5).toFixed(1)}" y1="0" y2="${H}" class="pc-today"/>
      ${prevPts.length ? `<path d="${path(prevPts)}" class="pc-prev"/>` : ''}
      ${est.length > 1 ? `<path d="${path(est)}" class="pc-est"/>` : ''}
      ${real.length ? `<path d="${path(real)}" class="pc-real"/>` : ''}
    </svg><div class="pc-hits">${hits}</div></div>
    <div class="pc-axis small"><span>dia 1</span><span>hoje, dia ${pc.todayDay}</span><span>dia ${pc.days}</span></div>
    <div class="hj-legend"><span><i class="lg-real"></i>${monthLabel(month)}</span><span><i class="lg-est"></i>previsão</span>${prevPts.length ? `<span><i class="lg-prev"></i>${prevMonth}</span>` : ''}</div>`;
  const gap = pc.dataDay < pc.todayDay ? `<p class="muted small">${pc.dataDay ? `Os documentos vão até o dia ${pc.dataDay}: daí em diante cada dia conta a média de um dia normal, ou o que você anotou nele, se foi mais.` : `Os documentos ainda não têm ${monthLabel(month)}: cada dia conta a média de um dia normal, ou o que você anotou nele, se foi mais.`} Importe a fatura aberta e o extrato, ou anote os gastos, para a linha ficar real.</p>` : '';
  return `<section class="card hj-pace"><header><h2>Ritmo do mês</h2><span class="sub">gastos do dia a dia, sem as contas</span></header>
    <div class="pc-tomorrow"><div class="pc-k">Amanhã, ${wd}</div><div class="pc-v num">~ ${brl(pc.tomorrow.value)}</div><div class="muted small">o que vocês costumam gastar ${/^(sábado|domingo)$/i.test(wd) ? 'num' : 'numa'} ${wd}</div>
    ${dueTomorrow.length ? `<div class="pc-due small">+ vence amanhã: ${dueTomorrow.map((b) => `${esc(b.name)} <b class="num">${brl(b.value)}</b>`).join(' · ')}</div>` : ''}</div>
    <ul class="pc-facts">
      <li><span>No ritmo de agora, o dia a dia de ${monthLabel(month)} fecha em</span><b class="num">~ ${brl(pc.projected)}</b></li>
      ${pc.prevTotal !== undefined ? `<li><span>${prevMonth} fechou em</span><b class="num">${brl(pc.prevTotal)}</b></li>` : ''}
      ${perDay !== undefined ? `<li><span>Para o cartão caber no limite</span><b class="num">até ${brl(perDay)} por dia</b></li>` : ''}
    </ul>
    ${chart}${gap}
    <details class="how"><summary>Como a previsão é feita</summary><p class="note">Conta as compras no cartão, no débito, os Pix para fora e o que foi anotado; não conta as contas cadastradas (elas aparecem no dia em que vencem), as parcelas de compras antigas nem o dinheiro que passa entre vocês. A previsão de amanhã é a média do que vocês gastaram nesse dia da semana nas últimas ${Math.min(8, Math.floor(pc.basisDays / 7))} semanas${pc.basisDays >= 28 ? '' : ' (com pouco histórico, usa a média de todos os dias)'}; a do mês soma o real até agora e essa média nos dias que faltam (num dia sem documento, vale o maior entre o anotado e a média). Por isso é menor que a previsão de Próximos meses, que soma também contas, parcelas e fatura.</p></details>
  </section>`;
}

/** Quanto precisa ficar no saldo família agora, comparado com o que tem (digitado ou do extrato). */
function keepCard(data: AppData, today: string): string {
  const k = keepInBalance(data, today);
  if (!k.lines.length) return '';
  const typedVal = k.have?.typed ? (k.have.value / 100).toFixed(2).replace('.', ',') : '';
  const diff = k.have ? k.have.value - k.need : undefined;
  const verdict =
    diff === undefined
      ? '<p class="muted small">Digite o saldo que o app do banco mostra agora para saber se sobra ou falta.</p>'
      : diff >= 0
        ? `<p class="kp-verdict good"><b>Sobram ${brl(diff)}</b> além do que já tem destino: esse é o dinheiro livre de verdade.</p>`
        : `<p class="kp-verdict bad"><b>Faltam ${brl(-diff)}</b>: parte do dinheiro das contas ou do cartão já foi gasta em outra coisa (no débito, por exemplo).</p>`;
  return `<section class="card hj-keep"><header><h2>Saldo família</h2><span class="sub">o que precisa ficar guardado até o fim do mês</span></header>
    <div class="kp-row"><span>Precisa ficar no saldo</span><b class="num kp-need">${brl(k.need)}</b></div>
    <details class="how"><summary>De onde vem esse valor</summary><ul class="kp-lines">${k.lines.map((l) => `<li><span>${esc(l.label)}</span><span class="num">${brl(l.value)}</span></li>`).join('')}</ul></details>
    <label class="kp-input">Tem agora no saldo<span class="money-input"><span>R$</span><input type="text" inputmode="decimal" data-action="balance-now" value="${esc(typedVal)}" placeholder="${k.have && !k.have.typed ? esc((k.have.value / 100).toFixed(2).replace('.', ',')) : '0,00'}" aria-label="Saldo família agora"></span></label>
    ${k.have ? `<div class="muted small">${k.have.typed ? `digitado em ${dateShort(k.have.date)}` : `do último extrato importado (${dateShort(k.have.date)})`}</div>` : ''}
    ${verdict}
  </section>`;
}

/** Perto do fim do mês (ou no começo do seguinte): lembrete de fechar o mês. */
function closeCard(data: AppData, today: string): string {
  const day = Number(today.slice(8, 10));
  const period = day >= 25 ? today.slice(0, 7) : day <= 7 ? addMonths(today.slice(0, 7), -1) : '';
  // vale mesmo sem nada anotado no mês: basta a casa já ter dados desde então
  if (!period || !monthPeriods(data).some((p) => p <= period) || houseOf(data).closed?.[period]) return '';
  return `<section class="card hj-close"><div><b>Fechar ${monthLabel(period)}</b><div class="muted small">conferir o que falta, ver o que sobrou em cada área, decidir a sobra e guardar o mês</div></div><button class="btn small primary" data-action="goto" data-tab="fechamento" data-value="${period}">Fechar o mês</button></section>`;
}

/**
 * Uma pergunta por vez: o app aprende com o que aparece nos documentos, em vez de pedir tudo na configuração.
 * Primeiro as entradas que podem ser renda; depois os gastos que se repetem e podem virar conta.
 */
const ASK_SNOOZE = 'raiox:ask:depois';
function askSnoozed(today: string): boolean {
  try {
    return localStorage.getItem(ASK_SNOOZE) === today;
  } catch {
    return false;
  }
}
/** "Agora não": as perguntas rápidas somem até amanhã. */
export function snoozeAsk(today: string): void {
  try {
    localStorage.setItem(ASK_SNOOZE, today);
  } catch {
    /* sem armazenamento: some só até redesenhar */
  }
}

function askCard(data: AppData, today: string): string {
  if (askSnoozed(today)) return '';
  const rules = parseRules(data.rulesText).rules;
  const period = monthPeriods(data).find((p) => data.statements.some((s) => s.period === p && s.source !== 'manual'));
  if (!period) return '';
  const house = houseOf(data);
  const v = houseView(data, period, rules);
  const incomeQs = house.incomes.length ? v.income.unconfirmed : [];
  // no Hoje só o que pesa: assinatura pequena (streaming, app) e nome repetido ficam para a lista em Contas
  const seenName = new Set<string>();
  const allBills = suggestBills(data, v);
  const billQs = allBills.filter((b) => {
    if (b.category === 'Streaming e apps' && b.amount < 10000) return false;
    const n = b.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (seenName.has(n)) return false;
    seenName.add(n);
    return true;
  });
  const total = incomeQs.length + billQs.length;
  if (!total) return '';
  const more = total > 1 ? `<span class="sub">mais ${plural(total - 1, 'pergunta')} depois desta</span>` : '';
  const g = incomeQs[0];
  if (g) {
    const names = new Map((data.people ?? []).map((p) => [p.id, p.name]));
    return `<section class="card hj-ask"><header><h2>Uma pergunta rápida</h2>${more}</header>
      <p class="ask-q">Entrou <b class="num">${brl(g.value)}</b> de <b>${esc(shortDesc(g.desc))}</b> (${g.txs.map((t) => dateShort(t.date)).join(', ')}). O que é?</p>
      <p class="muted small">Respondendo uma vez, nos próximos meses o app reconhece sozinho.</p>
      <select data-action="inc-key" data-key="${esc(g.key)}" aria-label="O que é esta entrada"><option value="">escolha…</option>${house.incomes.map((x) => `<option value="${esc(x.id)}">${esc(x.name)} de ${esc(names.get(x.person) ?? personName(data, x.person))}</option>`).join('')}<option value="${EXTRA_INCOME}">renda extra (conta na renda do mês)</option><option value="${OUT_OF_INCOME}">não é renda (reembolso, transferência…)</option></select>
      <div class="ask-actions"><button class="btn small ghost" data-action="ask-later">Agora não</button></div>
    </section>`;
  }
  const b = billQs[0];
  return `<section class="card hj-ask"><header><h2>Uma pergunta rápida</h2>${more}</header>
    <p class="ask-q"><b>${esc(b.name)}</b> aparece todo mês (<span class="num">${brl(b.amount)}</span>, perto do dia ${b.day}${b.card ? ', no cartão' : ''}). É uma conta fixa da casa?</p>
    <p class="muted small">Virando conta, ela entra no previsto de todo mês e fica “paga” sozinha quando aparecer.</p>
    <div class="ask-actions"><button class="btn small primary" data-action="bill-from" data-key="${esc(b.key)}" data-name="${esc(b.name)}" data-amount="${b.amount}" data-day="${b.day}"${b.card ? ' data-card="1"' : ''}>Sim, é conta fixa</button><button class="btn small" data-action="not-bill" data-key="${esc(b.key)}">Não é</button>${allBills.length > 2 ? `<button class="btn small ghost" data-action="tab" data-value="contas">Ver as ${allBills.length} de uma vez</button>` : ''}<button class="btn small ghost" data-action="ask-later">Agora não</button></div>
  </section>`;
}

/** Bloco recolhido do Hoje: o título e o número principal; o resto abre com um toque (e fica aberto da próxima vez). */
const FOLD_KEY = 'raiox:hoje:abertos';
function openFolds(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}
/** Lembra quais blocos do Hoje a pessoa deixou abertos. */
export function rememberFold(key: string, open: boolean): void {
  const s = openFolds();
  if (open) s.add(key);
  else s.delete(key);
  try {
    localStorage.setItem(FOLD_KEY, JSON.stringify([...s]));
  } catch {
    /* sem armazenamento */
  }
}
function hjFold(key: string, title: string, sub: string, html: string, opened: Set<string>): string {
  if (!html) return '';
  return `<details class="fold hj-fold" data-fold="${key}"${opened.has(key) ? ' open' : ''}><summary><span class="fold-t">${title}</span><span class="fold-s">${sub}</span></summary><div class="fold-body">${html}</div></details>`;
}

export function renderToday(host: HouseHost & PlanHost, today: string): string {
  const data = host.data();
  const now = new Date(`${today}T12:00:00`);
  const real = new Date();
  const dateLine = `${WEEKDAYS[now.getDay()]}, ${now.getDate()} de ${MONTHS[now.getMonth()]}`;
  const rules = parseRules(data.rulesText).rules;
  const opened = openFolds();
  // o essencial fica aberto: quanto ainda dá no cartão, anotar e as contas que vencem; o resto recolhido, com o número principal à vista
  const pc = pace(data, today, rules);
  const paceSub = pc && pc.basisDays >= 7 ? `amanhã ~ ${brl(pc.tomorrow.value)} · o mês ~ ${brl(pc.projected)}` : '';
  const k = keepInBalance(data, today);
  const keepSub = k.lines.length ? (k.have ? (k.have.value - k.need >= 0 ? `sobram ${brl(k.have.value - k.need)}` : `faltam ${brl(k.need - k.have.value)}`) : `precisa ficar ${brl(k.need)}`) : '';
  const sd = salaryDay(data, today.slice(0, 7), today, rules);
  const sdDone = sd.steps.filter((x) => x.ok).length;
  const sdNext = sd.steps.find((x) => !x.ok);
  const salary = sdNext ? salaryCard(data, today) : '';
  const recent = recentCard(data, today);
  return `<div class="page-head hj-head"><div><div class="hj-hello">${greeting(real)}</div><h1>${dateLine}</h1></div></div>
  <div class="hj-grid">
    <div class="hj-col">
      ${heroCard(data, today)}
      <section class="card hj-quick"><header><h2>Anotar um gasto ou entrada</h2></header>${quickForm(host, false)}</section>
    </div>
    <div class="hj-col">
      ${billsCard(data, today)}
      ${closeCard(data, today)}
      ${askCard(data, today)}
      <div class="folds">
        ${hjFold('ritmo', 'Ritmo do mês', paceSub, paceSub ? paceCard(data, today) : '', opened)}
        ${hjFold('saldo', 'Saldo família', keepSub, keepCard(data, today), opened)}
        ${hjFold('salario', 'Dia do salário', sdNext ? `${sdDone} de ${sd.steps.length} · próximo: ${esc(sdNext.label)}` : '', salary, opened)}
        ${hjFold('recentes', 'Últimos gastos', '', recent, opened)}
      </div>
    </div>
  </div>`;
}
