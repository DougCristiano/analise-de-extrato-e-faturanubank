// Configuração inicial guiada: pessoas, renda, guardado hoje, "vocês têm…", contas fixas, metas por área e importar.
// ("Vocês têm…" vem antes das contas: sem filhos a Escola nem aparece; com carro a parcela já está na lista.)
// Cada passo grava ao avançar; todos podem ser pulados e refeitos depois (Configurações → Refazer a configuração inicial).
import { forgetPerson } from './people.ts';
import type { AppData, Bill, Car } from '../core/types.ts';
import { brl, decimalBR } from '../core/format.ts';
import { ensureHouse, houseOf, OTHER_AREA, SUGGESTED_SAVE, SUGGESTED_TARGETS } from '../core/house.ts';
import { emptyReserve } from '../core/houseplan.ts';
import { newCar, newTrack } from '../core/car.ts';
import { newId } from '../core/planning.ts';
import { norm, parseMoney } from '../core/text.ts';
import { esc, toast } from './dom.ts';
import { whenSelect } from './when.ts';
import { type DayRule, parseWhen } from '../core/businessday.ts';

export interface SetupHost {
  data(): AppData;
  persist(): void;
  rerender(): void;
  go(tab: string): void;
}

export const SETUP_KEY = 'raiox:config:feita';
const STEPS = ['Pessoas e renda', 'Metas por área', 'Contas fixas', 'Documentos'];
/** passo em andamento (e as respostas sim/não), para retomar se a página for fechada no meio */
const STEP_KEY = 'raiox:config:passo';
const PETS_AREA = 'pets';
const PETS_CAT = 'Pets e veterinário';

const ui = { step: 0, extraPeople: 0, extraBills: 2, car: '' as '' | 'sim' | 'nao', pets: '' as '' | 'sim' | 'nao', kids: '' as '' | 'sim' | 'nao' };

const BILL_PRESETS: { name: string; day?: number; ph: string; range?: boolean; kids?: boolean; variable?: boolean }[] = [
  { name: 'Aluguel', ph: '1.800,00' },
  { name: 'Condomínio', ph: '600,00' },
  { name: 'Luz', variable: true, ph: '250,00' },
  { name: 'Água', variable: true, ph: '120,00' },
  { name: 'Gás', variable: true, ph: '90,00' },
  { name: 'Internet', ph: '110,00' },
  { name: 'Celular', ph: '60,00' },
  { name: 'Plano de saúde', ph: '900,00' },
  { name: 'Escola', ph: '900,00', range: true, kids: true },
];

function lsGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function lsSet(k: string, v: string | null): void {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* sem armazenamento */
  }
}

const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const money = (c?: number) => (c ? decimalBR(c) : '');
const val = (id: string) => (document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null)?.value.trim() ?? '';
const all = (sel: string) => [...document.querySelectorAll<HTMLInputElement>(sel)];

/** Casa nova, sem nada: abre a configuração inicial em vez do painel vazio. */
export function shouldSetup(data: AppData): boolean {
  if (lsGet(SETUP_KEY)) return false;
  return !data.statements.length && !(data.people ?? []).length && !houseOf(data).incomes.length && !(data.manual ?? []).length;
}

/** Configuração deixada no meio (página fechada ou recarregada): volta ao passo em que parou. */
export function resumeSetup(): boolean {
  if (lsGet(SETUP_KEY)) return false;
  try {
    const j = JSON.parse(lsGet(STEP_KEY) ?? 'null') as { step?: unknown; car?: unknown; pets?: unknown; kids?: unknown } | null;
    const n = Number(j?.step);
    if (!j || !Number.isInteger(n) || n < 1 || n >= STEPS.length) return false;
    const yn = (x: unknown) => (x === 'sim' || x === 'nao' ? x : '');
    Object.assign(ui, { step: n, car: yn(j.car), pets: yn(j.pets), kids: yn(j.kids) });
    return true;
  } catch {
    return false;
  }
}

/** Depois de apagar tudo: esquece que a casa já foi configurada, para a configuração inicial abrir de novo. */
export function resetSetup(): void {
  for (const k of [SETUP_KEY, STEP_KEY, 'raiox:passos:fechado', 'raiox:backup:first', 'raiox:backup:last', 'raiox:backup:snooze', 'raiox:data:anterior']) lsSet(k, null);
  ui.car = '';
  ui.pets = '';
  ui.kids = '';
  startSetup();
}

export function startSetup(): void {
  ui.step = 0;
  ui.extraPeople = 0;
  ui.extraBills = 2;
}

function totalIncome(data: AppData): number {
  return houseOf(data).incomes.reduce((s, x) => s + x.amount, 0);
}

// ---------------------------------------------------------------------------
// Passos
// ---------------------------------------------------------------------------

function stepPeople(data: AppData): string {
  const people = data.people ?? [];
  const rows = [
    ...people.map((p, i) => `<div class="setup-row"><input type="text" class="setup-person" data-id="${esc(p.id)}" value="${esc(p.name)}" maxlength="60" aria-label="Pessoa ${i + 1}"><button class="btn small" data-action="setup-person-del" data-value="${esc(p.id)}" aria-label="Remover ${esc(p.name)}">×</button></div>`),
    ...Array.from({ length: Math.max(people.length ? 0 : 2, ui.extraPeople) }, (_, i) => `<div class="setup-row"><input type="text" class="setup-person" value="" maxlength="60" placeholder="${people.length + i === 0 ? 'seu nome' : 'nome'}" aria-label="Nova pessoa"></div>`),
  ];
  return `<h2>Quem mora na casa?</h2>
    <p class="muted">Quem ganha ou gasta: você, cônjuge, filhos que têm cartão ou mesada. Os outros dá para pôr depois.</p>
    <div class="stack-s">${rows.join('')}</div>
    <button class="btn small" data-action="setup-person-add">+ Pessoa</button>`;
}

function stepIncome(data: AppData): string {
  const people = data.people ?? [];
  if (!people.length) return `<h2>Quanto cada um ganha?</h2><p class="muted">Digite os nomes acima e toque em <button class="btn small primary" data-action="setup-person-add">Mostrar a renda</button>.</p>`;
  const house = houseOf(data);
  return `<h2>Quanto cada um ganha por mês?</h2>
    <p class="muted">Salário, pensão, aluguel recebido, bico fixo… É a base de todas as porcentagens. Quando o extrato chegar, o app confere o que de fato caiu.</p>
    ${people
      .map((p) => {
        const inc = house.incomes.filter((x) => x.person === p.id);
        const row = (id: string, name: string, amount: number | undefined, day: number | undefined, rule?: DayRule) => `<div class="setup-row setup-inc" data-person="${esc(p.id)}"${id ? ` data-id="${esc(id)}"` : ''}>
          <input type="text" class="si-name" value="${esc(name)}" placeholder="Salário" maxlength="60" aria-label="Renda de ${esc(p.name)}">
          <input type="text" class="si-amount num" inputmode="decimal" value="${money(amount)}" placeholder="valor por mês" aria-label="Valor por mês">
          ${whenSelect('class="si-day"', day, rule, 'Quando cai', 'quando cai')}
        </div>`;
        return `<h3>${esc(p.name)}</h3>${inc.map((x) => row(x.id, x.name, x.amount, x.day, x.dayRule)).join('')}${row('', inc.length ? '' : 'Salário', undefined, undefined)}
          <button class="btn small" data-action="setup-inc-add" data-value="${esc(p.id)}">+ Outra renda de ${esc(p.name)}</button>`;
      })
      .join('')}
    <p class="note">Deixe o valor vazio para quem não tem renda. Aposentadoria e pensão, salário e aluguel recebido…: cada uma numa linha (“+ Outra renda”). Em “quando cai” dá para escolher dia fixo, 5º dia útil ou último dia útil (o app calcula a data de cada mês, sem fins de semana e feriados nacionais).</p>`;
}

function stepSaved(data: AppData): string {
  const r = houseOf(data).reserve;
  return `<h3>Quanto vocês têm guardado hoje? <span class="muted small">(opcional)</span></h3>
    <p class="muted">Poupança, reserva, investimentos: o total de hoje é o ponto de partida do Guardado. Daqui para a frente, o que for guardado entra em cima.</p>
    <div class="filters exp-filters">
      <label class="field"><span>Guardado hoje (R$)</span><input type="text" id="setup-initial" inputmode="decimal" value="${money(r?.initial)}" placeholder="0,00"></label>
      <label class="field"><span>Quanto querem juntar na reserva (R$, opcional)</span><input type="text" id="setup-goal" inputmode="decimal" value="${money(r?.goal)}" placeholder="ex.: 6 meses de gastos"></label>
    </div>
    <p class="note">Quanto guardar por mês (em % da renda) é a linha “Guardar” da tabela acima.</p>`;
}

function payerSel(data: AppData, cur?: string): string {
  const people = data.people ?? [];
  if (!people.length) return '';
  return `<select class="sb-payer" aria-label="Quem paga"><option value="">a casa paga</option>${people.map((x) => `<option value="${esc(x.id)}"${x.id === cur ? ' selected' : ''}>pessoal de ${esc(x.name)}</option>`).join('')}</select>`;
}

function stepBills(data: AppData): string {
  const bills = houseOf(data).bills ?? [];
  const has = (n: string) => bills.some((b) => norm(b.name) === norm(n));
  const row = (b: { id?: string; name: string; amount?: number; day?: number; dayRule?: DayRule; from?: string; until?: string; ph?: string; range?: boolean; payer?: string; onCard?: boolean; variable?: boolean }) => `<div class="setup-row setup-bill"${b.id ? ` data-id="${esc(b.id)}"` : ''}>
      <input type="text" class="sb-name" value="${esc(b.name)}" placeholder="outra conta" maxlength="60" aria-label="Conta">
      <input type="text" class="sb-amount num" inputmode="decimal" value="${money(b.amount)}" placeholder="${esc(b.ph ?? '0,00')}" aria-label="Valor de ${esc(b.name || 'outra conta')}">
      ${whenSelect('class="sb-day"', b.day, b.dayRule, 'Vencimento', 'vence')}
      ${b.range || b.from || b.until ? `<span class="setup-range"><span class="muted small">de</span><input type="month" class="sb-from" value="${esc(b.from ?? '')}" aria-label="Vale a partir de"><span class="muted small">até</span><input type="month" class="sb-until" value="${esc(b.until ?? '')}" aria-label="Vale até"></span>` : ''}
      ${payerSel(data, b.payer)}<label class="check small"><input type="checkbox" class="sb-oncard"${b.onCard ? ' checked' : ''}> vem no cartão</label>
      <label class="check small" title="Luz, água, gás: o valor muda todo mês. O app usa a média dos últimos pagamentos como previsto."><input type="checkbox" class="sb-variable"${b.variable ? ' checked' : ''}> valor varia</label>
      ${b.id ? `<button class="btn small" data-action="setup-bill-del" data-value="${esc(b.id)}" aria-label="Remover ${esc(b.name)}">×</button>` : ''}
    </div>`;
  const presets = BILL_PRESETS.filter((p) => !has(p.name) && !(p.kids && ui.kids === 'nao'));
  return `<h2>Quais contas fixas a casa paga?</h2>
    <p class="muted">Preencha só as que existem: valor e dia do vencimento. As vazias são ignoradas. Escola e contratos podem valer só de um mês até outro.</p>
    <div class="stack-s">${bills.filter((b) => !b.car).map((b) => row(b)).join('')}${presets.map((p) => row({ name: p.name, ph: p.ph, range: p.range })).join('')}${Array.from({ length: ui.extraBills }, () => row({ name: '' })).join('')}</div>
    <button class="btn small" data-action="setup-bill-add">+ Outra conta</button>
    ${(data.people ?? []).length ? `<h3>De quem é o cartão da casa?</h3><p class="muted small">O cartão que paga o mercado e as contas que “vêm no cartão”. Dá para mudar depois em Família.</p><div class="menu-toggles">${(data.people ?? []).map((x) => `<label class="check"><input type="checkbox" class="sb-ha" value="${esc(x.id)}"${(houseOf(data).houseAccounts ?? []).includes(x.id) ? ' checked' : ''}> ${esc(x.name)}</label>`).join('')}</div>` : ''}
    <p class="note"><b>Quem paga</b>: conta pessoal (academia, plano de uma pessoa) sai do dinheiro pessoal dela, não da casa. <b>Vem no cartão</b>: a conta é cobrada na fatura do cartão, então não soma de novo. Depois de importar o extrato, a conta fica “paga” sozinha quando o pagamento aparece (dá para dizer o trecho do extrato em Contas da casa).</p>`;
}

function yesNo(name: string, cur: string, label: string): string {
  return `<div class="setup-yn"><span>${label}</span><span class="row-actions"><button class="btn small${cur === 'sim' ? ' primary' : ''}" data-action="setup-yn" data-key="${name}" data-value="sim">Sim</button><button class="btn small${cur === 'nao' ? ' primary' : ''}" data-action="setup-yn" data-key="${name}" data-value="nao">Não</button></span></div>`;
}

function stepHave(data: AppData): string {
  const car = (data.cars ?? [])[0];
  const pets = (data.tracks ?? []).find((t) => t.otherCats?.includes(PETS_CAT));
  if (!ui.car && car) ui.car = 'sim';
  if (!ui.pets && pets) ui.pets = 'sim';
  const carForm = car
    ? `<p class="muted">Já cadastrado: <b>${esc(car.name)}</b>. Os detalhes ficam em Meu carro.</p>`
    : `<div class="filters exp-filters">
        <label class="field"><span>Apelido</span><input type="text" id="setup-car-name" value="Meu carro" maxlength="60"></label>
        <label class="field"><span>Parcela do financiamento (R$, se houver)</span><input type="text" id="setup-car-loan" inputmode="decimal" placeholder="0,00"></label>
        <label class="field"><span>Número de parcelas</span><input type="number" id="setup-car-count" min="1" max="120" placeholder="ex.: 48"></label>
        <label class="field"><span>Vencimento da 1ª parcela</span><input type="date" id="setup-car-first"></label>
        <label class="field"><span>Como a parcela aparece no extrato (opcional)</span><input type="text" id="setup-car-match" placeholder="ex.: banco volkswagen" maxlength="80"></label>
      </div>`;
  const petsForm = pets
    ? `<p class="muted">Já existe a aba <b>${esc(pets.name)}</b>${pets.members?.length ? ` (${pets.members.map(esc).join(', ')})` : ''}.</p>`
    : `<div class="filters exp-filters">
        <label class="field"><span>Nomes (separe por vírgula)</span><input type="text" id="setup-pets-names" placeholder="ex.: Thor, Mel" maxlength="200"></label>
        <label class="field"><span>Nome da aba</span><input type="text" id="setup-pets-tab" value="Pets" maxlength="60"></label>
      </div><p class="note">Os gastos de pet entram sozinhos (ração, banho, veterinário…). Para separar por animal, depois, na aba, escolha “De quem” em cada custo.</p>`;
  const open = !!(ui.car || ui.pets || ui.kids);
  return `<details class="how setup-have"${open ? ' open' : ''}><summary>Vocês têm carro, animais ou filhos? <span class="muted small">(opcional)</span></summary>
    <p class="muted">Cada “sim” cria a tela daquilo, já preenchida; cada “não” deixa fora do menu e das metas (dá para mudar em Configurações).</p>
    <section class="card">${yesNo('car', ui.car, 'Carro (ou moto)?')}<div class="setup-more" data-key="car"${ui.car === 'sim' ? '' : ' hidden'}>${carForm}</div></section>
    <section class="card">${yesNo('pets', ui.pets, 'Animais de estimação?')}<div class="setup-more" data-key="pets"${ui.pets === 'sim' ? '' : ' hidden'}>${petsForm}</div></section>
    <section class="card">${yesNo('kids', ui.kids, 'Filhos ou dependentes?')}<p class="note">Com “sim”, a área Crianças entra nas metas e a Escola aparece nas contas fixas; com “não”, as duas saem da configuração.</p></section></details>`;
}

/** Áreas que fazem sentido para esta casa (sem carro, sem filhos: ficam fora da lista de metas). */
function areaList(data: AppData) {
  const house = houseOf(data);
  return house.areas.filter((a) => !(a.id === 'criancas' && ui.kids === 'nao') && !(a.id === 'automoveis' && ui.car === 'nao' && !(data.cars ?? []).length));
}

function stepTargets(data: AppData): string {
  const house = houseOf(data);
  const inc = totalIncome(data);
  const billsTotal = (house.bills ?? []).filter((b) => !b.from || b.from <= thisMonth()).reduce((s, b) => s + b.amount, 0);
  const areas = areaList(data);
  const shown = new Set(areas.map((a) => a.id));
  const row = (id: string, name: string, v: number | undefined, sub = '', personal?: boolean) => `<tr data-area="${esc(id)}"${id === '__save' || shown.has(id) ? '' : ' hidden'}><td>${esc(name)}${sub ? `<div class="muted small">${sub}</div>` : ''}</td>
      <td>${id === '__save' || id === OTHER_AREA ? '' : `<label class="check small"><input type="checkbox" class="setup-personal" data-key="${esc(id)}"${personal ? ' checked' : ''}> de cada um</label>`}</td>
      <td class="right"><input type="text" class="setup-pct num right" data-action="setup-pct" data-key="${esc(id)}" inputmode="decimal" value="${v ?? ''}" placeholder="—" aria-label="% para ${esc(name)}" style="width:5em"> %</td>
      <td class="num right"><span class="setup-brl" data-key="${esc(id)}">${inc && v ? brl(Math.round((inc * v) / 100)) : '—'}</span></td></tr>`;
  const sumNow = areas.reduce((s, a) => s + (a.target ?? 0), 0) + (house.saveTarget ?? 0);
  return `<h2>Quanto gastar em cada área?</h2>
    ${stepHave(data)}
    <p class="muted">Em % da renda${inc ? ` (${brl(inc)} por mês): ao digitar a %, o valor em reais aparece ao lado` : ''}. A Divisão do salário mostra cada área contra a meta e avisa quando passa.</p>
    ${inc && billsTotal ? `<p class="callout info">As contas fixas que você cadastrou somam <b>${brl(billsTotal)}</b> = <b>${Math.round((billsTotal * 100) / inc)}%</b> da renda. Moradia e as áreas dessas contas precisam de pelo menos isso.</p>` : ''}
    <div class="row-actions"><button class="btn small" data-action="setup-suggest">Usar a sugestão (90% nas áreas, 10% guardado)</button><button class="btn small" data-action="setup-unknown">Ainda não sei</button></div>
    <div class="table-wrap"><table class="data"><thead><tr><th>Área</th><th></th><th class="right">Meta</th><th class="right">Por mês</th></tr></thead><tbody>
      ${house.areas.map((a) => row(a.id, a.name, shown.has(a.id) ? a.target : undefined, a.categories.slice(0, 4).join(', '), a.personal)).join('')}
      ${row('__save', 'Guardar', house.saveTarget, 'reserva e objetivos')}
    </tbody><tfoot><tr><td><b>Total</b></td><td></td><td class="right"><b id="setup-sum">${sumNow}%</b></td><td class="num right"><span id="setup-sum-brl">${inc ? brl(Math.round((inc * sumNow) / 100)) : '—'}</span></td></tr></tfoot></table></div>
    <p class="note" id="setup-sum-note">${sumNote(sumNow)}</p>
    <p class="note">A mesma % vale para todos: cada pessoa põe esse pedaço da própria renda. <b>De cada um</b>: a área que cada pessoa gasta por conta própria (lazer, roupa…); a parte dela vira o dinheiro pessoal depositado para ela. As outras áreas são da casa.</p>
    <p class="note">“Ainda não sei”: o app deixa sem meta e, depois de alguns meses de faturas, oferece na Divisão do salário metas pelo que a casa gasta de verdade.</p>`;
}

function sumNote(total: number): string {
  if (!total) return 'Sem metas por enquanto.';
  if (total < 100) return `Você distribuiu ${total}%: sobram ${100 - total}% sem destino.`;
  if (total > 100) return `Passou ${total - 100}% da renda: alguma área precisa diminuir.`;
  return 'Fechou 100% da renda.';
}

function stepImport(data: AppData): string {
  const n = data.statements.length;
  return `<h2>Agora, as faturas e os extratos</h2>
    <p class="muted">Arraste ou escolha as faturas do cartão e os extratos da conta (PDF, CSV ou OFX do Nubank; planilhas de outros bancos). Pode mandar vários meses de uma vez. Com as contas cadastradas, o app reconhece os pagamentos no extrato. O depósito do salário aparece em Renda como “entrada” na primeira vez: é só dizer de quem é, e nos próximos meses ele reconhece sozinho.</p>
    ${n ? `<p class="callout ok">${n === 1 ? '1 documento importado' : `${n} documentos importados`}.</p>` : ''}
    <div class="row-actions"><button class="btn primary" data-action="import">${n ? 'Importar mais' : 'Importar documentos'}</button><button class="btn" data-action="setup-finish">${n ? 'Ver o painel' : 'Importar depois'}</button></div>
    <p class="note">Tudo fica só neste aparelho. Dá para refazer esta configuração em Configurações.</p>`;
}

export function renderSetup(host: SetupHost): string {
  const data = host.data();
  const body = [(d: AppData) => `${stepPeople(d)}<hr>${stepIncome(d)}`, (d: AppData) => `${stepTargets(d)}<hr>${stepSaved(d)}`, stepBills, stepImport][ui.step](data);
  saveProgress();
  const last = ui.step === STEPS.length - 1;
  return `<div class="page-head"><div><h1>Configurar a casa</h1><div class="meta">Passo ${ui.step + 1} de ${STEPS.length}: ${STEPS[ui.step]}. Tudo pode ser pulado e mudado depois.</div></div></div>
    <ol class="setup-steps" aria-label="Passos">${STEPS.map((s, i) => `<li class="${i < ui.step ? 'done' : i === ui.step ? 'cur' : ''}"><button class="btn small" data-action="setup-go" data-value="${i}"${i === ui.step ? ' aria-current="step"' : ''}>${i + 1}. ${s}</button></li>`).join('')}</ol>
    <div class="stack"><section class="card setup">${body}
      ${last ? '' : `<div class="row-actions setup-nav">${ui.step ? '<button class="btn" data-action="setup-back">Voltar</button>' : ''}<button class="btn" data-action="setup-skip">Pular</button><button class="btn primary" data-action="setup-next">Próximo</button></div>`}
    </section>
    ${ui.step === 0 && !data.statements.length ? '<p class="muted center">Prefere começar pelos documentos? <button class="btn small" data-action="import">Importar documentos</button> ou <button class="btn small" data-action="setup-finish">Pular a configuração</button> (dá para configurar depois em Configurações).</p>' : ''}</div>`;
}

// ---------------------------------------------------------------------------
// Gravar cada passo (ao avançar)
// ---------------------------------------------------------------------------

function fail(msg: string, focus?: HTMLElement | null): false {
  focus?.focus();
  toast(msg, 'error');
  return false;
}

function savePeople(data: AppData): boolean {
  const people = (data.people ??= []);
  for (const el of all('.setup-person')) {
    const name = el.value.trim().slice(0, 60);
    const id = el.dataset.id;
    if (id) {
      const p = people.find((x) => x.id === id);
      if (p && name) p.name = name;
    } else if (name) {
      if (people.some((x) => norm(x.name) === norm(name))) {
        toast(`${name} já está na lista.`, 'info');
        continue;
      }
      people.push({ id: newId('p'), name, aliases: [], cards: [] });
    }
  }
  if (!people.length) delete data.people;
  ui.extraPeople = 0;
  return true;
}

function saveIncome(data: AppData): boolean {
  const house = ensureHouse(data);
  for (const row of all('.setup-inc')) {
    const name = (row.querySelector('.si-name') as HTMLInputElement).value.trim().slice(0, 60) || 'Salário';
    const amountEl = row.querySelector('.si-amount') as HTMLInputElement;
    const raw = amountEl.value.trim();
    const amount = raw ? parseMoney(raw) : null;
    if (raw && (amount === null || amount < 0)) return fail('Valor inválido. Use, por exemplo, 3.500,00.', amountEl);
    if (amount && amount > 100_000_000) return fail('Valor alto demais: confira (mais de R$ 1 milhão por mês).', amountEl);
    const when = parseWhen((row.querySelector('.si-day') as HTMLSelectElement).value);
    const id = row.dataset.id;
    const cur = id ? house.incomes.find((x) => x.id === id) : undefined;
    if (cur) {
      if (amount === null) house.incomes = house.incomes.filter((x) => x.id !== id);
      else {
        cur.name = name;
        cur.amount = amount;
        delete cur.day;
        delete cur.dayRule;
        Object.assign(cur, when);
      }
    } else if (amount) house.incomes.push({ id: newId('r'), person: row.dataset.person!, name, amount, ...when });
  }
  return true;
}

function saveSaved(data: AppData): boolean {
  const ini = val('setup-initial');
  const goal = val('setup-goal');
  const i = ini ? parseMoney(ini) : 0;
  const g = goal ? parseMoney(goal) : undefined;
  if (i === null || i < 0) return fail('Valor guardado inválido. Use, por exemplo, 12.000,00.', document.getElementById('setup-initial'));
  if (g === null || (g !== undefined && g < 0)) return fail('Valor da reserva inválido.', document.getElementById('setup-goal'));
  const house = ensureHouse(data);
  if (!i && !g && !house.reserve) return true;
  const r = (house.reserve ??= emptyReserve());
  r.initial = i;
  if (g) r.goal = g;
  else delete r.goal;
  return true;
}

function saveBills(data: AppData): boolean {
  const house = ensureHouse(data);
  const bills: Bill[] = (house.bills ??= []);
  // dois nomes iguais somariam a mesma conta duas vezes
  const seen = new Map<string, string>();
  for (const row of all('.setup-bill')) {
    const nameEl = row.querySelector('.sb-name') as HTMLInputElement;
    const amt = (row.querySelector('.sb-amount') as HTMLInputElement).value.trim();
    const nm = norm(nameEl.value.trim());
    if (!nm || (!amt && !row.dataset.id)) continue;
    if (seen.has(nm)) return fail(`Há duas contas “${nameEl.value.trim()}”. Use nomes diferentes (ex.: “${nameEl.value.trim()} 2”) ou remova uma.`, nameEl);
    seen.set(nm, row.dataset.id ?? '');
  }
  for (const row of all('.setup-bill')) {
    const name = (row.querySelector('.sb-name') as HTMLInputElement).value.trim().slice(0, 60);
    const amountEl = row.querySelector('.sb-amount') as HTMLInputElement;
    const raw = amountEl.value.trim();
    const amount = raw ? parseMoney(raw) : null;
    if (raw && (amount === null || amount < 0)) return fail('Valor inválido. Use, por exemplo, 1.800,00.', amountEl);
    if (amount && amount > 100_000_000) return fail('Valor alto demais: confira (mais de R$ 1 milhão por mês).', amountEl);
    const when = parseWhen((row.querySelector('.sb-day') as HTMLSelectElement).value);
    const from = (row.querySelector('.sb-from') as HTMLInputElement | null)?.value ?? '';
    const until = (row.querySelector('.sb-until') as HTMLInputElement | null)?.value ?? '';
    if (from && until && from > until) return fail(`${name || 'Conta'}: o “até” está antes do “de”.`, row.querySelector('.sb-until') as HTMLElement);
    const payer = (row.querySelector('.sb-payer') as HTMLSelectElement | null)?.value ?? '';
    const onCard = !!(row.querySelector('.sb-oncard') as HTMLInputElement | null)?.checked;
    const variable = !!(row.querySelector('.sb-variable') as HTMLInputElement | null)?.checked;
    const extra = { ...(variable ? { variable: true } : {}), ...when, ...(/^\d{4}-\d{2}$/.test(from) ? { from } : {}), ...(/^\d{4}-\d{2}$/.test(until) ? { until } : {}), ...(payer && (data.people ?? []).some((x) => x.id === payer) ? { payer } : {}), ...(onCard ? { onCard: true } : {}) };
    const id = row.dataset.id;
    const cur = id ? bills.find((b) => b.id === id) : undefined;
    if (cur) {
      if (amount === null) {
        toast(`${cur.name}: o valor ficou vazio, então a conta continua com ${brl(cur.amount)}. Para tirar a conta, use o ×.`, 'info');
        continue;
      }
      cur.name = name || cur.name;
      cur.amount = amount;
      delete cur.day;
      delete cur.dayRule;
      delete cur.from;
      delete cur.until;
      delete cur.payer;
      delete cur.onCard;
      delete cur.variable;
      Object.assign(cur, extra);
    } else if (amount && name) bills.push({ id: newId('c'), name, amount, keys: [], created: thisMonth(), ...extra });
    else if (amount && !name) return fail('Dê um nome à conta.', row.querySelector('.sb-name') as HTMLElement);
  }
  if (!bills.length) delete house.bills;
  if (all('.sb-ha').length) {
    const ha = all('.sb-ha').filter((x) => x.checked).map((x) => x.value);
    if (ha.length) house.houseAccounts = ha;
    else delete house.houseAccounts;
  }
  ui.extraBills = 2;
  return true;
}

function setHidden(data: AppData, tab: string, hide: boolean): void {
  const h = new Set(data.hiddenTabs ?? []);
  if (hide) h.add(tab);
  else h.delete(tab);
  if (h.size) data.hiddenTabs = [...h];
  else delete data.hiddenTabs;
}

function saveHave(data: AppData): boolean {
  const house = ensureHouse(data);
  // carro
  if (ui.car === 'sim' && !(data.cars ?? []).length) {
    const loanRaw = val('setup-car-loan');
    const loan = loanRaw ? parseMoney(loanRaw) : null;
    if (loanRaw && (loan === null || loan <= 0)) return fail('Parcela inválida. Use, por exemplo, 2.150,00.', document.getElementById('setup-car-loan'));
    const c: Car = newCar(`k:${Date.now().toString(36)}`, val('setup-car-name') || 'Meu carro', thisMonth());
    const countRaw = val('setup-car-count');
    const count = Math.round(Number(countRaw));
    if (countRaw && !(count >= 1 && count <= 120)) return fail('Número de parcelas: use de 1 a 120.', document.getElementById('setup-car-count'));
    const first = val('setup-car-first');
    const match = val('setup-car-match').slice(0, 80);
    if (loan) c.loan = { amount: loan, count: count >= 1 && count <= 120 ? count : 0, ...(/^\d{4}-\d{2}-\d{2}$/.test(first) ? { first } : {}), ...(match ? { match } : {}) };
    (data.cars ??= []).push(c);
    if (loan) {
      (house.bills ??= []).push({ id: newId('c'), name: `Parcela do carro (${c.name})`.slice(0, 60), amount: loan, keys: [], created: thisMonth(), car: c.id, ...(/^\d{4}-\d{2}-\d{2}$/.test(first) ? { day: Number(first.slice(8, 10)) } : {}), ...(match ? { match } : {}) });
    }
  }
  if (ui.car) setHidden(data, 'carro', ui.car === 'nao' && !(data.cars ?? []).length);
  // animais
  if (ui.pets === 'sim' && !(data.tracks ?? []).some((t) => t.otherCats?.includes(PETS_CAT))) {
    const t = newTrack(`t:${Date.now().toString(36)}`, 'pets', undefined, val('setup-pets-tab') || 'Pets');
    const names = [...new Set(val('setup-pets-names').split(',').map((x) => x.trim().slice(0, 60)).filter(Boolean))].slice(0, 20);
    if (names.length) t.members = names;
    t.created = thisMonth();
    (data.tracks ??= []).push(t);
  }
  if (ui.pets === 'sim' && !house.areas.some((a) => a.id === PETS_AREA)) {
    // área própria para os bichos, com a categoria de pet (sai de Pessoal e lazer)
    for (const a of house.areas) a.categories = a.categories.filter((c) => c !== PETS_CAT);
    const i = house.areas.findIndex((a) => a.id === OTHER_AREA);
    house.areas.splice(i < 0 ? house.areas.length : i, 0, { id: PETS_AREA, name: 'Pets', categories: [PETS_CAT] });
  }
  if (ui.car === 'nao' && !(data.cars ?? []).length) {
    const k = house.areas.find((a) => a.id === 'automoveis');
    if (k) delete k.target;
  }
  if (ui.kids === 'nao') {
    // sem filhos: a Escola digitada antes (com "sim") sai das contas
    const kidBills = BILL_PRESETS.filter((x) => x.kids).map((x) => norm(x.name));
    const gone = (house.bills ?? []).filter((b) => kidBills.includes(norm(b.name)));
    if (gone.length) {
      house.bills = (house.bills ?? []).filter((b) => !gone.includes(b));
      if (!house.bills.length) delete house.bills;
      toast(`Sem filhos: ${gone.map((b) => b.name).join(', ')} saiu das contas da casa.`, 'info');
    }
    const k = house.areas.find((a) => a.id === 'criancas');
    if (k) delete k.target;
  }
  return true;
}

function saveTargets(data: AppData): boolean {
  const house = ensureHouse(data);
  const label = (el: HTMLInputElement) => (el.dataset.key === '__save' ? 'Guardar' : (house.areas.find((x) => x.id === el.dataset.key)?.name ?? 'Meta'));
  // primeiro os valores inválidos (dizendo qual), depois a soma
  const rounded: string[] = [];
  for (const el of all('.setup-pct')) {
    const raw = el.value.trim().replace(',', '.');
    const x = Number(raw);
    if (raw && (!Number.isFinite(x) || x < 0 || x > 100)) return fail(`${label(el)}: use uma % de 0 a 100.`, el);
    if (raw && Math.round(x) !== x) rounded.push(`${label(el)} ${raw.replace('.', ',')}% → ${Math.round(x)}%`);
  }
  const total = all('.setup-pct').reduce((s, x) => s + (Math.round(Number(x.value.trim().replace(',', '.'))) || 0), 0);
  if (total > 100 && !confirm(`As metas somam ${total}% da renda (mais que 100%). Seguir assim mesmo?`)) return false;
  if (rounded.length) toast(`As metas são em % inteiro: ${rounded.join('; ')}.`, 'info');
  for (const el of all('.setup-pct')) {
    const raw = el.value.trim().replace(',', '.');
    const n = raw ? Math.round(Number(raw)) : undefined;
    if (el.dataset.key === '__save') {
      if (n) house.saveTarget = n;
      else delete house.saveTarget;
    } else {
      const a = house.areas.find((x) => x.id === el.dataset.key);
      if (!a) continue;
      if (n) a.target = n;
      else delete a.target;
    }
  }
  for (const el of all('.setup-personal')) {
    const a = house.areas.find((x) => x.id === el.dataset.key);
    if (!a) continue;
    if (el.checked) a.personal = true;
    else delete a.personal;
  }
  return true;
}

const SAVERS: ((d: AppData) => boolean)[] = [(d) => savePeople(d) && saveIncome(d), (d) => saveHave(d) && saveTargets(d) && saveSaved(d), saveBills, () => true];

function saveProgress(): void {
  if (!lsGet(SETUP_KEY)) lsSet(STEP_KEY, JSON.stringify({ step: ui.step, car: ui.car, pets: ui.pets, kids: ui.kids }));
}

function markDone(): void {
  lsSet(SETUP_KEY, '1');
  lsSet(STEP_KEY, null);
}

function finish(host: SetupHost): void {
  markDone();
  ui.step = 0;
  host.persist();
  host.go('plano');
}

export function setupAction(action: string, el: HTMLElement, host: SetupHost): boolean {
  if (!action.startsWith('setup-')) return false;
  const data = host.data();
  const v = el.dataset.value ?? '';
  switch (action) {
    case 'setup-next':
      if (!SAVERS[ui.step](data)) return true;
      host.persist();
      ui.step = Math.min(STEPS.length - 1, ui.step + 1);
      if (ui.step === STEPS.length - 1) markDone();
      break;
    case 'setup-skip':
      ui.step = Math.min(STEPS.length - 1, ui.step + 1);
      if (ui.step === STEPS.length - 1) markDone();
      break;
    case 'setup-back':
      // voltar também guarda o que já foi digitado neste passo
      if (!SAVERS[ui.step](data)) return true;
      host.persist();
      ui.step = Math.max(0, ui.step - 1);
      break;
    case 'setup-go': {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n >= STEPS.length) return true;
      // ir para outro passo grava o que já foi digitado neste
      if (n === ui.step) return true; // já está neste passo: não redesenha (não perde o que foi digitado)
      if (!SAVERS[ui.step](data)) return true;
      host.persist();
      ui.step = n;
      break;
    }
    case 'setup-finish':
      if (ui.step < STEPS.length - 1 && !SAVERS[ui.step](data)) return true;
      finish(host);
      return true;
    case 'setup-inc-add': {
      // já há uma linha vazia desta pessoa: é só usar ela
      const empty = all('.setup-inc').find((r) => r.dataset.person === v && !r.dataset.id && !(r.querySelector('.si-amount') as HTMLInputElement).value.trim());
      if (empty) {
        const name = empty.querySelector('.si-name') as HTMLInputElement;
        name.focus();
        if (!name.value.trim()) name.placeholder = 'ex.: Pensão';
        return true;
      }
      savePeople(data);
      if (!saveIncome(data)) return true;
      host.persist();
      break;
    }
    case 'setup-person-add':
      savePeople(data);
      if (!saveIncome(data)) return true;
      host.persist();
      ui.extraPeople = 1;
      break;
    case 'setup-person-del': {
      const p = (data.people ?? []).find((x) => x.id === v);
      if (!p) return true;
      savePeople(data); // guarda o que foi digitado nos outros campos antes de redesenhar
      if (!saveIncome(data)) return true;
      const house = houseOf(data);
      const n = house.incomes.filter((x) => x.person === v).length;
      const paid = (house.bills ?? []).filter((b) => b.payer === v);
      if (!confirm(`Remover ${p.name}${n ? ` e ${n === 1 ? 'a renda cadastrada' : `as ${n} rendas cadastradas`}` : ''}?${paid.length ? ` As contas pessoais dela (${paid.map((b) => b.name).join(', ')}) voltam a ser da casa.` : ''}`)) return true;
      forgetPerson(data, v);
      if (!(data.people ?? []).length) delete data.people;
      host.persist();
      break;
    }
    case 'setup-bill-add':
      if (!saveBills(data)) return true;
      host.persist();
      ui.extraBills = 3;
      break;
    case 'setup-bill-del': {
      if (!saveBills(data)) return true; // guarda o que foi digitado nas outras linhas antes de redesenhar
      const house = ensureHouse(data);
      house.bills = (house.bills ?? []).filter((b) => b.id !== v);
      if (!house.bills.length) delete house.bills;
      host.persist();
      break;
    }
    case 'setup-yn': {
      const k = el.dataset.key as 'car' | 'pets' | 'kids';
      if (k !== 'car' && k !== 'pets' && k !== 'kids') return true;
      ui[k] = v === 'sim' ? 'sim' : 'nao';
      // sem redesenhar: o que já foi digitado no formulário do carro/animais fica
      for (const b of document.querySelectorAll<HTMLElement>(`[data-action="setup-yn"][data-key="${k}"]`)) b.classList.toggle('primary', b.dataset.value === ui[k]);
      const more = document.querySelector<HTMLElement>(`.setup-more[data-key="${k}"]`);
      if (more) more.hidden = ui[k] !== 'sim';
      // sem filhos / sem carro: a área sai da tabela de metas (sem redesenhar)
      const areaId = k === 'kids' ? 'criancas' : k === 'car' ? 'automoveis' : '';
      const tr = areaId ? document.querySelector<HTMLElement>(`tr[data-area="${areaId}"]`) : null;
      if (tr && !(k === 'car' && (data.cars ?? []).length)) {
        tr.hidden = ui[k] === 'nao';
        const inp = tr.querySelector<HTMLInputElement>('.setup-pct');
        if (inp && tr.hidden) {
          inp.value = '';
          setupInput(inp, data);
        }
      }
      saveProgress();
      return true;
    }
    case 'setup-suggest': {
      if (!saveHave(data) || !saveSaved(data)) return true;
      const personalNow = new Set(all('.setup-personal').filter((x) => x.checked).map((x) => x.dataset.key));
      const house = ensureHouse(data);
      for (const a of house.areas) if (all('.setup-personal').length) { if (personalNow.has(a.id)) a.personal = true; else delete a.personal; }
      const keep = new Set(areaList(data).map((a) => a.id));
      for (const a of house.areas) {
        if (keep.has(a.id) && a.id in SUGGESTED_TARGETS) a.target = SUGGESTED_TARGETS[a.id];
        else if (!keep.has(a.id)) delete a.target;
      }
      // pets e áreas fora da lista sugerida: sem meta (a pessoa põe se quiser)
      house.saveTarget = SUGGESTED_SAVE;
      // parcela do carro maior que a meta sugerida: a meta de Automóveis cobre a parcela (+3% de combustível),
      // tirando a diferença de Pessoal e lazer, Outros, Assinaturas e Alimentação (o total fica igual)
      const inc = totalIncome(data);
      const loan = (data.cars ?? []).reduce((s, c) => s + (c.loan?.amount ?? 0), 0);
      const auto = house.areas.find((a) => a.id === 'automoveis' && a.target !== undefined);
      if (inc && loan && auto) {
        const need = Math.min(60, Math.ceil((loan / inc) * 100) + 3);
        if (need > auto.target!) {
          let rest = need - auto.target!;
          for (const [id, min] of [['pessoal', 3], ['outros', 0], ['assinaturas', 2], ['alimentacao', 10]] as const) {
            const x = house.areas.find((a) => a.id === id && a.target !== undefined);
            if (!x || rest <= 0) continue;
            const take = Math.min(rest, Math.max(0, x.target! - min));
            x.target! -= take;
            rest -= take;
          }
          auto.target = need - rest;
        }
      }
      host.persist();
      toast('Metas sugeridas preenchidas. Ajuste o que não fizer sentido para vocês e avance.');
      break;
    }
    case 'setup-unknown': {
      if (!saveHave(data) || !saveSaved(data)) return true;
      const house = ensureHouse(data);
      for (const a of house.areas) delete a.target;
      delete house.saveTarget;
      host.persist();
      ui.step = 2; // segue para as contas fixas
      toast('Sem metas por enquanto. Depois de alguns meses de faturas, a Divisão do salário oferece metas pelo que vocês gastam. Agora, as contas fixas.', 'info');
      break;
    }
    default:
      return false;
  }
  host.rerender();
  window.scrollTo(0, 0);
  return true;
}

/** Metas: % digitada vira R$ ao lado, e o total soma ao vivo (sem redesenhar a tela). */
export function setupInput(el: HTMLInputElement, data: AppData): void {
  if (el.dataset?.action !== 'setup-pct') return;
  const inc = totalIncome(data);
  const pct = (s: string) => {
    const n = Number(s.trim().replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  };
  const span = document.querySelector<HTMLElement>(`.setup-brl[data-key="${CSS.escape(el.dataset.key ?? '')}"]`);
  const n = pct(el.value);
  if (span) span.textContent = inc && n ? brl(Math.round((inc * n) / 100)) : '—';
  const total = all('.setup-pct').reduce((s, x) => s + pct(x.value), 0);
  const sumEl = document.getElementById('setup-sum');
  if (sumEl) sumEl.textContent = `${total}%`;
  const sb = document.getElementById('setup-sum-brl');
  if (sb) sb.textContent = inc ? brl(Math.round((inc * total) / 100)) : '—';
  const note = document.getElementById('setup-sum-note');
  if (note) note.textContent = sumNote(total);
}

/** Antes de importar no meio da configuração: guarda o que já foi digitado no passo (a tela é redesenhada). */
export function setupFlush(data: AppData): void {
  if (ui.step < STEPS.length - 1) SAVERS[ui.step](data);
}

/** Importou no 1º passo sem ninguém cadastrado: a configuração fica para depois e o app vai para o painel. */
export function setupImportedEarly(data: AppData): boolean {
  if (ui.step !== 0 || (data.people ?? []).length) return false;
  markDone();
  return true;
}
