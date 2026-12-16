// Tela "Família": quem gasta e quem recebe, de quem é cada conta e cada cartão.
import type { AppData, Person } from '../core/types.ts';
import { parseRules } from '../core/categories.ts';
import { brl, monthLabel, pct, plural } from '../core/format.ts';
import { monthView } from '../core/month.ts';
import { detectedHolders, NO_PERSON, personName, type PersonMonth } from '../core/people.ts';
import { newId, parseTags } from '../core/planning.ts';
import { norm } from '../core/text.ts';
import { hbars } from './charts.ts';
import { esc, toast } from './dom.ts';

export interface FamilyHost {
  data(): AppData;
  month(): string | undefined;
  monthPicker(): string;
  rerender(): void;
  persist(): void;
  docTitle(id: string): string;
  /** card extra (dinheiro da casa × pessoal) vindo da tela da casa */
  extra?(): string;
}

const svg = (d: string) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const FAMILY_ICON = svg('<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M15 14.5c.6-.3 1.3-.5 2-.5 2.8 0 4 2.2 4 5"/>');

const ui = { focus: '' as string };

function personCard(p: PersonMonth, total: number, active: boolean): string {
  const left = p.income - p.spend;
  return `<button type="button" class="card kpi person-card${active ? ' on' : ''}" data-action="fam-focus" data-value="${esc(p.id)}">
    <div class="kpi-label">${esc(p.name)}</div>
    <div class="kpi-value num">${brl(p.spend)}</div>
    <div class="kpi-sub">${total ? `${pct(p.spend, total)} do gasto da casa` : 'gasto'}${p.income ? ` · entrou ${brl(p.income)}` : ''}</div>
    ${p.income ? `<div class="kpi-sub ${left >= 0 ? 'pos' : 'neg'}">${left >= 0 ? 'sobra' : 'faltou'} ${brl(Math.abs(left))}</div>` : ''}
  </button>`;
}

function setupCard(data: AppData): string {
  const det = detectedHolders(data);
  return `<section class="card"><header><h2>Quem faz parte da família?</h2></header>
    <p class="muted">Cadastre cada pessoa (você, quem divide o cartão, quem tem conta no Nubank Família…). O app separa:</p>
    <ul class="bullets">
      <li><b>Cartão:</b> pelo nome de quem usou o cartão (o titular ou quem tem cartão adicional) e pelo final do cartão, que aparecem na fatura.</li>
      <li><b>Conta:</b> diga de quem é cada extrato — as entradas dele viram a renda dessa pessoa.</li>
      <li><b>Pix entre vocês</b> (com nome e sobrenome cadastrados) não conta como gasto nem como renda da casa: o dinheiro só mudou de conta.</li>
    </ul>
    ${addForm()}
    ${det.length ? `<p class="note">Portadores encontrados nas faturas: ${det.map((d) => `<b>${esc(d.label)}</b> (${plural(d.count, 'lançamento')})`).join(', ')}. Use esses nomes como “nome no banco”.</p>` : ''}
  </section>`;
}

function addForm(): string {
  return `<div class="goal-form fam-add">
    <label>Nome da nova pessoa<input type="text" id="fam-name" placeholder="Ex.: Douglas, Mariana, Mãe" maxlength="60"></label>
    <label class="grow">Nome como aparece na fatura/Pix (opcional; separe por vírgula)<input type="text" id="fam-aliases" placeholder="ex.: ANA P SOUZA" maxlength="200"></label>
    <label>Final do cartão (opcional)<input type="text" id="fam-cards" placeholder="ex.: 1234" maxlength="40" inputmode="numeric"></label>
    <div class="row-actions"><button class="btn primary" data-action="fam-add">Adicionar</button></div>
  </div>`;
}

function peopleTable(people: Person[]): string {
  return `<div class="table-wrap"><table class="data fam-people"><thead><tr><th>Nome</th><th>Nome no banco</th><th>Finais de cartão</th><th></th></tr></thead><tbody>${people
    .map(
      (p) => `<tr>
        <td><input type="text" data-action="fam-edit" data-field="name" data-key="${esc(p.id)}" value="${esc(p.name)}" aria-label="Nome de ${esc(p.name)}" maxlength="60"></td>
        <td><input type="text" data-action="fam-edit" data-field="aliases" data-key="${esc(p.id)}" value="${esc(p.aliases.join(', '))}" aria-label="Nomes no banco de ${esc(p.name)}" maxlength="200"></td>
        <td><input type="text" data-action="fam-edit" data-field="cards" data-key="${esc(p.id)}" value="${esc(p.cards.join(', '))}" aria-label="Finais de cartão de ${esc(p.name)}" maxlength="40"></td>
        <td class="right"><button class="btn small danger" data-action="fam-del" data-value="${esc(p.id)}">Remover</button></td>
      </tr>`,
    )
    .join('')}</tbody></table></div>`;
}

function ownerSelect(data: AppData, stId: string): string {
  const cur = data.owners?.[stId] ?? '';
  return `<select data-action="fam-owner" data-key="${esc(stId)}" aria-label="Dono do documento"><option value="">—</option>${(data.people ?? [])
    .map((p) => `<option value="${esc(p.id)}"${p.id === cur ? ' selected' : ''}>${esc(p.name)}</option>`)
    .join('')}</select>`;
}

function docsTable(data: AppData, host: FamilyHost): string {
  const sts = [...data.statements].sort((a, b) => (a.period < b.period ? 1 : a.period > b.period ? -1 : a.kind < b.kind ? -1 : 1));
  if (!sts.length) return '<p class="muted">Importe faturas e extratos para dizer de quem é cada um.</p>';
  return `<div class="table-wrap"><table class="data fam-docs"><thead><tr><th>Documento</th><th>De quem é</th></tr></thead><tbody>${sts
    .map(
      (s) => `<tr><td><div class="desc">${esc(host.docTitle(s.id))}</div><div class="muted small">arquivo ${esc(s.fileName)} · ${s.txs.length} lançamentos · ${s.kind === 'fatura' ? 'de quem é este cartão (compras sem nome reconhecido ficam com essa pessoa)' : 'de quem é esta conta (as entradas viram renda dessa pessoa)'}</div></td><td>${ownerSelect(data, s.id)}</td></tr>`,
    )
    .join('')}</tbody></table></div>`;
}

function holdersCard(data: AppData): string {
  const det = detectedHolders(data);
  if (!det.length) return '';
  const people = data.people ?? [];
  return `<section class="card"><header><h2>Portadores nas faturas</h2><span class="sub">quem usou cada cartão</span></header>
    <ul class="list">${det
      .map(
        (d) => `<li class="rcv-person"><span>${esc(d.label)} <span class="muted">· ${plural(d.count, 'lançamento')}</span></span>
        <select data-action="fam-holder" data-holder="${esc(d.holder ?? '')}" data-card="${esc(d.card ?? '')}" aria-label="De quem é ${esc(d.label)}">
          <option value="">${d.person ? '' : 'dono da fatura'}</option>${people.map((p) => `<option value="${esc(p.id)}"${p.id === d.person ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
        </select></li>`,
      )
      .join('')}</ul>
    <p class="note">Escolher uma pessoa aqui adiciona o nome ou o final do cartão ao cadastro dela.</p></section>`;
}

/** Tira a pessoa e tudo que aponta para ela (rendas, donos, anotações, quem paga, cartão da casa). */
export function forgetPerson(data: AppData, id: string): void {
  data.people = (data.people ?? []).filter((x) => x.id !== id);
  for (const [k, v] of Object.entries(data.owners ?? {})) if (v === id) delete data.owners![k];
  for (const n of Object.values(data.notes ?? {})) if (n.person === id) delete n.person;
  if (data.house) {
    const gone = new Set(data.house.incomes.filter((s) => s.person === id).map((s) => s.id));
    data.house.incomes = data.house.incomes.filter((s) => !gone.has(s.id));
    for (const [k, v] of Object.entries(data.house.incomeKeys)) if (gone.has(v)) delete data.house.incomeKeys[k];
    for (const m of Object.values(data.house.received)) for (const g of gone) delete m[g];
    data.house.allowances = (data.house.allowances ?? []).filter((a) => a.person !== id);
    for (const b of data.house.bills ?? []) if (b.payer === id) delete b.payer;
    for (const k of ['houseAccounts', 'personalOnCard'] as const) {
      const list = (data.house[k] ?? []).filter((x) => x !== id);
      if (list.length) data.house[k] = list;
      else delete data.house[k];
    }
  }
}

export function renderFamily(host: FamilyHost): string {
  const data = host.data();
  const people = data.people ?? [];
  const head = `<div class="page-head"><div><h1>Família</h1><div class="meta">Quem gastou e quem recebeu, separando o cartão pelos portadores e a conta pelo dono de cada extrato.</div></div>${people.length ? host.monthPicker() : ''}</div>`;
  if (!people.length) return `${head}<div class="stack">${setupCard(data)}</div>`;
  const month = host.month();
  const rules = parseRules(data.rulesText).rules;
  const m = month ? monthView(data, month, rules) : undefined;
  const rows = m?.people ?? [];
  if (!rows.some((r) => r.id === ui.focus)) ui.focus = rows[0]?.id ?? '';
  const focus = rows.find((r) => r.id === ui.focus);
  const total = m?.spend ?? 0;
  const noOwner = data.statements.filter((s) => !data.owners?.[s.id]).length;
  const internalRows = rows.filter((r) => r.sentInternal || r.receivedInternal);
  return `${head}
  <div class="stack">
    ${noOwner ? `<div class="callout warn"><span class="ico">●</span><span>${plural(noOwner, 'fatura ou extrato está', 'faturas e extratos estão')} sem pessoa definida — os gastos ficam em “Sem pessoa definida”. Escolha abaixo em “De quem é cada fatura e extrato”, ou marque todos os sem dono de uma vez: <select data-action="fam-owner-all" aria-label="Marcar os sem dono como de"><option value="">Marcar os sem dono como de…</option>${people.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></span></div>` : ''}
    ${rows.length ? `<div class="grid kpis">${rows.map((r) => personCard(r, total, r.id === ui.focus)).join('')}</div>` : `<p class="muted">Nada em ${month ? monthLabel(month) : 'este mês'}.</p>`}
    <div class="grid two">
      ${
        focus
          ? `<section class="card"><header><h2>${esc(focus.name)} · categorias</h2><span class="sub">${month ? monthLabel(month) : ''}</span></header>${hbars(focus.byCategory, { total: focus.spend, max: 12 })}</section>
             <section class="card"><header><h2>${esc(focus.name)} · onde mais gastou</h2></header>${hbars(focus.topMerchants, { total: focus.spend })}
             ${internalRows.length ? `<p class="note">Entre vocês no mês: ${internalRows.map((r) => `${esc(r.name)} mandou ${brl(r.sentInternal)} e recebeu ${brl(r.receivedInternal)}`).join('; ')}. Isso não entra em gasto nem renda.</p>` : ''}</section>`
          : ''
      }
    </div>
    <div class="grid two">
      <section class="card"><header><h2>Quem é quem</h2></header>${peopleTable(people)}<h3 class="sub-h">Adicionar pessoa</h3>${addForm()}
        <p class="note">O nome como aparece na fatura serve para reconhecer quem usou o cartão e os Pix entre vocês (precisa do nome e do sobrenome). Um lançamento específico pode ser trocado de pessoa pelo botão “Anotar”.</p></section>
      <section class="card"><header><h2>De quem é cada fatura e extrato</h2></header>${docsTable(data, host)}</section>
    </div>
    ${host.extra?.() ?? ''}
    ${holdersCard(data)}
  </div>`;
}

/** Cartão "Por pessoa" no Início. */
export function homeFamilyCard(rows: PersonMonth[], total: number): string {
  if (!rows.length) return '';
  const bars = rows.filter((r) => r.spend > 0).map((r) => ({ label: r.name, value: r.spend, count: r.count, hint: r.income ? `Entradas: ${brl(r.income)}` : undefined }));
  const income = rows.filter((r) => r.income).map((r) => `${esc(r.name)} ${brl(r.income)}`).join(' · ');
  return `<section class="card"><header><h2>Por pessoa</h2><button class="btn small" data-action="tab" data-value="familia">Família</button></header>
    ${hbars(bars, { total })}
    ${income ? `<p class="note">Entradas: ${income}</p>` : ''}</section>`;
}

/** Opções de pessoa para a janela de anotações. */
export function personOptions(data: AppData, selected: string | undefined, auto: string): string {
  return `<option value="">Automático (${esc(auto ? personName(data, auto) : 'sem pessoa definida')})</option>${(data.people ?? [])
    .map((p) => `<option value="${esc(p.id)}"${p.id === selected ? ' selected' : ''}>${esc(p.name)}</option>`)
    .join('')}`;
}

export function familyAction(action: string, el: HTMLElement, host: FamilyHost): boolean {
  const data = host.data();
  switch (action) {
    case 'fam-add': {
      const val = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
      const name = val('fam-name').trim();
      if (!name) {
        toast('Digite o nome.', 'error');
        document.getElementById('fam-name')?.focus();
        return true;
      }
      if ((data.people ?? []).some((p) => norm(p.name) === norm(name))) {
        toast(`${name} já está cadastrado.`, 'error');
        return true;
      }
      (data.people ??= []).push({ id: newId('p'), name: name.slice(0, 60), aliases: parseTags(val('fam-aliases')), cards: cardsOf(val('fam-cards')) });
      host.persist();
      host.rerender();
      toast(`${name} adicionado.`);
      document.getElementById('fam-name')?.focus();
      return true;
    }
    case 'fam-del': {
      // (a limpeza fica em forgetPerson, usada também na configuração inicial)
      const p = data.people?.find((x) => x.id === el.dataset.value);
      if (!p) return true;
      const paid = (data.house?.bills ?? []).filter((b) => b.payer === p.id);
      const lastHouse = (data.house?.houseAccounts ?? []).length === 1 && data.house!.houseAccounts![0] === p.id;
      const msg = `Remover ${p.name}? As rendas cadastradas dessa pessoa são apagadas.${lastHouse ? ' Ela é a dona do cartão da casa: sem ninguém marcado, todos os cartões passam a contar como da casa (marque outro em “Dinheiro da casa e pessoal”).' : ''} Os lançamentos anotados para ela voltam para o dono do cartão ou do documento (ou ficam sem pessoa definida).${paid.length ? ` As contas pessoais que ela paga (${paid.map((b) => b.name).join(', ')}) voltam a ser contas da casa.` : ''}`;
      if (!confirm(msg)) return true;
      forgetPerson(data, p.id);
      host.persist();
      host.rerender();
      return true;
    }
    case 'fam-focus':
      ui.focus = el.dataset.value ?? '';
      host.rerender();
      return true;
  }
  return false;
}

function cardsOf(s: string): string[] {
  return [...new Set(s.split(/[,;\s]+/).map((x) => x.replace(/\D/g, '').slice(-4)).filter((x) => x.length === 4))];
}

export function familyChange(action: string, el: HTMLInputElement | HTMLSelectElement, host: FamilyHost): boolean {
  const data = host.data();
  switch (action) {
    case 'fam-edit': {
      const p = data.people?.find((x) => x.id === el.dataset.key);
      if (!p) return true;
      const f = el.dataset.field;
      if (f === 'name') {
        if (!el.value.trim()) {
          el.value = p.name;
          return true;
        }
        p.name = el.value.trim().slice(0, 60);
      } else if (f === 'aliases') p.aliases = parseTags(el.value);
      else if (f === 'cards') p.cards = cardsOf(el.value);
      host.persist();
      setTimeout(() => host.rerender(), 0);
      return true;
    }
    case 'fam-owner-all': {
      if (!el.value) return true;
      const owners = (data.owners ??= {});
      let n = 0;
      for (const st of data.statements)
        if (!owners[st.id]) {
          owners[st.id] = el.value;
          n++;
        }
      host.persist();
      host.rerender();
      toast(`${plural(n, 'fatura/extrato marcado', 'faturas/extratos marcados')} como de ${data.people?.find((p) => p.id === el.value)?.name ?? ''}.`);
      return true;
    }
    case 'fam-owner': {
      const owners = (data.owners ??= {});
      if (el.value) owners[el.dataset.key!] = el.value;
      else delete owners[el.dataset.key!];
      host.persist();
      host.rerender();
      return true;
    }
    case 'fam-holder': {
      const p = data.people?.find((x) => x.id === el.value);
      const holder = el.dataset.holder;
      const card = el.dataset.card;
      // tira o portador/cartão de quem tinha
      for (const q of data.people ?? []) {
        if (holder) q.aliases = q.aliases.filter((a) => norm(a) !== norm(holder));
        if (card && !holder) q.cards = q.cards.filter((c) => c !== card);
      }
      if (p) {
        if (holder) p.aliases.push(holder);
        else if (card) p.cards.push(card);
      }
      host.persist();
      host.rerender();
      return true;
    }
  }
  return false;
}

export { NO_PERSON };
