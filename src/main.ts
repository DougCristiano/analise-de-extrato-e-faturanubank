import { personName } from './core/people.ts';
import './styles.css';
import type { AppData, DocKind, Statement } from './core/types.ts';
import { analyze, emptyData, history, type Analysis, type Bar, type TxView } from './core/analysis.ts';
import { DEFAULT_RULES, INVEST_CAT, PAYMENT_CAT, PEOPLE, REFUND_CAT, UNCLASSIFIED, parseRules } from './core/categories.ts';
import { brl, dateBR, dateShort, decimalBR, monthLabel, pct, plural } from './core/format.ts';
import { addMonths, parseMoney } from './core/text.ts';
import { baseline, hasPeriod, monthPeriods, monthView, type MonthView } from './core/month.ts';
import { budgetStatus, NOT_BUDGETABLE, suggestBudgets, type BudgetRow } from './core/budgets.ts';
import { columns, hbars, stackedColumns } from './ui/charts.ts';
import { projection, type Projection } from './core/projection.ts';
import { anomalies } from './core/anomalies.ts';
import { allCategories, resetAssistant, ASSISTANT_ICON, assistantAction, assistantChange, assistantInput, assistantKeydown, renderAssistant, type Host } from './ui/assistant.ts';
import { esc, installTooltip, toast } from './ui/dom.ts';
import { AREAS_ICON, BILLS_ICON, CASH_TABS, docSplitCard, HOUSE_ICON, houseAction, houseChange, houseInput, houseMoneyConfig, INCOME_ICON, PLAN_ICON, renderAreaDetail, renderAreas, renderBills, renderHouse, renderIncome, renderClose, renderFamilyMoney, renderPlan, renderSavings, SAVE_ICON, today, type HouseHost } from './ui/house.ts';
import { PLUS_ICON, renderToday, TODAY_ICON, snoozeAsk, rememberFold } from './ui/today.ts';
import { renderYear, YEAR_ICON, yearAction, yearChange } from './ui/year.ts';
import { dataFileCard, fileAction, type FileHost, fileForget, noteLocalSave, primeLocal, startDataFile, storageBanner } from './ui/datafile.ts';
import { houseOf } from './core/house.ts';
import { isPersonal } from './core/personal.ts';
import { autoLinkLoans } from './core/car.ts';
import { placeStatement } from './core/build.ts';
import { carryNotes, inferDueDate, inferHolders, isOpenFatura } from './core/openbill.ts';
import { renderSetup, setupAction, setupChange, setupFlush, setupImportedEarly, resumeSetup, resetSetup, setupInput, shouldSetup, startSetup } from './ui/setup.ts';
import { CAR_ICON, TRACK_ICON, carAction, carChange, renderCar, renderTrack, trackNav } from './ui/car.ts';
import { EXPLORE_ICON, exploreAction, exploreChange, renderExplore } from './ui/explore.ts';
import { FAMILY_ICON, familyAction, familyChange, homeFamilyCard, renderFamily, type FamilyHost } from './ui/people.ts';
import { ENTRIES_ICON, focusQuick, GOALS_ICON, homeCards, noteBadges, noteButton, planAction, planChange, planInput, planKeydown, quickShortcut, renderEntries, renderGoals, type PlanHost } from './ui/planning.ts';
import { backupJson, getTheme, loadData, loadPrefs, sanitize, saveData, savePrefs, setTheme } from './ui/storage.ts';
import { saveTextFile } from './ui/save.ts';
import { isEnvelope } from './core/crypto.ts';
import { startUpdater, updaterAction, updaterCard, updaterChange } from './ui/updater.ts';
import { connectorAction, connectorCard, connectorChange, connectorWipe, pullInbox, scheduleSync, startConnector, type ConnectorHost } from './ui/connector.ts';
import { installAutoLock, lockScreen, openBackup, securityCard, setAutoLock, setBusy, setLockError, vaultChange, vaultDetect, vaultDisable, vaultEnable, vaultEnabled, vaultForget, vaultLock, vaultLocked, vaultSave, vaultSeal, vaultUnlock, WrongPassword } from './ui/vault.ts';

type Tab = 'hoje' | 'saldo' | 'fechamento' | 'casa' | 'ano' | 'explorar' | 'carro' | 'renda' | 'contas' | 'plano' | 'guardado' | 'areas' | 'area' | 'inicio' | 'lancamentos' | 'familia' | 'metas' | 'orcamentos' | 'projecao' | 'assistente' | 'resumo' | 'parcelas' | 'assinaturas' | 'transacoes' | 'historico' | 'regras' | 'aba' | 'setup';

const TAB_LABELS: Record<Tab, string> = {
  hoje: 'Hoje',
  saldo: 'Entradas e saídas da conta',
  fechamento: 'Fechar o mês',
  casa: "Divisão do salário",
  ano: 'Visão do ano',
  explorar: 'Explorar gastos',
  carro: 'Meu carro',
  renda: 'Renda',
  contas: 'Contas da casa',
  plano: 'Divisão do salário',
  guardado: 'Guardado e objetivos',
  areas: 'Áreas e metas',
  area: 'Área',
  inicio: 'Resumo do mês',
  lancamentos: 'Anotados',
  familia: 'Família',
  metas: 'Objetivos',
  orcamentos: 'Limites por categoria',
  projecao: 'Próximos meses',
  assistente: 'Assistente',
  resumo: 'Resumo',
  parcelas: 'Parcelas',
  assinaturas: 'Assinaturas',
  transacoes: 'Transações',
  historico: 'Arquivos importados',
  regras: 'Dados, backup e regras',
  aba: 'Aba personalizada',
  setup: 'Configurar a casa',
};

const TYPE_LABELS: Record<string, string> = {
  compra: 'Compra',
  estorno: 'Estorno',
  pagamento: 'Pagamento',
  encargo: 'Encargo',
  receita: 'Entrada',
  fatura: 'Fatura do cartão',
  investimento: 'Investimento',
};

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------

let data: AppData = vaultDetect() ? emptyData() : loadData();
const prefs = loadPrefs();
let selectedId: string | undefined = prefs.selectedId;
// o painel da casa é a tela inicial (quem parou no antigo Início volta para ele)
let tab: Tab = (prefs.tab as Tab) in TAB_LABELS && prefs.tab !== 'inicio' && prefs.tab !== 'setup' ? (prefs.tab as Tab) : 'hoje';
// casa nova (sem nada): começa pela configuração guiada
if (!vaultDetect() && shouldSetup(data)) {
  tab = 'setup';
  startSetup();
} else if (!vaultDetect() && resumeSetup()) {
  // configuração deixada no meio: volta ao passo em que parou
  tab = 'setup';
}
// cada vez que o app abre, começa no mês de hoje (o mesmo do Hoje); o mês escolhido vale durante o uso
let monthSel: string | undefined = undefined;
let histKind: DocKind = 'fatura';
let rulesDraft: string | null = null;
const filters = { q: '', cat: '', holder: '', type: '', tag: '', person: '', scope: '', inst: false, sub: false, unc: false };
let current: Analysis | null = null;

const app = document.getElementById('app')!;
const theme = getTheme();
if (theme) document.documentElement.dataset.theme = theme;

function persist(): void {
  if (vaultLocked()) return;
  scheduleSync(host);
  const json = JSON.stringify(data);
  noteLocalSave(json, host);
  if (vaultEnabled()) {
    vaultSave(json).catch((e) => toast(`Não consegui salvar os dados criptografados: ${(e as Error).message}`, 'error'));
  } else if (!saveData(data)) toast('Não consegui salvar no armazenamento local (espaço cheio?). Exporte um backup.', 'error');
  savePrefs({ selectedId, tab, month: monthSel });
}

const host: Host & PlanHost & FamilyHost & ConnectorHost & HouseHost & FileHost = {
  locked: () => vaultLocked(),
  data: () => data,
  month: () => monthSel,
  docTitle: (id: string) => {
    const st = data.statements.find((x) => x.id === id);
    return st ? `${docTitle(st)} · ${bankLabel(st)}` : id;
  },
  setMonth: (p: string) => {
    monthSel = p;
  },
  monthPicker: () => monthPicker(),
  extra: () => houseMoneyConfig(data),
  categories: () => allCategories(data),
  rerender: () => {
    const y = window.scrollY;
    render();
    window.scrollTo(0, y);
  },
  persist: () => persist(),
  replaceData: (d: AppData) => {
    data = d;
    selectedId = undefined;
    current = null;
    render();
  },
  go: (t: string) => {
    if (!(t in TAB_LABELS)) return;
    tab = t as Tab;
    render();
    window.scrollTo(0, 0);
  },
};

function sortedStatements(): Statement[] {
  return data.statements
    .slice()
    .sort((a, b) => (a.period === b.period ? (a.kind < b.kind ? -1 : 1) : a.period < b.period ? 1 : -1));
}

function selected(): Statement | undefined {
  return data.statements.find((s) => s.id === selectedId) ?? sortedStatements()[0];
}

function docTitle(s: Statement): string {
  // a fatura leva o mês das compras; o vencimento é no mês seguinte
  const base = s.kind === 'fatura' ? `Fatura de ${monthLabel(s.period)}${s.dueDate ? ` (vence ${dateShort(s.dueDate)})` : ''}${isOpenFatura(s, today()) ? ' · aberta' : ''}` : `Extrato ${s.startDate ? dateShort(s.startDate) : ''} – ${s.endDate ? dateBR(s.endDate) : ''}`;
  // dois documentos iguais no nome (cartões de pessoas diferentes no mesmo mês): diz de quem é, ou quantos lançamentos tem
  const twin = data.statements.some((x) => x.id !== s.id && x.kind === s.kind && x.period === s.period && x.bank === s.bank);
  if (!twin) return base;
  const owner = data.owners?.[s.id];
  return `${base} · ${owner ? (data.people ?? []).find((p) => p.id === owner)?.name ?? '' : plural(s.txs.length, 'lançamento')}`;
}

function bankLabel(s: Statement): string {
  return s.bank === 'nubank' ? 'Nubank' : 'Outro banco';
}

// ---------------------------------------------------------------------------
// Importação
// ---------------------------------------------------------------------------

async function importFiles(files: File[]): Promise<void> {
  if (!files.length) return;
  if (tab === 'setup') setupFlush(data); // o que foi digitado no passo não se perde
  const overlay = document.createElement('div');
  overlay.className = 'loading';
  overlay.textContent = `Lendo ${plural(files.length, 'arquivo')}…`;
  document.body.appendChild(overlay);
  try {
    const [{ importBytes }, { pdfjs }] = await Promise.all([import('./io/importFile.ts'), import('./io/pdf.ts')]);
    let lastId: string | undefined;
    // muitos arquivos de uma vez: um aviso só no fim (erros e conferências que não bateram continuam aparecendo)
    const bulk = files.length > 3;
    let added = 0;
    let updated = 0;
    let failed = 0;
    const months = new Set<string>();
    for (const [i, f] of files.entries()) {
      overlay.textContent = `Lendo ${i + 1} de ${plural(files.length, 'arquivo')}…`;
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        // a fatura de outra pessoa no mesmo mês é outro documento (não substitui a primeira)
        const parsed = await importBytes(bytes, f.name, pdfjs);
        // fatura aberta (OFX/CSV): vencimento e quem comprou vêm do histórico das faturas em PDF
        parsed.dueDate = inferDueDate(data.statements, parsed);
        const guessed = inferHolders(data.statements, parsed);
        const placed = placeStatement(data.statements, parsed);
        const st = placed.st;
        const replaced = !!placed.replaces;
        const old = replaced ? data.statements.find((s) => s.id === placed.replaces) : undefined;
        if (old) data.notes = carryNotes(data.notes, old, st);
        data.statements = data.statements.filter((s) => s.id !== placed.replaces).concat(st);
        if (guessed && !bulk) toast(`${plural(guessed, 'compra ganhou', 'compras ganharam')} o titular pelo histórico das faturas (o arquivo não diz quem comprou).`, 'info');
        lastId = st.id;
        months.add(st.period);
        if (replaced) updated++;
        else added++;
        const a = analyze(st, { data });
        const checks = a.checks.length ? (a.checksOk ? ' — conferências ✓' : ' — atenção: conferência não bateu') : '';
        if (!bulk || !a.checksOk) toast(`${docTitle(st)} ${replaced ? (st.kind === 'fatura' ? 'atualizada' : 'atualizado') : st.kind === 'fatura' ? 'importada' : 'importado'}: ${plural(st.txs.length, 'lançamento')}${checks}.`, a.checksOk ? 'ok' : 'error');
      } catch (e) {
        failed++;
        toast(`${f.name}: ${(e as Error).message}`, 'error');
      }
    }
    if (bulk) {
      const ms = [...months].sort();
      toast(`${plural(added, 'documento novo', 'documentos novos')}${updated ? `, ${updated} já existiam (atualizados)` : ''}${failed ? `, ${failed} com erro` : ''}${ms.length ? ` — ${ms.length === 1 ? monthLabel(ms[0]) : `${monthLabel(ms[0])} a ${monthLabel(ms[ms.length - 1])}`}` : ''}.`, failed ? 'error' : 'ok');
    }
    if (lastId) {
      const linked = autoLinkLoans(data);
      if (linked.length) toast(`Parcela do carro reconhecida no extrato: ${linked.join('; ')}.`, 'ok');
      selectedId = lastId;
      // as telas do Mês continuam no mês de hoje (o documento importado abre em Análise)
      if (!['plano', 'contas', 'renda', 'fechamento', 'guardado', 'projecao', 'setup', 'hoje'].includes(tab)) monthSel = data.statements.find((s) => s.id === lastId)?.period;
      if (tab === 'regras' || tab === 'historico' || (tab === 'setup' && setupImportedEarly(data))) tab = 'plano';
      resetFilters();
      persist();
      render();
    }
  } finally {
    overlay.remove();
  }
}

function pickFiles(accept: string, multiple: boolean, cb: (files: File[]) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.multiple = multiple;
  input.style.display = 'none';
  input.addEventListener('change', () => {
    cb([...(input.files ?? [])]);
    input.remove();
  });
  document.body.appendChild(input);
  input.click();
}

const ACCEPT = '.pdf,.ofx,.qfx,.csv,.txt,.xls,.xlsx,.ods,application/pdf,text/csv,application/x-ofx';

function resetFilters(): void {
  Object.assign(filters, { q: '', cat: '', holder: '', type: '', tag: '', person: '', scope: '', inst: false, sub: false, unc: false });
}

// ---------------------------------------------------------------------------
// Renderização
// ---------------------------------------------------------------------------

const ICON_LOGO = `<svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="6" width="28" height="20" rx="4" fill="var(--accent)"/><rect x="7" y="17" width="3" height="5" fill="#fff"/><rect x="12" y="13" width="3" height="9" fill="#fff"/><rect x="17" y="15" width="3" height="7" fill="#fff"/><rect x="22" y="10" width="3" height="12" fill="#fff" opacity=".85"/></svg>`;
const ICON_LOCK = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;
const ICON_UPLOAD = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 16V4M6 10l6-6 6 6M4 20h16"/></svg>`;
const ICON_THEME = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>`;

const svg = (d: string) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const NAV_ICONS: Record<Tab, string> = {
  hoje: TODAY_ICON,
  fechamento: svg('<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>'),
  saldo: svg('<circle cx="12" cy="12" r="9"/><path d="M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .9-3 2s1.3 1.7 3 2 3 .9 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6v2M12 16v2"/>'),
  casa: HOUSE_ICON,
  ano: YEAR_ICON,
  explorar: EXPLORE_ICON,
  carro: CAR_ICON,
  aba: TRACK_ICON,
  setup: HOUSE_ICON,
  renda: INCOME_ICON,
  contas: BILLS_ICON,
  plano: PLAN_ICON,
  guardado: SAVE_ICON,
  areas: AREAS_ICON,
  area: AREAS_ICON,
  inicio: svg('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>'),
  lancamentos: ENTRIES_ICON,
  familia: FAMILY_ICON,
  metas: GOALS_ICON,
  orcamentos: svg('<circle cx="12" cy="12" r="9"/><path d="M12 3v9l6.4 6.4"/>'),
  projecao: svg('<path d="M3 17l5-5 4 4 8-8"/><path d="M15 8h5v5"/>'),
  assistente: ASSISTANT_ICON,
  resumo: svg('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 16v1M12 11v6M16 8v9"/>'),
  parcelas: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  assinaturas: svg('<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>'),
  transacoes: svg('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'),
  historico: svg('<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-6"/>'),
  regras: svg('<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>'),
};
const DOC_TABS: Tab[] = ['resumo', 'parcelas', 'assinaturas', 'transacoes'];

/** As 4 seções do menu: cada tela pertence a uma; só as telas da seção aberta aparecem no menu. */
type Section = 'hoje' | 'mes' | 'analise' | 'ajustes';
const GEAR_ICON = svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>');
const SECTIONS: { id: Section; label: string; icon: string; tabs: Tab[] }[] = [
  { id: 'hoje', label: 'Hoje', icon: TODAY_ICON, tabs: ['hoje', 'lancamentos'] },
  { id: 'mes', label: 'Mês', icon: PLAN_ICON, tabs: ['plano', 'contas', 'renda', 'fechamento', 'guardado', 'projecao', 'area'] },
  { id: 'analise', label: 'Análise', icon: EXPLORE_ICON, tabs: ['resumo', 'parcelas', 'assinaturas', 'transacoes', 'inicio', 'explorar', 'ano', 'saldo', 'carro', 'aba'] },
  { id: 'ajustes', label: 'Ajustes', icon: GEAR_ICON, tabs: ['familia', 'areas', 'orcamentos', 'regras', 'historico', 'assistente', 'setup'] },
];
/** nome curto na barra de baixo do celular */
const SHORT_SECTION: Record<Section, string> = { hoje: 'Hoje', mes: 'Mês', analise: 'Análise', ajustes: 'Ajustes' };
const sectionOf = (t: Tab): Section => SECTIONS.find((s) => s.tabs.includes(t))?.id ?? 'hoje';
/** última tela aberta em cada seção (voltar à seção abre onde parou) */
const lastInSection: Partial<Record<Section, Tab>> = {};

/** Telas que a pessoa pode tirar do menu (Configurações → Telas do menu). O carro só aparece se existe ou não foi escondido. */
const OPTIONAL_TABS: Tab[] = ['saldo', 'guardado', 'carro', 'familia', 'lancamentos', 'ano', 'explorar', 'projecao', 'inicio', 'orcamentos', 'assistente'];
function tabHidden(t: Tab): boolean {
  if (t === tab) return false;
  if (t === 'carro' && (data.cars ?? []).length) return false;
  return (data.hiddenTabs ?? []).includes(t);
}

function navItem(t: Tab, count = ''): string {
  if (tabHidden(t)) return '';
  return `<button class="nav-item" data-action="tab" data-value="${t}" aria-current="${t === tab ? 'page' : 'false'}">${NAV_ICONS[t]}<span class="nav-label">${TAB_LABELS[t]}</span>${count}</button>`;
}

/** Tabelas que no celular viram um bloco por linha: cada célula ganha o nome da coluna (data-label). */
const STACK_TABLES = 'table.close-areas, table.house-split, table.house-allow, table.house-bill-list, table.fam-people, table.house-sources, table.house-areas, table.house-income, table.house-area-list, table.house-cats, table.fam-docs';
function labelStackTables(root: HTMLElement): void {
  for (const t of root.querySelectorAll<HTMLTableElement>(STACK_TABLES)) {
    t.classList.add('stack-mobile');
    const heads = [...(t.tHead?.rows[0]?.cells ?? [])].map((th) => th.dataset.label ?? ((th.firstChild?.nodeType === Node.TEXT_NODE ? th.firstChild.textContent : '') || (th.innerText || th.textContent || '').split('\n')[0]).trim());
    for (const body of [...t.tBodies, ...(t.tFoot ? [t.tFoot] : [])])
      for (const tr of body.rows) {
        let col = 0;
        for (const td of tr.cells) {
          if (!td.hasAttribute('data-label') && col > 0 && heads[col]) td.dataset.label = heads[col];
          col += td.colSpan || 1;
        }
      }
  }
}

/** barra da fatura/extrato aberto (escolher o documento e as abas dele), montada no render */
let docBar = '';

function render(): void {
  if (tab === 'casa') tab = 'plano'; // o Painel virou parte da Divisão do salário
  if (vaultLocked()) {
    app.innerHTML = lockScreen();
    (document.getElementById('vault-pass') as HTMLInputElement | null)?.focus();
    return;
  }
  if (tab === 'metas') tab = 'guardado'; // Objetivos agora fica dentro de Guardado
  const st = selected();
  if (st && st.id !== selectedId) selectedId = st.id;
  current = st ? analyze(st, { data }) : null;
  if (current && tab === 'parcelas' && st!.kind === 'extrato') tab = 'resumo';
  const periods = pickerPeriods();
  // abre no mês de hoje (o mesmo do topo); sem ele na lista, no último mês com dados
  if (!monthSel || !periods.includes(monthSel)) monthSel = periods.includes(today().slice(0, 7)) ? today().slice(0, 7) : monthPeriods(data)[0] ?? periods[0];

  const docOptions = sortedStatements()
    .map((s) => `<option value="${esc(s.id)}"${s.id === st?.id ? ' selected' : ''}>${esc(docTitle(s))} · ${esc(bankLabel(s))}</option>`)
    .join('');
  const count = (n: number) => (n ? `<span class="count">${n}</span>` : '');
  // a fatura/extrato aberto: um item no menu; Resumo, Transações, Parcelas e Assinaturas viram abas dentro da tela
  const docTab = DOC_TABS.includes(tab) ? tab : 'resumo';
  const docNav = st
    ? `<button class="nav-item" data-action="tab" data-value="${docTab}" aria-current="${DOC_TABS.includes(tab) ? 'page' : 'false'}">${NAV_ICONS.resumo}<span class="nav-label">Fatura ou extrato</span></button>`
    : '';
  docBar = st && DOC_TABS.includes(tab)
    ? `<div class="doc-bar"><select class="doc-select" data-action="select-doc" aria-label="Fatura ou extrato aberto">${docOptions}</select><div class="seg" role="tablist">${DOC_TABS.filter((t) => !(t === 'parcelas' && st.kind === 'extrato'))
        .map((t) => `<button class="seg-item" role="tab" data-action="tab" data-value="${t}" aria-selected="${t === tab}">${TAB_LABELS[t]}${current && t === 'parcelas' ? count(current.installments.length) : current && t === 'assinaturas' ? count(current.subscriptions.length) : current && t === 'transacoes' ? count(current.txs.length) : ''}</button>`)
        .join('')}</div></div>`
    : '';

  const sec = sectionOf(tab);
  if (tab !== 'setup') lastInSection[sec] = tab; // Ajustes não reabre o assistente de configuração
  const subNav =
    sec === 'hoje'
      ? `${navItem('hoje')}${navItem('lancamentos')}`
      : sec === 'mes'
        ? `${navItem('plano')}${navItem('contas')}${navItem('renda')}${navItem('fechamento')}${navItem('guardado')}${navItem('projecao')}`
        : sec === 'analise'
          ? `${navItem('inicio')}${docNav}${navItem('explorar')}${navItem('ano')}${navItem('saldo')}${navItem('carro')}${trackNav(data, tab)}`
          : `${navItem('familia')}${navItem('areas')}${navItem('orcamentos')}${navItem('regras')}${navItem('historico')}${navItem('assistente')}${navItem('setup')}`;
  // menu no topo: marca, as 5 seções e as ações numa linha; as telas da seção aberta na linha de baixo
  const secLabel = SECTIONS.find((x) => x.id === sec)?.label ?? '';
  const tabBtns = SECTIONS.map((x) => `<button class="tab-btn" data-action="section" data-value="${x.id}" aria-current="${x.id === sec ? 'page' : 'false'}">${x.icon}<span>${SHORT_SECTION[x.id]}</span></button>`);
  const side = `<header class="topbar">
    <div class="top-row">
      <div class="brand">${ICON_LOGO}<span>Raio-X da Fatura</span></div>
      <nav class="top-sections" aria-label="Seções">${SECTIONS.map((x) => `<button class="top-sec" data-action="section" data-value="${x.id}" aria-current="${x.id === sec ? 'page' : 'false'}">${x.label}</button>`).join('')}</nav>
      <div class="top-actions">
        <span class="top-safe" title="${vaultEnabled() ? 'Protegido por senha' : 'Tudo fica neste aparelho: nada é enviado'}">${ICON_LOCK}<span class="top-safe-label">${vaultEnabled() ? 'Protegido' : 'Só neste aparelho'}</span></span>
        ${vaultEnabled() ? '<button class="btn small" data-action="vault-lock" title="Bloquear agora">Bloquear</button>' : ''}
        <button class="btn small primary top-add" data-action="quick-add" title="Anotar um gasto (tecla N)">${PLUS_ICON}<span>Anotar</span></button>
        <button class="btn small top-import" data-action="import" title="Importar faturas e extratos">${ICON_UPLOAD}<span>Importar</span></button>
        <button class="btn icon small side-theme" data-action="theme" title="Alternar tema claro/escuro" aria-label="Alternar tema claro/escuro">${ICON_THEME}</button>
      </div>
    </div>
    <nav class="top-sub nav-sub" aria-label="${esc(secLabel)}">${subNav}</nav>
  </header>
  <nav class="tabbar" aria-label="Seções">${tabBtns.slice(0, 2).join('')}<button class="tab-btn tab-add" data-action="quick-add" aria-label="Anotar um gasto"><span class="tab-add-dot">${PLUS_ICON}</span><span>Anotar</span></button>${tabBtns.slice(2).join('')}</nav>`;

  app.innerHTML = `<div class="shell top">${side}<main>${storageBanner(data, tab === 'hoje')}${docBar}${renderTab(st)}</main></div><div class="drop-overlay" id="drop"><div>Solte os arquivos para importar</div></div>`;
  markWideTables();
  persist();
}

/** "R$ 1.234,56" nos números grandes: símbolo e centavos menores, o valor inteiro em destaque. */
function splitMoney(root: HTMLElement): void {
  for (const el of root.querySelectorAll<HTMLElement>('.kpi-value')) {
    if (el.children.length) continue;
    const m = /^(-?)\s*R\$\s*(-?[\d.]+)(,\d{2})$/.exec((el.textContent ?? '').replace(/\u00a0/g, ' ').trim());
    if (!m) continue;
    el.innerHTML = `<span class="cur">${m[1]}R$</span>${m[2]}<span class="cents">${m[3]}</span>`;
  }
}

/** Tabela maior que a tela (celular): mostra que dá para arrastar para o lado. */
function markWideTables(): void {
  labelStackTables(app);
  // celular: a tela atual fica visível (centralizada) na linha de telas que rola de lado
  const cur = app.querySelector<HTMLElement>('.top-sub [aria-current="page"]');
  const row = cur?.parentElement;
  if (cur && row && row.scrollWidth > row.clientWidth) row.scrollLeft = cur.offsetLeft - (row.clientWidth - cur.offsetWidth) / 2;
  splitMoney(app);
  for (const w of app.querySelectorAll<HTMLElement>('.table-wrap')) w.classList.toggle('has-more', w.scrollWidth > w.clientWidth + 4);
}
window.addEventListener('resize', () => markWideTables());

function emptyState(): string {
  return `<div class="empty">
    <div class="dropzone" data-action="import" role="button" tabindex="0">
      ${ICON_LOGO.replace('width="28" height="28"', 'width="56" height="56"')}
      <h1>Arraste sua fatura ou extrato aqui</h1>
      <p>ou clique para escolher os arquivos. Pode soltar vários de uma vez — em qualquer lugar da janela.</p>
      <div class="formats"><span class="badge muted">PDF</span><span class="badge muted">OFX</span><span class="badge muted">CSV</span><span class="badge muted">XLS</span><span class="badge muted">XLSX</span></div>
      <p class="muted" style="margin-top:14px">Lê faturas do cartão e extratos da conta do Nubank (PDF, OFX ou CSV) e planilhas/CSV de outros bancos.</p>
    </div>
    <p class="muted center">Prefere começar anotando à mão? <button class="btn small" data-action="tab" data-value="lancamentos">Anotar um gasto</button></p>
    <div class="privacy">${ICON_LOCK} Tudo é processado neste computador. Nenhum dado sai daqui.</div>
  </div>`;
}

function renderTab(st: Statement | undefined): string {
  if (tab === 'hoje') return renderToday(host, today());
  if (tab === 'saldo') return renderFamilyMoney(host);
  if (tab === 'fechamento') return renderClose(host);
  if (tab === 'casa') return renderHouse(host);
  if (tab === 'ano') return renderYear(host);
  if (tab === 'explorar') return renderExplore(host);
  if (tab === 'carro') return renderCar(host);
  if (tab === 'aba') return renderTrack(host);
  if (tab === 'setup') return renderSetup(host);
  if (tab === 'renda') return renderIncome(host);
  if (tab === 'contas') return renderBills(host);
  if (tab === 'plano') return renderPlan(host);
  if (tab === 'guardado') return renderSavings(host).replace(/<\/div>\s*$/, `${renderGoals(host, true)}</div>`);
  if (tab === 'areas') return renderAreas(host);
  if (tab === 'area') return renderAreaDetail(host);
  if (tab === 'regras') return renderRules();
  if (tab === 'orcamentos') return renderBudgets();
  if (tab === 'lancamentos') return renderEntries(host);
  if (tab === 'familia') return renderFamily(host);
  if (tab === 'inicio' && monthSel) return renderHome();
  if (tab === 'projecao') return st ? renderProjection() : emptyState();
  if (tab === 'assistente') return st ? renderAssistant(host) : emptyState();
  if (!st || !current) return emptyState();
  switch (tab) {
    case 'inicio':
      return renderHome();
    case 'resumo':
      return renderSummary(current);
    case 'parcelas':
      return renderInstallments(current);
    case 'assinaturas':
      return renderSubscriptions(current);
    case 'transacoes':
      return renderTransactions(current);
    case 'historico':
      return renderHistory();
    default:
      return '';
  }
}

// ----- Início e orçamentos -----

/** Meses do seletor: os que têm dados; nas telas do pagamento também o mês seguinte e o mês atual. */
function pickerPeriods(): string[] {
  let periods = monthPeriods(data);
  if (periods.length) {
    // meses sem documento entre o primeiro e o último também aparecem (sem buracos)
    const all: string[] = [];
    for (let p = periods[0]; p >= periods[periods.length - 1]; p = addMonths(p, -1)) all.push(p);
    periods = all;
  }
  // casa configurada e ainda sem documentos: o mês de hoje (renda e contas previstas)
  if (!periods.length && (houseOf(data).incomes.length || (houseOf(data).bills ?? []).length)) periods = [today().slice(0, 7)];
  if (!CASH_TABS.includes(tab)) return periods;
  // contas e divisão do salário olham para a frente
  // até 3 meses à frente; mais longe só se alguma conta começa lá (ex.: escola a partir de fevereiro)
  const now = today().slice(0, 7);
  const far = (houseOf(data).bills ?? []).map((b) => b.from).filter((f): f is string => !!f && f > now && f <= addMonths(now, 12)).sort().at(-1);
  const ahead = far ? Math.max(3, (Number(far.slice(0, 4)) - Number(now.slice(0, 4))) * 12 + Number(far.slice(5, 7)) - Number(now.slice(5, 7))) : 3;
  const extra = [...Array.from({ length: ahead + 1 }, (_, k) => addMonths(now, k)), ...(periods[0] ? [addMonths(periods[0], 1)] : [])];
  return [...new Set([...periods, ...extra])].sort().reverse();
}

/** Diz em cada tela qual mês o seletor usa: o do pagamento (salário, contas) ou o da compra (cartão e extrato). */
function monthHint(): string {
  if (!monthSel) return '';
  if (CASH_TABS.includes(tab)) return `mês do pagamento: o salário de ${monthLabel(monthSel)} paga as contas e a fatura que vencem nele (compras de ${monthLabel(addMonths(monthSel, -1))})`;
  if (tab === 'projecao') return `projeção a partir de ${monthLabel(monthSel)}`;
  if (tab === 'saldo') return `extrato da conta da casa em ${monthLabel(monthSel)}`;
  return `mês das compras: a fatura dessas compras vence em ${monthLabel(addMonths(monthSel, 1))}`;
}

function monthPicker(): string {
  const periods = pickerPeriods();
  if (!periods.length || !monthSel) return '';
  const i = periods.indexOf(monthSel);
  const older = periods[i + 1];
  const newer = periods[i - 1];
  return `<div class="month-picker">
    <button class="btn icon" data-action="month" data-value="${esc(older ?? '')}" ${older ? '' : 'disabled'} aria-label="Mês anterior">‹</button>
    <select data-action="month-select" aria-label="Mês">${periods.map((p) => `<option value="${p}"${p === monthSel ? ' selected' : ''}>${monthLabel(p)}${hasPeriod(data, p) ? '' : ' (sem documentos)'}</option>`).join('')}</select>
    <button class="btn icon" data-action="month" data-value="${esc(newer ?? '')}" ${newer ? '' : 'disabled'} aria-label="Próximo mês">›</button>
    <span class="month-hint muted small">${monthHint()}</span>
  </div>`;
}

function delta(cur: number, ref: number | undefined, label: string): string {
  if (!ref) return '';
  const up = cur > ref;
  if (cur === ref) return `<span class="delta">= ${label}</span>`;
  return `<span class="delta ${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${pct(Math.abs(cur - ref), ref)} ${label}</span>`;
}

function meter(ratio: number, level: string): string {
  const w = Math.min(100, ratio * 100);
  return `<span class="meter lvl-${level}"><span style="width:${w.toFixed(1)}%"></span></span>`;
}

const LEVEL_TEXT: Record<string, string> = { ok: 'no ritmo', warn: 'perto do limite', over: 'estourou' };

function budgetRowHtml(r: BudgetRow, partial = false, noDocs = false): string {
  if (noDocs)
    return `<button type="button" class="budget-row" data-action="month-cat" data-value="${esc(r.category)}">
    <span class="b-head"><span class="b-cat">${esc(r.category)}</span><span class="b-val num">— <span class="muted">/ ${brl(r.limit)}</span></span></span>
    <span class="b-foot"><span class="muted">sem documentos deste mês</span></span>
  </button>`;
  const tip = `${r.category}\nGasto ${brl(r.spent)} de ${brl(r.limit)} (${pct(r.spent, r.limit)})${r.avg !== undefined ? `\nMédia dos meses anteriores: ${brl(r.avg)}` : ''}`;
  return `<button type="button" class="budget-row" data-action="month-cat" data-value="${esc(r.category)}" data-tip="${esc(tip)}">
    <span class="b-head"><span class="b-cat">${esc(r.category)}</span><span class="b-val num">${brl(r.spent)} <span class="muted">/ ${brl(r.limit)}</span></span></span>
    ${meter(r.ratio, r.level)}
    <span class="b-foot">${partial && r.level !== 'over' ? '<span class="muted">até agora (mês incompleto)</span>' : `<span class="lvl-text lvl-${r.level}">${LEVEL_TEXT[r.level]}</span>`}<span class="muted num">${r.left >= 0 ? `${partial ? 'faltam' : 'sobram'} ${brl(r.left)}` : `passou ${brl(-r.left)}`}</span></span>
  </button>`;
}

function renderHome(): string {
  if (!monthSel) return emptyState();
  const rules = parseRules(data.rulesText).rules;
  const m: MonthView = monthView(data, monthSel, rules);
  const base = baseline(data, monthSel, 3, rules);
  const incompleteMonth = !hasPeriod(data, monthSel) || (data.statements.some((s) => s.kind === 'fatura') && !data.statements.some((s) => s.kind === 'fatura' && s.period === monthSel));
  const prevPeriod = addMonths(monthSel, -1);
  const prev = hasPeriod(data, prevPeriod) ? monthView(data, prevPeriod, rules) : undefined;
  const budgets = data.budgets ?? {};
  const bs = budgetStatus(budgets, m.byCategory, base.byCategory);
  const hasBudget = bs.rows.length > 0;
  const hasExtrato = m.docs.some((d) => d.st.kind === 'extrato' && d.st.source !== 'manual');
  const hasFatura = m.docs.some((d) => d.st.kind === 'fatura');

  let status: string;
  if (hasBudget) {
    const lvl = bs.over.length ? 'over' : bs.warn.length ? 'warn' : 'ok';
    const msg = !hasPeriod(data, monthSel)
      ? 'Sem veredito: não há documentos deste mês'
      : incompleteMonth && !bs.over.length
        ? 'Sem veredito ainda: falta a fatura do cartão deste mês'
        : bs.over.length
      ? `${plural(bs.over.length, 'categoria passou', 'categorias passaram')} do orçamento`
      : bs.warn.length
        ? `${plural(bs.warn.length, 'categoria está perto', 'categorias estão perto')} do limite`
        : 'Tudo dentro do orçamento';
    status = `<div class="hero-budget">
      <div class="hero-budget-head"><span class="${incompleteMonth && !bs.over.length ? 'muted' : `lvl-text lvl-${lvl}`}">${msg}</span><span class="num muted">${hasPeriod(data, monthSel) ? brl(bs.spent) : '—'} de ${brl(bs.limit)} orçados</span></div>
      ${hasPeriod(data, monthSel) ? meter(bs.limit ? bs.spent / bs.limit : 0, lvl) : ''}
    </div>`;
  } else {
    status = `<div class="callout info"><span class="ico">◎</span><span>Defina limites por categoria para saber se o mês está no ritmo. <button class="btn small" data-action="tab" data-value="orcamentos">Criar orçamentos</button></span></div>`;
  }

  const hero = `<section class="card hero">
    <div class="hero-label">Gasto em ${monthLabel(monthSel)}</div>
    <div class="hero-value num">${hasPeriod(data, monthSel) ? brl(m.spend) : '—'}</div>
    ${m.shared ? `<div class="muted small">sua parte — ${brl(m.shared)} de gastos divididos ficam com outras pessoas</div>` : ''}
    <div class="hero-deltas">${incompleteMonth ? `<span class="muted">Sem comparação: ${hasPeriod(data, monthSel) ? 'falta a fatura do cartão deste mês' : 'não há documentos deste mês'}.</span>` : `${delta(m.spend, prev?.spend, `vs ${monthLabel(prevPeriod)}`)}${base.periods.length > 1 || (base.periods.length === 1 && !prev) ? delta(m.spend, base.spend, `vs média de ${plural(base.periods.length, 'mês', 'meses')}`) : ''}`}${!incompleteMonth && !prev && !base.periods.length ? '<span class="muted">Importe meses anteriores para comparar.</span>' : ''}</div>
    ${status}
    ${!hasPeriod(data, monthSel) ? `<div class="callout warn"><span class="ico">●</span><span>Não há fatura nem extrato de ${monthLabel(monthSel)}: os números deste mês aparecem quando você importar os documentos dele.</span></div>` : ''}
    ${hasPeriod(data, monthSel) && data.statements.some((s) => s.kind === 'fatura') && !data.statements.some((s) => s.kind === 'fatura' && s.period === monthSel) ? `<div class="callout warn"><span class="ico">●</span><span>Falta a fatura do cartão com as compras de ${monthLabel(monthSel)}: o gasto no cartão (e as assinaturas) deste mês ainda não aparecem.</span></div>` : ''}
    ${m.unclassified ? `<div class="callout warn"><span class="ico">●</span><span>${plural(m.unclassified, 'lançamento', 'lançamentos')} “A classificar”. <button class="btn small" data-action="go-unclassified">Classificar agora</button></span></div>` : ''}
  </section>`;

  const kpis = [
    hasExtrato ? kpi('Entradas', brl(m.income), m.income ? `sobra ${brl(m.income - m.spend)} depois dos gastos` : '') : '',
    hasFatura ? kpi('Parcelas no mês', brl(m.instTotal), `${pct(m.instTotal, m.spend)} do gasto`) : '',
    hasPeriod(data, monthSel) ? kpi('Assinaturas / mês', brl(m.subsMonthly), `${brl(m.subsMonthly * 12)} por ano`) : kpi('Assinaturas / mês', '—', 'sem documentos deste mês'),
    hasFatura ? kpi('Parcelas futuras', brl(m.futureInst), 'já comprometidas') : '',
  ].filter(Boolean);

  const budgetCard = hasBudget
    ? `<section class="card"><header><h2>Limites por categoria</h2><button class="btn small" data-action="tab" data-value="orcamentos">Editar</button></header>
        <div class="budget-list">${bs.rows.map((r) => budgetRowHtml(r, incompleteMonth, !hasPeriod(data, monthSel!))).join('')}</div>
        ${bs.unbudgeted.length ? `<p class="note">Fora do orçamento: ${brl(bs.unbudgeted.reduce((s, b) => s + b.value, 0))} em ${plural(bs.unbudgeted.length, 'categoria')} (${esc(bs.unbudgeted.slice(0, 3).map((b) => b.label).join(', '))}${bs.unbudgeted.length > 3 ? '…' : ''}).</p>` : ''}
      </section>`
    : '';

  const catBars = m.byCategory.map((b) => {
    const avg = base.byCategory.get(b.label);
    return avg ? { ...b, hint: `Média dos meses anteriores: ${brl(avg)}` } : b;
  });
  const catCard = card('Gastos por categoria', hbars(catBars, { total: m.spend, action: 'month-cat', max: 30 }), 'clique para ver as transações');

  const attention: string[] = [];
  for (const r of bs.over) attention.push(`<li class="callout bad"><span class="ico">●</span><span><b>${esc(r.category)}</b> passou ${brl(-r.left)} do orçamento.</span></li>`);
  for (const r of bs.warn) attention.push(`<li class="callout warn"><span class="ico">●</span><span><b>${esc(r.category)}</b> já usou ${pct(r.spent, r.limit)} do orçamento.</span></li>`);
  // fora do padrão (sem repetir categoria que já estourou o orçamento)
  const overCats = new Set(bs.over.map((r) => r.category));
  const anomalyList = anomalies(data, monthSel, rules).filter((x) => !(x.kind === 'categoria' && overCats.has(x.category!)));
  for (const x of anomalyList) {
    const btn = x.category ? ` <button class="btn small" data-action="month-cat" data-value="${esc(x.category)}">Ver</button>` : '';
    attention.push(`<li class="callout info"><span class="ico">↑</span><span>${esc(x.text)}${btn}</span></li>`);
  }
  for (const t of [...new Set(m.alerts)]) attention.push(`<li class="callout ${/não bateu/.test(t) ? 'bad' : 'warn'}"><span class="ico">⚠</span><span>${esc(t)}</span></li>`);
  const attentionCard = attention.length ? `<section class="card"><header><h2>Atenção</h2>${anomalyList.length ? `<span class="sub">↑ fora do padrão</span>` : ''}</header><ul class="list">${attention.join('')}</ul></section>` : '';

  // evolução: o gasto dos últimos 12 meses com documento, o mês escolhido em destaque e a média tracejada
  const evoPeriods = monthPeriods(data).filter((p) => p <= monthSel!).sort().slice(-12);
  const evoCard =
    evoPeriods.length > 1
      ? `<section class="card span-2"><header><h2>Gasto mês a mês</h2><button class="btn small" data-action="tab" data-value="historico">Por categoria</button></header>
    ${columns(
      evoPeriods.map((p) => {
        const v = p === monthSel ? m : monthView(data, p, rules);
        return { label: p, value: v.spend, count: 0 };
      }),
      { labelFn: (b) => monthLabel(b.label), tipFn: (b) => `${monthLabel(b.label)}\nGasto ${brl(b.value)}`, active: evoPeriods.indexOf(monthSel), mean: true, height: 150 },
    )}
  </section>`
      : '';

  const proj = projection(data, monthSel, 6, rules);
  const next = proj.rows[0];
  const projCard = `<section class="card span-2"><header><h2>Próximos meses</h2><button class="btn small" data-action="tab" data-value="projecao">Detalhes</button></header>
    ${projChart(proj, 140)}
    <p class="note">Em ${monthLabel(next.period)} já estão comprometidos <b>${brl(next.committed)}</b> (parcelas, assinaturas, carro e contas da casa)${proj.income ? `, ${pct(next.committed, proj.income)} da renda ${proj.incomeFrom === 'cadastro' ? 'prevista' : 'média'}` : ''}; com o gasto variável de costume, a previsão é <b>${brl(next.total)}</b>.</p>
  </section>`;

  const docsCard = `<section class="card"><header><h2>Documentos do mês</h2></header><ul class="list doc-list">${m.docs
    .map((a) =>
      a.st.source === 'manual'
        ? `<li><button type="button" class="doc-link" data-action="tab" data-value="lancamentos">
        <span><span class="desc">Lançamentos manuais</span><span class="muted"> · ${plural(a.st.txs.length, 'lançamento')}</span></span>
        <span class="num">${brl(a.spend)}</span></button></li>`
        : `<li><button type="button" class="doc-link" data-action="open-doc" data-value="${esc(a.st.id)}">
        <span><span class="desc">${esc(docTitle(a.st))}</span><span class="muted"> · ${esc(bankLabel(a.st))}</span></span>
        <span class="num">${brl(a.spend)}</span></button></li>`,
    )
    .join('')}</ul></section>`;

  return `<div class="page-head"><div><h1>Resumo do mês</h1><div class="meta">Fatura do cartão e extrato da conta de ${monthLabel(monthSel)} juntos, sem contar o pagamento da fatura duas vezes, por categoria. A visão principal da casa (renda, áreas e metas) é a Divisão do salário.</div></div>${monthPicker()}</div>
  <div class="stack">
    <div class="grid hero-row">${hero}<div class="grid kpis">${kpis.join('')}</div></div>
    <div class="grid home">
      ${budgetCard}
      ${evoCard}
      ${catCard}
      ${attentionCard}
      ${projCard}
      ${homeFamilyCard(m.people, m.spend)}
      ${homeCards(host, m)}
      ${docsCard}
    </div>
  </div>`;
}

function projChart(p: Projection, height = 180): string {
  return stackedColumns(
    p.rows.map((r) => ({
      label: monthLabel(r.period).replace(/\/\d\d(\d\d)$/, '/$1'),
      parts: [
        { value: r.installments, name: 'Parcelas', cls: 's1' as const, color: 'var(--c1)' },
        { value: r.subscriptions, name: 'Assinaturas', cls: 's2' as const, color: 'var(--c2)' },
        ...(r.car ? [{ value: r.car, name: 'Carro', cls: 's1' as const, color: 'var(--c3)' }] : []),
        ...(r.bills ? [{ value: r.bills, name: 'Contas da casa', cls: 's2' as const, color: 'var(--c4)' }] : []),
        { value: r.variable, name: 'Gasto variável (estimado)', cls: 's3' as const },
      ],
      tip: `${monthLabel(r.period)}\nParcelas: ${brl(r.installments)} (${plural(r.instCount, 'compra')})\nAssinaturas: ${brl(r.subscriptions)}${r.car ? `\nCarro: ${brl(r.car)}` : ''}${r.bills ? `\nContas da casa: ${brl(r.bills)}` : ''}\nVariável estimado: ${brl(r.variable)}\nTotal previsto: ${brl(r.total)}${r.leftover !== undefined ? `\nSobra prevista: ${brl(r.leftover)}` : ''}`,
    })),
    { height, ...(p.income ? { line: { value: p.income, name: p.incomeFrom === 'cadastro' ? 'Renda prevista' : 'Renda média' } } : {}) },
  );
}

function renderProjection(): string {
  if (!monthSel) return emptyState();
  const rules = parseRules(data.rulesText).rules;
  const p = projection(data, monthSel, 12, rules);
  const next = p.rows[0];
  const ending6 = p.rows.slice(0, 6).flatMap((r) => r.ending);
  const freed = ending6.reduce((s, i) => s + i.value, 0);
  const hasIncome = p.income !== undefined;
  const hasCar = p.rows.some((r) => r.car > 0);
  const hasBills = p.rows.some((r) => r.bills > 0);
  const rows = p.rows
    .map(
      (r) => `<tr>
      <td>${monthLabel(r.period)}</td>
      <td class="num">${r.installments ? brl(r.installments) : '<span class="muted">—</span>'}</td>
      <td class="num">${brl(r.subscriptions)}</td>
      ${hasCar ? `<td class="num">${r.car ? brl(r.car) : '<span class="muted">—</span>'}</td>` : ''}
      ${hasBills ? `<td class="num">${r.bills ? brl(r.bills) : '<span class="muted">—</span>'}</td>` : ''}
      <td class="num muted">${brl(r.variable)}</td>
      <td class="num"><b>${brl(r.total)}</b></td>
      ${hasIncome ? `<td class="num ${r.leftover! < 0 ? 'up' : 'pos'}">${brl(r.leftover!)}</td>` : ''}
      <td>${r.ending.length ? `<div class="ending-list">${r.ending.map((i) => `<span class="badge good" data-tip="${esc(`${i.tx.desc}\nÚltima parcela: ${brl(i.value)}`)}">✓ ${esc(i.tx.desc)}</span>`).join('')}</div>` : ''}</td>
    </tr>`,
    )
    .join('');
  return `<div class="page-head"><div><h1>Próximos meses</h1><div class="meta">Projeção a partir de ${monthLabel(monthSel)}: parcelas que continuam, assinaturas, carro, contas da casa e o gasto variável médio de ${plural(p.basis.length, 'mês', 'meses')}.</div></div>${monthPicker()}</div>
  <div class="stack">
    <div class="grid kpis">
      ${kpi(`Comprometido em ${monthLabel(next.period)}`, brl(next.committed), `${brl(next.installments)} parcelas + ${brl(next.subscriptions)} assinaturas${next.car ? ` + ${brl(next.car)} do carro` : ''}${next.bills ? ` + ${brl(next.bills)} de contas da casa` : ''}`)}
      ${kpi(`Previsão para ${monthLabel(next.period)}`, brl(next.total), `inclui ${brl(next.variable)} de gasto variável`)}
      ${hasIncome ? kpi(p.incomeFrom === 'cadastro' ? 'Renda prevista' : 'Renda média', brl(p.income!), `sobra prevista ${brl(next.leftover!)} em ${monthLabel(next.period)}`) : kpi('Renda média', '—', 'importe o extrato da conta')}
      ${kpi('Parcelas terminando', brl(freed), ending6.length ? `${plural(ending6.length, 'compra')} nos próximos 6 meses liberam isso por mês` : 'nenhuma nos próximos 6 meses')}
    </div>
    ${card('Previsão mês a mês', projChart(p, 200), 'toque ou passe o mouse numa coluna para ver o detalhe')}
    <section class="card"><div class="table-wrap"><table class="data">
      <thead><tr><th>Mês</th><th class="num">Parcelas</th><th class="num">Assinaturas</th>${hasCar ? '<th class="num">Carro</th>' : ''}${hasBills ? '<th class="num">Contas da casa</th>' : ''}<th class="num">Variável (estimado)</th><th class="num">Total previsto</th>${hasIncome ? '<th class="num">Sobra prevista</th>' : ''}<th>Parcelas que terminam</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <p class="note">Parcelas e assinaturas vêm da fatura de ${monthLabel(p.ref)}${p.ref !== monthSel ? ` (a última importada; ${monthLabel(monthSel)} ainda não tem fatura)` : ''}; compras novas parceladas que você fizer depois não aparecem. ${hasCar ? ' A coluna Carro vem de Meu carro: a parcela do financiamento e os custos com mês certo (IPVA, licenciamento, revisão).' : ''}${hasBills ? ' A coluna Contas da casa vem de Contas da casa (aluguel, escola…), respeitando o “vale de / até”; a parcela do carro e as contas que já são assinatura ficam nas colunas delas.' : ''} O gasto variável é a média do que não foi parcela${hasCar ? ', carro (categoria Automóvel; combustível, pedágio e estacionamento continuam no variável)' : ''}${hasBills ? ', conta da casa' : ''} nem assinatura em ${p.basis.map(monthLabel).join(', ')}.${hasIncome && p.incomeFrom === 'cadastro' ? ' A renda é a soma do que está cadastrado em Renda (a mesma da Divisão do salário).' : ''}${hasIncome && p.incomeFrom !== 'cadastro' ? ` A renda média vem ${p.incomeMonths.length === 1 ? `só do extrato de ${monthLabel(p.incomeMonths[0])}: importe mais extratos para uma média melhor` : `dos extratos de ${p.incomeMonths.map(monthLabel).join(', ')}`}.` : ''}</p></section>
  </div>`;
}

function budgetCategories(spent: Map<string, number>, avg: Map<string, number>): string[] {
  const set = new Set<string>();
  for (const r of parseRules(data.rulesText).rules) set.add(r.category);
  for (const v of Object.values(data.overrides)) set.add(v);
  for (const k of Object.keys(data.budgets ?? {})) set.add(k);
  for (const k of spent.keys()) set.add(k);
  for (const k of avg.keys()) set.add(k);
  set.add(PEOPLE);
  set.delete(UNCLASSIFIED);
  for (const c of NOT_BUDGETABLE) set.delete(c);
  const weight = (c: string) => Math.max(avg.get(c) ?? 0, spent.get(c) ?? 0);
  return [...set].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b, 'pt-BR'));
}

function moneyInput(cents: number | undefined): string {
  return cents ? decimalBR(cents).replace(/\B(?=(\d{3})+(?!\d))/, '.') : '';
}

function renderBudgets(): string {
  const rules = parseRules(data.rulesText).rules;
  const budgets = data.budgets ?? {};
  const m = monthSel ? monthView(data, monthSel, rules) : undefined;
  const base = monthSel ? baseline(data, monthSel, 3, rules) : { periods: [], spend: 0, byCategory: new Map<string, number>() };
  // média para sugestão: inclui o mês selecionado quando não há meses anteriores
  const avg = base.periods.length || !m ? base.byCategory : new Map(m.byCategory.map((b) => [b.label, b.value]));
  const spent = new Map((m?.byCategory ?? []).map((b) => [b.label, b.value]));
  const bs = budgetStatus(budgets, m?.byCategory ?? [], base.byCategory);
  const rowsByCat = new Map(bs.rows.map((r) => [r.category, r]));
  const cats = budgetCategories(spent, avg);
  const avgLabel = base.periods.length ? `Média ${plural(base.periods.length, 'mês', 'meses')}` : 'Referência';

  const noCardMonth = !!monthSel && hasPeriod(data, monthSel) && data.statements.some((s) => s.kind === 'fatura') && !data.statements.some((s) => s.kind === 'fatura' && s.period === monthSel);
  const rows = cats
    .map((c) => {
      const r = rowsByCat.get(c);
      const sp = Math.max(0, spent.get(c) ?? 0);
      return `<tr>
        <td><div class="desc">${esc(c)}</div></td>
        <td class="num muted">${avg.get(c) ? brl(avg.get(c)!) : '—'}</td>
        <td class="num">${sp ? brl(sp) : '<span class="muted">—</span>'}</td>
        <td class="num"><span class="money-input"><span>R$</span><input type="text" inputmode="decimal" data-action="budget-set" data-key="${esc(c)}" value="${esc(moneyInput(budgets[c]))}" placeholder="sem limite" aria-label="Limite mensal de ${esc(c)}"></span></td>
        <td class="b-use">${r && monthSel && !hasPeriod(data, monthSel) ? '<span class="muted">—</span>' : r && noCardMonth && r.level !== 'over' ? `${meter(r.ratio, r.level)}<span class="muted num">${pct(r.spent, r.limit)} até agora</span>` : r ? `${meter(r.ratio, r.level)}<span class="lvl-text lvl-${r.level} num">${pct(r.spent, r.limit)}</span>` : ''}</td>
      </tr>`;
    })
    .join('');

  const unb = bs.unbudgeted.reduce((s, b) => s + b.value, 0);
  return `<div class="page-head"><div><h1>Limites por categoria</h1><div class="meta">Limite em R$ por categoria (ex.: Delivery até R$ 300), para quem quer um controle mais fino. O limite principal da casa é a meta de cada área em % da renda, em Áreas e metas. O uso é calculado com a fatura e o extrato do mês${monthSel ? ` (${monthLabel(monthSel)})` : ''}.</div></div>
    <div class="head-actions">${monthPicker()}<button class="btn" data-action="budget-suggest" title="Preenche as categorias sem limite com a média arredondada">Sugerir pela média</button>${Object.keys(budgets).length ? '<button class="btn danger" data-action="budget-clear">Limpar</button>' : ''}</div></div>
  <div class="stack">
    ${monthSel && !hasPeriod(data, monthSel) ? `<div class="callout warn"><span class="ico">●</span><span>Não há fatura nem extrato de ${monthLabel(monthSel)}: o gasto deste mês não aparece, então o uso dos limites aparece menor do que é.</span></div>` : ''}
    ${monthSel && hasPeriod(data, monthSel) && data.statements.some((s) => s.kind === 'fatura') && !data.statements.some((s) => s.kind === 'fatura' && s.period === monthSel) ? `<div class="callout warn"><span class="ico">●</span><span>Falta a fatura do cartão com as compras de ${monthLabel(monthSel)}: o gasto no cartão ainda não aparece, então o uso de cada limite está menor do que vai ser.</span></div>` : ''}
    <div class="grid kpis">
      ${kpi('Orçado por mês', brl(bs.limit), plural(bs.rows.length, 'categoria'))}
      ${monthSel && !hasPeriod(data, monthSel) ? `${kpi('Gasto nas categorias orçadas', '—', 'sem documentos deste mês')}${kpi('Ainda dá para gastar', '—', 'sem o gasto do mês, não dá para saber')}` : `${kpi('Gasto nas categorias orçadas', brl(bs.spent), bs.limit ? `${pct(bs.spent, bs.limit)} do orçado` : '')}
      ${kpi(bs.limit - bs.spent >= 0 ? 'Ainda dá para gastar' : 'Acima do orçado', brl(Math.abs(bs.limit - bs.spent)), bs.over.length ? `${plural(bs.over.length, 'categoria estourada', 'categorias estouradas')}` : '')}`}
      ${monthSel && !hasPeriod(data, monthSel) ? '' : bs.rows.length ? kpi('Fora do orçamento', brl(unb), unb ? `gasto em ${plural(bs.unbudgeted.length, 'categoria')} sem limite` : 'tudo coberto') : kpi('Fora do orçamento', '—', 'nenhum limite criado ainda')}
    </div>
    <section class="card"><div class="table-wrap"><table class="data budgets">
      <thead><tr><th>Categoria</th><th class="num">${avgLabel}</th><th class="num">${monthSel ? monthLabel(monthSel) : 'Mês'}</th><th class="num">Limite mensal</th><th>Uso</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <p class="note">Digite o limite e saia do campo para salvar; deixe em branco para não orçar. A partir de 80% do limite a categoria fica em alerta.</p></section>
  </div>`;
}

function pageHead(a: Analysis, extra = ''): string {
  const s = a.st;
  const meta = [
    bankLabel(s),
    s.source === 'pdf' ? 'PDF' : s.source === 'csv' ? 'CSV' : s.source === 'ofx' ? 'OFX' : 'Planilha',
    s.dueDate ? `vence ${dateBR(s.dueDate)}` : '',
    s.kind === 'extrato' && s.startDate && s.endDate ? `${dateBR(s.startDate)} a ${dateBR(s.endDate)}` : '',
    plural(s.txs.length, 'lançamento'),
  ].filter(Boolean);
  const open = isOpenFatura(s, today())
    ? `<div class="callout info open-bill"><span class="ico"></span><span><b>Fatura aberta</b>: compras até ${s.endDate ? dateBR(s.endDate) : 'a data do arquivo'}${s.dueDate ? `, vence ${dateBR(s.dueDate)}` : ''}. Até fechar, pode faltar compra. Exporte de novo quando quiser acompanhar (o arquivo novo substitui este) e, quando fechar, importe o PDF: ele substitui este e mantém suas anotações.${s.txs.some((t) => t.holder) ? ' Quem fez cada compra veio do histórico das faturas; confira em Transações.' : ''}</span></div>`
    : '';
  return `<div class="page-head"><div><h1>${esc(docTitle(s))}</h1><div class="meta">${esc(meta.join(' · '))} · <span title="${esc(s.fileName)}">${esc(s.fileName)}</span></div></div>${extra}</div>${open}`;
}

function kpi(label: string, value: string, sub = ''): string {
  return `<div class="card kpi"><div class="kpi-label">${label}</div><div class="kpi-value num">${value}</div>${sub ? `<div class="kpi-sub">${sub}</div>` : ''}</div>`;
}

// ----- Resumo -----

function renderSummary(a: Analysis): string {
  const s = a.st;
  const kpis =
    s.kind === 'fatura'
      ? [
          kpi('Gasto do período', brl(a.spend), 'compras + encargos − estornos'),
          kpi('Parcelas nesta fatura', brl(a.instTotal), `${pct(a.instTotal, a.spend)} do gasto · ${plural(a.installments.length, 'parcela')}`),
          kpi('Assinaturas / mês', brl(a.subsMonthly), `${brl(a.subsMonthly * 12)} por ano`),
          kpi('Parcelas futuras', brl(a.futureInst), a.futureSchedule.length ? `até ${a.futureSchedule[a.futureSchedule.length - 1].label}` : 'nada comprometido'),
        ]
      : [
          kpi('Entradas', brl(a.income), 'salário, Pix recebidos…'),
          kpi('Gastos', brl(a.spend), 'saídas − reembolsos'),
          kpi('Faturas de cartão pagas', brl(a.cardBills), 'fora do gasto (já está na fatura)'),
          kpi('Assinaturas / mês', brl(a.subsMonthly), `${brl(a.subsMonthly * 12)} por ano`),
        ];

  const alerts = a.alerts.length
    ? `<ul class="list">${a.alerts.map((t) => `<li class="callout ${/não bateu/.test(t) ? 'bad' : 'warn'}"><span class="ico" aria-hidden="true">⚠</span><span>${esc(t)}</span></li>`).join('')}</ul>`
    : '';
  const highlights = a.highlights.length ? `<ul class="list highlights">${a.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>` : '';

  const charts: string[] = [];
  if (a.byHolder.length > 1) charts.push(card('Por pessoa', hbars(a.byHolder, { total: a.spend, action: 'filter-holder', active: filters.holder }), 'clique para filtrar'));
  if (a.byCard.length > 1) charts.push(card('Por cartão', hbars(a.byCard, { total: a.spend })));
  charts.push(card('Top estabelecimentos', hbars(a.topMerchants, { total: a.spend, max: 10 }), 'sem estornos'));
  charts.push(card(s.kind === 'fatura' ? 'Compras por dia' : 'Gastos por dia', dailyChart(a), s.kind === 'fatura' ? 'sem parcelas de compras antigas' : ''));

  return `${pageHead(a)}
  <div class="stack">
    <div class="grid kpis">${kpis.join('')}</div>
    ${docSplitCard(data, s)}
    <div class="grid main-side">
      ${card('Gastos por categoria', hbars(a.byCategory, { total: a.spend, action: 'filter-cat', max: 30 }), 'clique para ver as transações')}
      <div class="stack">
        ${s.kind === 'fatura' ? closingCard(a) : extratoClosingCard(a)}
        ${alerts || highlights ? `<div class="card"><header><h2>Destaques</h2></header><div class="stack" style="gap:12px">${alerts}${highlights}</div></div>` : ''}
      </div>
    </div>
    <div class="grid two">${charts.join('')}</div>
    ${checksCard(a)}
  </div>`;
}

function card(title: string, content: string, sub = ''): string {
  return `<section class="card"><header><h2>${esc(title)}</h2>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</header>${content}</section>`;
}

function dailyChart(a: Analysis): string {
  if (!a.byDay.length) return '<div class="empty-chart">Sem compras no período.</div>';
  const first = a.byDay[0].label;
  const last = a.byDay[a.byDay.length - 1].label;
  const map = new Map(a.byDay.map((b) => [b.label, b]));
  const days: Bar[] = [];
  const d = new Date(first + 'T12:00:00Z');
  const end = new Date(last + 'T12:00:00Z');
  while (d <= end && days.length < 400) {
    const iso = d.toISOString().slice(0, 10);
    days.push(map.get(iso) ?? { label: iso, value: 0, count: 0 });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return columns(days, {
    labelFn: (b) => b.label.slice(8, 10) + (b.label.slice(8, 10) === '01' || b === days[0] ? '/' + b.label.slice(5, 7) : ''),
    tipFn: (b) => `${dateBR(b.label)}\n${brl(b.value)} · ${plural(b.count, 'compra')}`,
    every: Math.max(1, Math.ceil(days.length / 10)),
  });
}

function closingCard(a: Analysis): string {
  const p = a.payments;
  const rows: string[] = [];
  rows.push(`<tr><td class="op"></td><td>Gasto do período</td><td class="num">${brl(a.spend)}</td></tr>`);
  if (p.previousBalance !== undefined) {
    rows.push(`<tr><td class="op">−</td><td>Adiantamentos desta fatura</td><td class="num">${brl(p.advances)}</td></tr>`);
    if (p.previousUnpaid) {
      rows.push(
        `<tr><td class="op">${p.previousUnpaid > 0 ? '+' : '−'}</td><td>${p.previousUnpaid > 0 ? 'Saldo da fatura anterior não pago' : 'Crédito da fatura anterior'}</td><td class="num">${brl(Math.abs(p.previousUnpaid))}</td></tr>`,
      );
    }
  }
  const total = a.due !== undefined ? brl(a.due) : '—';
  rows.push(`<tr class="total"><td class="op">=</td><td>Total a pagar</td><td class="num">${total}</td></tr>`);

  let badge = '';
  if (a.dueMatches === true) badge = '<span class="badge good">✓ bate com a fatura</span>';
  else if (a.dueMatches === false) badge = `<span class="badge bad">✗ impresso: ${brl(a.printedDue!)}</span>`;
  else if (a.due !== undefined) badge = `<span class="badge info">${a.previousEstimated ? 'estimado' : 'calculado'}</span>`;

  const notes: string[] = [];
  const prevPays = p.allocations.filter((x) => x.toPrevious > 0);
  if (prevPays.length) {
    const amount = prevPays.reduce((s, x) => s + x.toPrevious, 0);
    const dates = prevPays.map((x) => dateBR(x.date)).join(' e ');
    notes.push(
      `O pagamento de ${brl(amount)} da fatura anterior (${dates}) ficou de fora da análise — ele quitou ${p.previousBalance !== undefined ? `o saldo de ${brl(p.previousBalance)}` : 'a fatura passada'}, não é gasto deste mês.`,
    );
  }
  if (a.previousSource === 'historico' && a.previousFrom) {
    notes.push(`Saldo anterior obtido da fatura de ${monthLabel(a.previousFrom)} já importada${a.previousEstimated ? ' (estimado)' : ''}.`);
  }
  let warn = '';
  const prevImported = data.statements.some((s) => s.kind === 'fatura' && s.period === addMonths(a.st.period, -1));
  if (isOpenFatura(a.st, today())) {
    warn = `<p class="note">Fatura ainda aberta: o total a pagar aparece quando ela fechar e você importar o PDF.</p>`;
  } else if (p.previousBalance === undefined && !p.allocations.length && prevImported) {
    warn = `<div class="callout info" style="margin-top:10px"><span class="ico">●</span><span>Este arquivo traz só as compras, sem o saldo da fatura anterior e sem os pagamentos, então o total a pagar não aparece aqui. O gasto do período acima está certo. Para o total exato, importe o PDF desta fatura.</span></div>`;
  } else if (p.previousBalance === undefined) {
    warn = `<div class="callout warn" style="margin-top:10px"><span class="ico">⚠</span><span>Não sei o saldo da fatura anterior, então não dá para separar o que foi pagamento dela e o que foi adiantamento${
      p.allocations.length ? ` (${plural(p.allocations.length, 'pagamento')} de ${brl(p.allocations.reduce((s, x) => s + x.amount, 0))})` : ''
    }. <button class="btn small" data-action="import">Importar a fatura de ${monthLabel(addMonths(a.st.period, -1))}</button></span></div>`;
  }
  return `<section class="card"><header><h2>Como fecha a conta</h2>${badge}</header>
    <table class="ledger"><tbody>${rows.join('')}</tbody></table>
    ${notes.map((n) => `<p class="note">${esc(n)}</p>`).join('')}${warn}</section>`;
}

function extratoClosingCard(a: Analysis): string {
  const sm = a.st.summary;
  const outflow = a.spend + a.cardBills + a.invest + a.internal;
  const rows: string[] = [];
  if (sm.openingBalance !== undefined) rows.push(`<tr><td class="op"></td><td>Saldo inicial</td><td class="num">${brl(sm.openingBalance)}</td></tr>`);
  rows.push(`<tr><td class="op">+</td><td>Entradas</td><td class="num">${brl(a.income)}</td></tr>`);
  rows.push(`<tr><td class="op">−</td><td>Gastos</td><td class="num">${brl(a.spend)}</td></tr>`);
  if (a.cardBills) rows.push(`<tr><td class="op">−</td><td>Faturas de cartão</td><td class="num">${brl(a.cardBills)}</td></tr>`);
  if (a.invest) rows.push(`<tr><td class="op">${a.invest > 0 ? '−' : '+'}</td><td>Aplicações / resgates</td><td class="num">${brl(Math.abs(a.invest))}</td></tr>`);
  if (a.internal) rows.push(`<tr><td class="op">${a.internal > 0 ? '−' : '+'}</td><td>Transferências entre vocês</td><td class="num">${brl(Math.abs(a.internal))}</td></tr>`);
  const result = (sm.openingBalance ?? 0) + a.income - outflow;
  rows.push(`<tr class="total"><td class="op">=</td><td>${sm.openingBalance !== undefined ? 'Saldo final' : 'Resultado do período'}</td><td class="num">${brl(result)}</td></tr>`);
  let badge = '';
  if (sm.closingBalance !== undefined) {
    badge = sm.closingBalance === result ? '<span class="badge good">✓ bate com o extrato</span>' : `<span class="badge bad">✗ extrato: ${brl(sm.closingBalance)}</span>`;
  }
  return `<section class="card"><header><h2>Como fecha a conta</h2>${badge}</header>
    <table class="ledger"><tbody>${rows.join('')}</tbody></table>
    <p class="note">Pagamentos de fatura e aplicações não entram no gasto: o detalhe das compras do cartão está na fatura.</p></section>`;
}

function checksCard(a: Analysis): string {
  if (!a.checks.length) return '';
  const ok = a.checksOk;
  return `<section class="card"><details class="checks"${ok ? '' : ' open'}>
    <summary>${ok ? '✓' : '✗'} Conferências com os totais impressos — ${a.checks.filter((c) => c.ok).length} de ${a.checks.length} batem</summary>
    <ul class="list">${a.checks
      .map(
        (c) =>
          `<li><span>${c.ok ? '<span class="badge good">✓</span>' : '<span class="badge bad">✗</span>'} ${esc(c.label)}</span><span class="num muted">impresso ${brl(c.expected)} · calculado ${brl(c.actual)}</span></li>`,
      )
      .join('')}</ul></details></section>`;
}

// ----- Parcelas -----

function renderInstallments(a: Analysis): string {
  if (!a.installments.length) return `${pageHead(a)}<div class="card">Nenhuma compra parcelada nesta fatura.</div>`;
  const rows = a.installments
    .map((i) => {
      const progress = (i.n / i.total) * 100;
      return `<tr class="${i.endsNow ? 'ends-now' : ''}">
        <td><div class="desc">${esc(i.tx.desc)}</div><div class="tags">${i.tx.holder ? `<span class="badge muted">${esc(i.tx.holder)}</span>` : ''}<span class="badge muted">${esc(i.tx.category)}</span></div></td>
        <td class="num">${i.n}/${i.total}</td>
        <td><span class="progress" data-tip="${i.n} de ${i.total} parcelas pagas"><span style="width:${progress}%"></span></span></td>
        <td class="num">${brl(i.value)}</td>
        <td class="num">${brl(i.totalApprox)}</td>
        <td class="num">${i.remaining ? brl(i.remaining) : '—'}</td>
        <td>${i.endsNow ? '<span class="badge good">✓ termina nesta fatura</span>' : `${monthLabel(i.endPeriod)} <span class="muted">(${plural(i.remainingCount, 'fatura')})</span>`}</td>
      </tr>`;
    })
    .join('');
  const ending = a.installments.filter((i) => i.endsNow);
  return `${pageHead(a)}<div class="stack">
    <div class="grid kpis">
      ${kpi('Parcelas nesta fatura', brl(a.instTotal), `${pct(a.instTotal, a.spend)} do gasto`)}
      ${kpi('Ainda falta pagar', brl(a.futureInst), 'parcelas já comprometidas')}
      ${kpi('Terminam agora', plural(ending.length, 'compra'), ending.length ? `liberam ${brl(ending.reduce((s, i) => s + i.value, 0))}/mês` : '')}
      ${kpi('Próxima fatura', brl(a.futureSchedule[0]?.value ?? 0), 'só em parcelas')}
    </div>
    ${card('Parcelas já comprometidas nas próximas faturas', columns(a.futureSchedule, { tipFn: (b) => `${b.label}\n${brl(b.value)} · ${plural(b.count, 'parcela')}` }), 'considera apenas compras parceladas desta fatura')}
    <section class="card"><div class="table-wrap"><table class="data">
      <thead><tr><th>Compra</th><th class="num">Parcela</th><th>Progresso</th><th class="num">Valor da parcela</th><th class="num">Total aprox.</th><th class="num">Falta</th><th>Termina em</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><td>Total</td><td></td><td></td><td class="num">${brl(a.instTotal)}</td><td class="num">${brl(a.installments.reduce((s, i) => s + i.totalApprox, 0))}</td><td class="num">${brl(a.futureInst)}</td><td></td></tr></tfoot>
    </table></div></section>
  </div>`;
}

// ----- Assinaturas -----

function renderSubscriptions(a: Analysis): string {
  const list = a.subscriptions;
  const rows = list
    .map(
      (s) => `<tr>
      <td><div class="desc">${esc(s.desc)}</div><div class="tags">${s.holders.map((h) => `<span class="badge muted">${esc(h)}</span>`).join('')}${s.count > 1 ? `<span class="badge warn">cobrada ${s.count}×</span>` : ''}</div></td>
      <td class="muted">${esc(s.reason)}</td>
      <td class="num">${brl(s.value)}</td>
      <td class="num">${brl(s.annual)}</td>
      <td class="right">${s.manual ? `<button class="btn small" data-action="unmark-sub" data-key="${esc(s.key)}">Desfazer marcação</button>` : `<button class="btn small" data-action="not-sub" data-key="${esc(s.key)}">Não é assinatura</button>`}</td>
    </tr>`,
    )
    .join('');
  const subAlerts = a.alerts.filter((t) => /Assinatura|streaming/.test(t));
  return `${pageHead(a)}<div class="stack">
    <div class="grid kpis">
      ${kpi('Assinaturas / mês', brl(a.subsMonthly), plural(list.length, 'serviço'))}
      ${kpi('Projeção anual', brl(a.subsMonthly * 12), 'se nada mudar')}
      ${kpi('Peso no gasto', pct(a.subsMonthly, a.spend), 'do gasto do período')}
      ${kpi('Maior assinatura', list[0] ? brl(list[0].value) : '—', list[0] ? esc(list[0].desc) : '')}
    </div>
    ${subAlerts.map((t) => `<div class="callout warn"><span class="ico">⚠</span><span>${esc(t)}</span></div>`).join('')}
    ${list.length > 1 ? card('Quanto cada uma pesa', hbars(list.map((x) => ({ label: x.desc, value: x.value, count: x.count, hint: `${brl(x.annual)} por ano` })), { total: a.subsMonthly, max: 12 }), 'por mês, da maior para a menor') : ''}
    <section class="card">
      ${list.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Serviço</th><th>Por que foi detectada</th><th class="num">Neste mês</th><th class="num">Por ano</th><th></th></tr></thead><tbody>${rows}</tbody>
      <tfoot><tr><td>Total</td><td></td><td class="num">${brl(a.subsMonthly)}</td><td class="num">${brl(a.subsMonthly * 12)}</td><td></td></tr></tfoot></table></div>` : '<p>Nenhuma assinatura detectada.</p>'}
      <p class="note">Detectamos por nome conhecido (streaming, apps, academia, seguros, operadoras…) ou por recorrência: o mesmo estabelecimento em 2+ ${a.st.kind === 'fatura' ? 'faturas' : 'extratos'} com valor parecido (±15%) e sem parcela. Para marcar outra, use a caixa “Assinatura” na aba Transações.</p>
    </section>
  </div>`;
}

// ----- Transações -----

function categoryOptions(): string[] {
  const set = new Set<string>();
  for (const r of parseRules(data.rulesText).rules) set.add(r.category);
  for (const v of Object.values(data.overrides)) set.add(v);
  if (current) for (const t of current.txs) set.add(t.category);
  [UNCLASSIFIED, PEOPLE, REFUND_CAT].forEach((c) => set.add(c));
  [PAYMENT_CAT, INVEST_CAT].forEach((c) => set.delete(c));
  return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

function filteredTxs(a: Analysis): TxView[] {
  const q = filters.q
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
  return a.txs.filter((t) => {
    if (filters.type === 'todos') {
      // tudo
    } else if (filters.type) {
      if (t.type !== filters.type) return false;
    } else if (!['compra', 'estorno', 'encargo'].includes(t.type)) return false;
    if (filters.cat && t.category !== filters.cat) return false;
    if (filters.holder && (t.holder ?? (a.st.kind === 'extrato' ? 'Conta' : 'Titular')) !== filters.holder) return false;
    if (filters.inst && !t.inst) return false;
    if (filters.sub && !t.sub) return false;
    if (filters.unc && t.category !== UNCLASSIFIED) return false;
    if (filters.tag && !(t.note?.tags ?? []).includes(filters.tag)) return false;
    if (filters.person && (t.person || '-') !== filters.person) return false;
    if (filters.scope && (isPersonal(houseOf(data), t) ? 'pessoal' : 'casa') !== filters.scope) return false;
    if (q) {
      const hay = `${t.desc} ${t.raw} ${t.category} ${t.holder ?? ''} ${t.card ?? ''} ${(t.note?.tags ?? []).join(' ')} ${t.note?.note ?? ''} ${t.note?.split?.with ?? ''}`
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

const PAY_ROLE_LABEL: Record<string, string> = {
  anterior: 'fatura anterior',
  adiantamento: 'adiantamento',
  misto: 'misto',
  indefinido: 'saldo anterior desconhecido',
};

/** No extrato: "Compra no débito", "Transferência enviada pelo Pix"… (o que vem antes da contraparte). */
function viaLabel(t: TxView): string {
  const raw = t.raw.replace(/\s+/g, ' ').trim();
  if (raw === t.desc || !raw.endsWith(t.desc)) return '';
  return raw.slice(0, raw.length - t.desc.length).replace(/\s*[-–]\s*$/, '').trim();
}

function txRow(t: TxView, cats: string[]): string {
  const tags: string[] = [];
  if (t.inst) tags.push(`<span class="badge info">parcela ${t.inst.n}/${t.inst.total}</span>`);
  const via = viaLabel(t);
  if (via) tags.push(`<span class="badge muted">${esc(via)}</span>`);
  if (t.type !== 'compra') tags.push(`<span class="badge muted">${TYPE_LABELS[t.type]}</span>`);
  if (t.payRole) {
    const extra = t.payRole === 'misto' ? `: ${brl(t.payPrev ?? 0)} anterior + ${brl(t.payCur ?? 0)} adiantamento` : '';
    tags.push(`<span class="badge ${t.payRole === 'adiantamento' || t.payRole === 'misto' ? 'info' : 'muted'}">${PAY_ROLE_LABEL[t.payRole]}${extra}</span>`);
  }
  if (t.holder) tags.push(`<span class="badge muted">${esc(t.holder)}</span>`);
  if (t.card) tags.push(`<span class="badge muted">•••• ${esc(t.card)}</span>`);
  if (t.person !== undefined && data.people?.length) tags.push(`<span class="badge person">${esc(t.person ? data.people.find((p) => p.id === t.person)?.name ?? '' : 'sem pessoa')}</span>`);
  if (t.internal) tags.push(`<span class="badge muted" title="Pix entre pessoas da família: não conta como gasto nem renda">entre vocês</span>`);
  if (t.note?.category) tags.push(`<span class="badge info" title="Categoria escolhida só para este lançamento">categoria só deste</span>`);
  tags.push(...noteBadges(t.note, t.amount));
  const fixedCat = t.type === 'pagamento' || t.type === 'fatura' || t.type === 'investimento';
  const catCell = fixedCat
    ? `<span class="muted">${esc(t.category)}</span>`
    : `<select data-action="set-cat" data-key="${esc(t.key)}" data-name="${esc(t.subName ?? t.desc)}"${t.note?.category ? ` data-id="${esc(t.id)}"` : ''} aria-label="Categoria de ${esc(t.desc)}" title="Vale para todas as compras desta loja, em todos os meses">${cats
        .map((c) => `<option${c === t.category ? ' selected' : ''}>${esc(c)}</option>`)
        .join('')}<option value="__new__">+ Nova categoria…</option></select>`;
  const canSub = t.type === 'compra' || t.type === 'encargo';
  return `<tr>
    <td class="date">${dateBR(t.date)}</td>
    <td><div class="desc-line"><div class="desc" title="${esc(t.raw)}">${esc(t.desc)}</div>${fixedCat ? '' : noteButton(t.id, !!(t.note && (t.note.tags || t.note.note || t.note.split)))}</div>${tags.length ? `<div class="tags">${tags.join('')}</div>` : ''}</td>
    <td>${catCell}</td>
    <td class="right">${canSub ? `<input type="checkbox" data-action="toggle-sub" data-key="${esc(t.key)}"${t.sub ? ' checked' : ''} aria-label="Assinatura" title="${esc(t.subReason ?? 'Marcar como assinatura')}">` : ''}</td>
    <td class="num ${t.amount < 0 ? 'neg' : ''}">${brl(t.amount)}</td>
  </tr>`;
}

function renderTxTable(a: Analysis): string {
  const rows = filteredTxs(a);
  const cats = categoryOptions();
  const total = rows.reduce((s, t) => s + t.amount, 0);
  return `<div class="table-wrap"><table class="data tx">
    <thead><tr><th>Data</th><th>Descrição</th><th>Categoria <span class="muted small">(vale para a loja toda)</span></th><th class="right">Assinatura</th><th class="num">Valor</th></tr></thead>
    <tbody>${rows.length ? rows.map((t) => txRow(t, cats)).join('') : '<tr><td colspan="5" class="muted">Nenhum lançamento com esses filtros.</td></tr>'}</tbody>
    <tfoot><tr><td colspan="4">${plural(rows.length, 'lançamento')}</td><td class="num">${brl(total)}</td></tr></tfoot>
  </table></div>`;
}

function renderTransactions(a: Analysis): string {
  const cats = [...new Set(a.txs.map((t) => t.category))].sort((x, y) => x.localeCompare(y, 'pt-BR'));
  const holders = [...new Set(a.txs.map((t) => t.holder ?? (a.st.kind === 'extrato' ? 'Conta' : 'Titular')))];
  const docTags = [...new Set(a.txs.flatMap((t) => t.note?.tags ?? []))].sort((x, y) => x.localeCompare(y, 'pt-BR'));
  const typeOpts =
    a.st.kind === 'fatura'
      ? [
          ['', 'Gastos (sem pagamentos)'],
          ['compra', 'Compras'],
          ['estorno', 'Estornos'],
          ['encargo', 'Encargos'],
          ['pagamento', 'Adiantamentos e pagamentos'],
          ['todos', 'Todos os lançamentos'],
        ]
      : [
          ['', 'Gastos'],
          ['compra', 'Saídas'],
          ['receita', 'Entradas'],
          ['estorno', 'Reembolsos'],
          ['fatura', 'Faturas de cartão'],
          ['investimento', 'Investimentos'],
          ['todos', 'Todos os lançamentos'],
        ];
  const sel = (action: string, value: string, opts: string[][], label: string) =>
    `<select data-action="${action}" aria-label="${label}">${opts.map(([v, l]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  return `${pageHead(a, '<button class="btn" data-action="export-csv">Exportar CSV</button>')}
  <section class="card">
    <div class="filters">
      <input type="search" id="tx-search" data-action="search" placeholder="Buscar descrição, categoria, pessoa…" value="${esc(filters.q)}" aria-label="Buscar">
      <details class="filters-more"${window.innerWidth > 600 || Object.entries(filters).some(([k, v]) => k !== 'q' && v) ? ' open' : ''}><summary class="btn small">Filtros${Object.entries(filters).filter(([k, v]) => k !== 'q' && v).length ? ` (${Object.entries(filters).filter(([k, v]) => k !== 'q' && v).length})` : ''}</summary><div class="filters-inner">
      ${sel('f-cat', filters.cat, [['', 'Todas as categorias'], ...cats.map((c) => [c, c])], 'Categoria')}
      ${holders.length > 1 ? sel('f-holder', filters.holder, [['', 'Todas as pessoas'], ...holders.map((h) => [h, h])], 'Pessoa') : ''}
      ${sel('f-type', filters.type, typeOpts, 'Tipo')}
      ${data.people?.length ? sel('f-person', filters.person, [['', 'Todas as pessoas da família'], ...data.people.map((p) => [p.id, p.name]), ['-', 'Sem pessoa definida']], 'Pessoa da família') : ''}
      ${sel('f-scope', filters.scope, [['', 'Casa e pessoal'], ['casa', 'Só da casa'], ['pessoal', 'Só pessoal']], 'Da casa ou pessoal')}
      ${docTags.length ? sel('f-tag', filters.tag, [['', 'Todas as etiquetas'], ...docTags.map((x) => [x, '#' + x])], 'Etiqueta') : ''}
      <label class="check"><input type="checkbox" data-action="f-inst"${filters.inst ? ' checked' : ''}> Só parceladas</label>
      <label class="check"><input type="checkbox" data-action="f-sub"${filters.sub ? ' checked' : ''}> Só assinaturas</label>
      <label class="check"><input type="checkbox" data-action="f-unc"${filters.unc ? ' checked' : ''}> Só a classificar</label>
      </div></details>
      ${Object.values(filters).some(Boolean) ? '<button class="btn small" data-action="clear-filters">Limpar filtros</button>' : ''}
    </div>
    <div id="tx-table">${renderTxTable(a)}</div>
    <p class="note">Ao trocar a categoria de uma linha, a escolha vale para todas as compras desse estabelecimento, em todas as faturas. Para mudar só um lançamento, dividir com alguém ou pôr etiquetas, use o botão “Anotar” ao lado da descrição.</p>
  </section>`;
}

async function exportCsv(a: Analysis): Promise<void> {
  const rows = filteredTxs(a);
  const q = (v: string) => (/[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [['Data', 'Descrição', 'Categoria', 'Tipo', 'Portador', 'Cartão', 'Parcela', 'Assinatura', 'Etiquetas', 'Dividido com', 'Sua parte', 'Nota', 'Valor'].join(';')];
  for (const t of rows) {
    lines.push(
      [
        dateBR(t.date),
        q(t.desc),
        q(t.category),
        TYPE_LABELS[t.type],
        q(t.holder ?? ''),
        t.card ?? '',
        t.inst ? `${t.inst.n}/${t.inst.total}` : '',
        t.sub ? 'sim' : '',
        q((t.note?.tags ?? []).join(', ')),
        q(t.note?.split?.with ?? ''),
        t.note?.split ? decimalBR(Math.min(t.note.split.mine, t.amount)) : '',
        q(t.note?.note ?? ''),
        decimalBR(t.amount),
      ].join(';'),
    );
  }
  const name = `raio-x-${a.st.kind}-${a.st.period}.csv`;
  try {
    if (await saveTextFile(name, '﻿' + lines.join('\r\n') + '\r\n', 'text/csv;charset=utf-8', 'csv')) toast(`CSV exportado (${plural(rows.length, 'linha')}).`);
  } catch (e) {
    toast(`Não consegui salvar: ${(e as Error).message}`, 'error');
  }
}

// ----- Histórico -----

function renderHistory(): string {
  const kinds = new Set(data.statements.map((s) => s.kind));
  if (!kinds.has(histKind)) histKind = kinds.has('fatura') ? 'fatura' : 'extrato';
  const { rows, categories } = history(data, histKind);
  const toggle =
    kinds.size > 1
      ? `<div><button class="btn small${histKind === 'fatura' ? ' primary' : ''}" data-action="hist-kind" data-value="fatura">Faturas</button> <button class="btn small${histKind === 'extrato' ? ' primary' : ''}" data-action="hist-kind" data-value="extrato">Extratos</button></div>`
      : '';
  const label = (s: Statement) => (s.kind === 'fatura' ? monthLabel(s.period) : `${s.startDate ? dateShort(s.startDate) : ''}–${s.endDate ? dateShort(s.endDate) : ''}`);
  const chart = columns(
    rows.map((r) => ({ label: label(r.st), value: r.spend, count: r.st.txs.length, ...(r.docs > 1 ? { hint: `${r.docs} documentos somados` } : {}) })),
    { tipFn: (b) => `${b.label}\nGasto ${brl(b.value)}`, mean: true },
  );
  const last = rows.slice(-12);
  const catHead = last.map((r) => `<th class="num">${esc(label(r.st))}${r.docs > 1 ? `<div class="muted small">${r.docs} ${r.st.kind === 'fatura' ? 'cartões' : 'contas'}</div>` : ''}</th>`).join('');
  const catRows = categories
    .map((c) => {
      const cells = last.map((r, i) => {
        const v = r.byCategory.get(c) ?? 0;
        let delta = '';
        if (i > 0) {
          const prev = last[i - 1].byCategory.get(c) ?? 0;
          if (prev > 0 && v !== prev) {
            const up = v > prev;
            delta = ` <span class="${up ? 'up' : 'down'}" title="${up ? 'subiu' : 'caiu'} ${pct(Math.abs(v - prev), prev)}">${up ? '▲' : '▼'}${pct(Math.abs(v - prev), prev)}</span>`;
          } else if (prev === 0 && v > 0) delta = ' <span class="up" title="novo">▲</span>';
        }
        return `<td class="num">${v ? brl(v) : '<span class="muted">—</span>'}${delta}</td>`;
      });
      return `<tr><td>${esc(c)}</td>${cells.join('')}</tr>`;
    })
    .join('');
  const totals = last.map((r) => `<td class="num">${brl(r.spend)}</td>`).join('');
  const docs = sortedStatements()
    .map((s) => {
      const a = analyze(s, { data });
      return `<tr>
        <td><div class="desc">${esc(docTitle(s))}</div><div class="tags"><span class="badge muted">${esc(bankLabel(s))}</span><span class="badge muted">${esc(s.source.toUpperCase())}</span>${
          a.checks.length ? (a.checksOk ? '<span class="badge good">✓ conferida</span>' : '<span class="badge bad">✗ conferência</span>') : ''
        }</div></td>
        <td class="muted">${esc(s.fileName)}</td>
        <td>${data.owners?.[s.id] ? esc(personName(data, data.owners[s.id])) : '<span class="muted">sem dono</span>'} <button class="link-btn small" data-action="tab" data-value="familia">mudar</button></td>
        <td class="num">${s.txs.length}</td>
        <td class="num">${brl(a.spend)}</td>
        <td class="right" style="white-space:nowrap"><button class="btn small" data-action="open-doc" data-value="${esc(s.id)}">Abrir</button> <button class="btn small danger" data-action="remove-doc" data-value="${esc(s.id)}">Remover</button></td>
      </tr>`;
    })
    .join('');
  return `<div class="page-head"><div><h1>Arquivos importados</h1><div class="meta">${plural(data.statements.length, 'documento importado', 'documentos importados')}</div></div>${toggle}</div>
  <div class="stack">
    <section class="card"><header><h2>Documentos importados</h2></header>
      <div class="table-wrap"><table class="data"><thead><tr><th>Documento</th><th>Arquivo</th><th>De quem</th><th class="num">Lançamentos</th><th class="num">Gasto</th><th></th></tr></thead><tbody>${docs}</tbody></table></div></section>
    <details class="how"><summary>Comparar os documentos (gasto e categorias de cada um)</summary>
    ${card(histKind === 'fatura' ? 'Gasto por fatura' : 'Gasto por extrato', chart)}
    <section class="card"><header><h2>Categorias mês a mês</h2><span class="sub">▲▼ variação em relação ao anterior</span></header>
      <div class="table-wrap"><table class="data"><thead><tr><th>Categoria</th>${catHead}</tr></thead><tbody>${catRows}</tbody>
      <tfoot><tr><td>Total</td>${totals}</tr></tfoot></table></div></section></details>
  </div>`;
}

// ----- Regras -----

function renderRules(): string {
  const text = rulesDraft ?? data.rulesText;
  const { rules, errors } = parseRules(text);
  const overrides = Object.entries(data.overrides).sort((a, b) => a[0].localeCompare(b[0]));
  const subs = Object.entries(data.subs).sort((a, b) => a[0].localeCompare(b[0]));
  return `<div class="page-head"><div><h1>Dados, backup e regras</h1><div class="meta">Seus dados, a senha e como o app escolhe as categorias.</div></div></div>
  <div class="stack">
    <section class="card"><header><h2>Casa e menu</h2></header>
      <p style="margin-top:0">Pessoas, renda, guardado, contas fixas, carro, animais e metas por área, um passo de cada vez. <button class="btn small" data-action="setup-restart">Refazer a configuração inicial</button></p>
      <h3 class="sub-h">Telas do menu</h3>
      <div class="menu-toggles">${OPTIONAL_TABS.map((t) => `<label class="check"><input type="checkbox" data-action="menu-toggle" data-value="${t}"${(data.hiddenTabs ?? []).includes(t) && !(t === 'carro' && (data.cars ?? []).length) ? '' : ' checked'}${t === 'carro' && (data.cars ?? []).length ? ' disabled title="Há carro cadastrado"' : ''}> ${TAB_LABELS[t]}${t === 'carro' && (data.cars ?? []).length ? ' <span class="muted small">(há carro cadastrado)</span>' : ''}</label>`).join('')}</div>
      <p class="note">Desmarque o que vocês não usam. Nada é apagado: a tela só sai do menu.</p>
    </section>
    <section class="card"><header><h2>Guardar meus dados</h2></header>
      <p style="margin-top:0">Tudo fica só neste navegador, neste computador. Para não perder: <b>arquivo de dados</b> = o app salva sozinho, a cada mudança, num arquivo seu (ex.: numa pasta do Google Drive); <b>backup</b> = uma cópia que você baixa quando quiser e guarda.</p>
    </section>
    <div class="grid two">
      ${dataFileCard()}
      <section class="card"><header><h2>Backup</h2></header>
        <p class="note" style="margin-top:0">Baixe uma cópia de tudo (faturas, extratos, escolhas e cadastros) para guardar ou levar para outro computador. “Importar backup” troca os dados deste computador pelos do arquivo.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn" data-action="backup-export">Baixar backup${vaultEnabled() ? ' (sem senha)' : ''}</button>
          ${vaultEnabled() ? '<button class="btn" data-action="backup-export-enc">Baixar backup com senha</button>' : ''}
          <button class="btn" data-action="backup-import">Importar backup</button>
          <button class="btn danger" data-action="wipe">Apagar tudo</button>
        </div>
      </section>
      ${securityCard()}
      ${updaterCard(host)}
    </div>
    <section class="card"><header><h2>Categorias que você escolheu</h2><span class="sub">valem para todas as compras da loja e têm prioridade sobre as regras</span></header>
      <div class="scroll">${overrides.length ? overrides.map(([k, v]) => `<div class="kv"><code title="${esc(k)}">${esc(k)}</code><span>${esc(v)} <button class="btn small" data-action="override-remove" data-key="${esc(k)}" aria-label="Desfazer esta escolha" title="Desfazer: volta a valer a regra automática">Desfazer</button></span></div>`).join('') : '<p class="muted">Nenhuma ainda. Troque a categoria de um gasto em Explorar gastos ou na lista de lançamentos de uma fatura.</p>'}</div>
    </section>
    <section class="card"><header><h2>Assinaturas marcadas à mão</h2></header>
      <div class="scroll">${subs.length ? subs.map(([k, v]) => `<div class="kv"><code title="${esc(k)}">${esc(k)}</code><span>${v ? '<span class="badge info">é assinatura</span>' : '<span class="badge muted">não é assinatura</span>'} <button class="btn small" data-action="sub-remove" data-key="${esc(k)}" aria-label="Desfazer marcação">Desfazer</button></span></div>`).join('') : '<p class="muted">Nenhuma marcação manual.</p>'}</div>
    </section>
    ${connectorCard(host, vaultEnabled())}
    <details class="card"${rulesDraft !== null ? ' open' : ''}><summary><h2 style="display:inline">Avançado: regras automáticas de categoria</h2> <span class="muted small">${plural(rules.length, 'regra')} · não precisa mexer aqui para usar o app</span></summary>
      <p class="note">Como o app escolhe a categoria sozinho. Uma regra por linha: <code>trecho do nome da loja =&gt; Categoria</code> (ex.: <code>padaria =&gt; Mercado</code>). A primeira que servir vence; acentos e maiúsculas não importam. Linhas com <code>#</code> são comentários; <code>~</code> no início é para quem conhece expressões regulares.</p>
      <textarea class="rules-editor" id="rules-text" spellcheck="false" aria-label="Regras de categoria">${esc(text)}</textarea>
      ${errors.length ? `<div class="callout bad" style="margin-top:8px"><span class="ico">✗</span><span>${errors.map(esc).join('<br>')}</span></div>` : ''}
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
        <button class="btn primary" data-action="rules-save">Salvar regras</button>
        <button class="btn" data-action="rules-reset">Restaurar padrão</button>
      </div>
    </details>
  </div>`;
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------

function refreshTable(): void {
  const host = document.getElementById('tx-table');
  if (host && current) host.innerHTML = renderTxTable(current);
}

app.addEventListener('click', async (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
  if (!el || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'button')) return;
  const action = el.dataset.action!;
  const value = el.dataset.value ?? '';
  const key = el.dataset.key ?? '';
  if (setupAction(action, el, host)) return;
  if (await fileAction(action, host)) return;
  if (await assistantAction(action, el, host)) return;
  if (planAction(action, el, host)) return;
  if (familyAction(action, el, host)) return;
  if (houseAction(action, el, host)) return;
  if (yearAction(action, el, host)) return;
  if (exploreAction(action, el, host)) return;
  if (carAction(action, el, host)) return;
  if (updaterAction(action, host)) return;
  if (await connectorAction(action, host)) return;
  switch (action) {
    case 'section': {
      const x = SECTIONS.find((s) => s.id === value);
      if (!x) break;
      const first = x.id === 'analise' ? (selected() ? 'resumo' : 'explorar') : x.tabs[0];
      const last = lastInSection[x.id];
      tab = last && !(DOC_TABS.includes(last) && !selected()) && !(data.hiddenTabs ?? []).includes(last) ? last : first;
      rulesDraft = null;
      render();
      window.scrollTo(0, 0);
      break;
    }
    case 'goto': {
      // abre uma tela já num mês (ex.: "Planejar janeiro" no fechamento)
      const t = el.dataset.tab;
      if (!t || !(t in TAB_LABELS)) break;
      tab = t as Tab;
      if (value) monthSel = value;
      render();
      window.scrollTo(0, 0);
      break;
    }
    case 'ask-later':
      snoozeAsk(today());
      render();
      break;
    case 'quick-add':
      if (!document.getElementById('q-text')) {
        tab = 'hoje';
        render();
      }
      document.querySelector('.hj-quick, .quick-card, #q-text')?.scrollIntoView({ block: 'center' });
      focusQuick();
      break;
    case 'tab':
      tab = value as Tab;
      rulesDraft = null;
      render();
      window.scrollTo(0, 0);
      break;
    case 'month':
      if (value) {
        monthSel = value;
        render();
      }
      break;
    case 'doc-scope': {
      // do card “Da casa × pessoal”: abre as transações do documento filtradas
      resetFilters();
      // ids de pessoa têm “:” (p:xxx): só o primeiro separa escopo e pessoa
      const i = value.indexOf(':');
      const scope = i < 0 ? value : value.slice(0, i);
      const person = i < 0 ? '' : value.slice(i + 1);
      filters.scope = scope;
      if (person) filters.person = person;
      tab = 'transacoes';
      render();
      window.scrollTo(0, 0);
      break;
    }
    case 'month-cat': {
      // abre as transações do primeiro documento do mês que tem a categoria
      const rules = parseRules(data.rulesText).rules;
      const m = monthSel ? monthView(data, monthSel, rules) : undefined;
      const doc = m?.docs.find((a) => a.spendTxs.some((t) => t.category === value)) ?? m?.docs[0];
      if (!doc) break;
      if (doc.st.source === 'manual') {
        tab = 'lancamentos';
        render();
        window.scrollTo(0, 0);
        break;
      }
      selectedId = doc.st.id;
      resetFilters();
      filters.cat = value;
      tab = 'transacoes';
      render();
      window.scrollTo(0, 0);
      break;
    }
    case 'go-unclassified': {
      const rules = parseRules(data.rulesText).rules;
      const m = monthSel ? monthView(data, monthSel, rules) : undefined;
      const doc = m?.docs.find((a) => a.st.source !== 'manual' && a.spendTxs.some((t) => t.category === UNCLASSIFIED)) ?? m?.docs.find((a) => a.spendTxs.some((t) => t.category === UNCLASSIFIED));
      if (!doc) break;
      if (doc.st.source === 'manual') {
        tab = 'lancamentos';
        render();
        window.scrollTo(0, 0);
        break;
      }
      selectedId = doc.st.id;
      resetFilters();
      filters.unc = true;
      tab = 'transacoes';
      render();
      window.scrollTo(0, 0);
      break;
    }
    case 'budget-suggest': {
      if (!monthSel) {
        toast('Importe uma fatura ou extrato primeiro.', 'info');
        break;
      }
      const rules = parseRules(data.rulesText).rules;
      const base = baseline(data, monthSel, 3, rules);
      const avg = base.periods.length ? base.byCategory : new Map(monthView(data, monthSel, rules).byCategory.map((b) => [b.label, b.value]));
      const sug = suggestBudgets(avg);
      const budgets = (data.budgets ??= {});
      let n = 0;
      for (const [c, v] of Object.entries(sug)) {
        if (!budgets[c]) {
          budgets[c] = v;
          n++;
        }
      }
      render();
      toast(n ? `${plural(n, 'limite sugerido', 'limites sugeridos')} pela média${base.periods.length ? '' : ' (só há este mês)'}. Ajuste à vontade.` : 'Todas as categorias com gasto já têm limite.', 'info');
      break;
    }
    case 'budget-clear':
      if (confirm('Remover todos os limites de orçamento?')) {
        data.budgets = {};
        render();
        toast('Orçamentos removidos.');
      }
      break;
    case 'setup-restart':
      startSetup();
      tab = 'setup';
      render();
      window.scrollTo(0, 0);
      break;
    case 'import':
      pickFiles(ACCEPT, true, (files) => void importFiles(files));
      break;
    case 'theme': {
      const dark = document.documentElement.dataset.theme
        ? document.documentElement.dataset.theme === 'dark'
        : matchMedia('(prefers-color-scheme: dark)').matches;
      const next = dark ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      setTheme(next);
      break;
    }
    case 'filter-cat':
      resetFilters();
      filters.cat = value;
      filters.type = '';
      tab = 'transacoes';
      render();
      window.scrollTo(0, 0);
      break;
    case 'filter-holder':
      resetFilters();
      filters.holder = value;
      tab = 'transacoes';
      render();
      window.scrollTo(0, 0);
      break;
    case 'clear-filters':
      resetFilters();
      render();
      break;
    case 'not-sub':
      data.subs[key] = false;
      toast('Marcado como “não é assinatura”.');
      render();
      break;
    case 'unmark-sub':
    case 'sub-remove':
      delete data.subs[key];
      render();
      break;
    case 'override-remove':
      delete data.overrides[key];
      toast('Escolha removida; voltam a valer as regras.');
      render();
      break;
    case 'export-csv':
      if (current) await exportCsv(current);
      break;
    case 'hist-kind':
      histKind = value as DocKind;
      render();
      break;
    case 'open-doc':
      selectedId = value;
      if (!DOC_TABS.includes(tab)) tab = 'resumo';
      resetFilters();
      render();
      break;
    case 'remove-doc': {
      const st = data.statements.find((s) => s.id === value);
      if (st && confirm(`Remover “${docTitle(st)}” (${st.fileName})?`)) {
        data.statements = data.statements.filter((s) => s.id !== value);
        if (selectedId === value) selectedId = undefined;
        toast('Documento removido.');
        render();
      }
      break;
    }
    case 'rules-save': {
      const text = (document.getElementById('rules-text') as HTMLTextAreaElement).value;
      const { errors } = parseRules(text);
      if (errors.length) {
        rulesDraft = text;
        render();
        toast('Corrija os erros antes de salvar.', 'error');
        return;
      }
      data.rulesText = text;
      rulesDraft = null;
      render();
      toast('Regras salvas. As categorias foram recalculadas.');
      break;
    }
    case 'rules-reset':
      if (confirm('Substituir suas regras pelas regras padrão?')) {
        data.rulesText = DEFAULT_RULES;
        rulesDraft = null;
        render();
        toast('Regras padrão restauradas.');
      }
      break;
    case 'backup-export': {
      const name = `raio-x-backup-${new Date().toISOString().slice(0, 10)}.json`;
      try {
        if (await saveTextFile(name, backupJson(data), 'application/json', 'json')) {
          toast('Backup exportado.');
          await fileAction('backup-exported', host);
        }
      } catch (err) {
        toast(`Não consegui salvar: ${(err as Error).message}`, 'error');
      }
      break;
    }
    case 'backup-export-enc': {
      const env = await vaultSeal(JSON.stringify(data));
      if (!env) break;
      const name = `raio-x-backup-criptografado-${new Date().toISOString().slice(0, 10)}.json`;
      try {
        if (await saveTextFile(name, JSON.stringify(env), 'application/json', 'json')) {
          toast('Backup criptografado exportado. Para importar, use a mesma senha.');
          await fileAction('backup-exported', host);
        }
      } catch (err) {
        toast(`Não consegui salvar: ${(err as Error).message}`, 'error');
      }
      break;
    }
    case 'vault-unlock':
      await unlockNow();
      break;
    case 'vault-reset':
      if (confirm('Apagar todos os dados protegidos deste computador? Sem a senha eles não podem ser recuperados.') && confirm('Tem certeza? Isso não pode ser desfeito.')) {
        vaultForget();
        data = emptyData();
        selectedId = undefined;
        monthSel = undefined;
        resetSetup();
        tab = 'setup';
        saveData(data);
        render();
        toast('Tudo apagado. Vamos configurar a casa do zero (ou importe um backup em Configurações).', 'info');
      }
      break;
    case 'vault-lock':
      await vaultLock();
      break;
    case 'vault-enable':
    case 'vault-change':
    case 'vault-disable': {
      const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? '';
      try {
        if (action !== 'vault-disable' && val('v-new') !== val('v-new2')) throw new Error('As senhas não são iguais.');
        if (action === 'vault-enable') {
          await vaultEnable(val('v-new'), JSON.stringify(data));
          toast('Pronto: os dados agora são salvos criptografados.');
        } else if (action === 'vault-change') {
          await vaultChange(val('v-cur'), val('v-new'), JSON.stringify(data));
          toast('Senha trocada.');
        } else {
          if (!confirm('Remover a senha? Os dados voltam a ser salvos sem criptografia.')) break;
          await vaultDisable(val('v-cur'));
          saveData(data);
          toast('Senha removida.', 'info');
        }
        render();
      } catch (err) {
        toast(err instanceof WrongPassword ? 'Senha atual incorreta.' : (err as Error).message, 'error');
      }
      break;
    }
    case 'backup-import':
      pickFiles('.json,application/json', false, async ([f]) => {
        if (!f) return;
        try {
          let parsed = JSON.parse(await f.text());
          if (isEnvelope(parsed)) {
            const pass = prompt('Este backup é criptografado. Digite a senha dele:');
            if (!pass) return;
            parsed = JSON.parse(await openBackup(parsed, pass));
          }
          const incoming = sanitize(parsed);
          if (!incoming.statements.length && !Object.keys(incoming.overrides).length && !parsed.rulesText) throw new Error('arquivo sem dados do Raio-X');
          data = incoming;
          selectedId = undefined;
          render();
          persist();
          toast(`Backup importado: ${plural(data.statements.length, 'documento')}.`);
        } catch (err) {
          toast(`Backup inválido: ${(err as Error).message}`, 'error');
        }
      });
      break;
    case 'wipe':
      if (confirm('Apagar TUDO deste computador: faturas e extratos, renda, contas, áreas e metas, carro, família, gastos anotados, objetivos, regras e a senha? Isso não pode ser desfeito. Se quiser guardar, baixe um backup antes.')) {
        vaultForget();
        connectorWipe();
        void fileForget();
        data = emptyData();
        selectedId = undefined;
        monthSel = undefined;
        resetSetup();
        tab = 'setup';
        saveData(data);
        render();
        toast('Tudo apagado. Vamos configurar a casa do zero.', 'info');
      }
      break;
  }
});

app.addEventListener('keydown', (e) => {
  const el = e.target as HTMLElement;
  if (e.key === 'Enter' && el.id === 'exp-save-name') {
    e.preventDefault();
    document.querySelector<HTMLButtonElement>('[data-action="exp-save"]')?.click();
    return;
  }
  if (e.key === 'Enter' && el.id === 'vault-pass') {
    e.preventDefault();
    void unlockNow();
    return;
  }
  if (assistantKeydown(e, host)) return;
  if (planKeydown(e, host)) return;
  if ((e.key === 'Enter' || e.key === ' ') && el.classList.contains('dropzone')) {
    e.preventDefault();
    el.click();
  }
});

// blocos recolhidos do Hoje: lembra quais a pessoa deixou abertos
app.addEventListener(
  'toggle',
  (e) => {
    const d = e.target as HTMLDetailsElement;
    if (d instanceof HTMLDetailsElement && d.dataset.fold) rememberFold(d.dataset.fold, d.open);
  },
  true,
);

app.addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement | HTMLSelectElement;
  const action = el.dataset?.action;
  if (!action) return;
  if (setupChange(action, el, host)) return;
  if (assistantChange(action, el, host)) return;
  if (planChange(action, el, host)) return;
  if (familyChange(action, el, host)) return;
  if (houseChange(action, el, host)) return;
  if (yearChange(action, el, host)) return;
  if (exploreChange(action, el, host)) return;
  if (carChange(action, el, host)) return;
  if (updaterChange(action, el as HTMLInputElement)) return;
  if (connectorChange(action, el as HTMLInputElement, host)) return;
  switch (action) {
    case 'vault-autolock':
      setAutoLock(Number(el.value));
      toast(Number(el.value) ? `Bloqueia depois de ${(el as HTMLSelectElement).selectedOptions[0].text} sem uso.` : 'Bloqueio automático desligado.');
      break;
    case 'select-doc':
      selectedId = el.value;
      resetFilters();
      if (!DOC_TABS.includes(tab)) tab = 'resumo';
      render();
      break;
    case 'month-select':
      monthSel = el.value;
      render();
      break;
    case 'budget-set': {
      const cat = el.dataset.key!;
      const raw = el.value.trim();
      const budgets = (data.budgets ??= {});
      if (!raw) delete budgets[cat];
      else {
        const v = parseMoney(/,/.test(raw) || !/\./.test(raw) ? raw : raw.replace(/\./g, ''));
        if (v === null || v < 0) {
          toast(`Valor inválido para ${cat}: “${raw}”.`, 'error');
          el.value = moneyInput(budgets[cat]);
          return;
        }
        if (v === 0) delete budgets[cat];
        else budgets[cat] = v;
      }
      // re-renderiza depois que o foco for para o próximo campo, e devolve o foco a ele
      setTimeout(() => {
        const next = document.activeElement as HTMLInputElement | null;
        const nextKey = next?.dataset?.action === 'budget-set' ? next.dataset.key : undefined;
        const y = window.scrollY;
        render();
        window.scrollTo(0, y);
        if (nextKey) {
          const again = [...document.querySelectorAll<HTMLInputElement>('input[data-action="budget-set"]')].find((i) => i.dataset.key === nextKey);
          again?.focus();
          again?.select();
        }
      }, 0);
      break;
    }
    case 'set-cat': {
      let cat = el.value;
      const key = el.dataset.key!;
      if (cat === '__new__') {
        const name = prompt('Nome da nova categoria:')?.trim();
        if (!name) {
          refreshTable();
          return;
        }
        cat = name;
      }
      const txId = el.dataset.id;
      if (txId) {
        // este lançamento tem categoria própria: troca só ela
        (data.notes ??= {})[txId] = { ...data.notes[txId], category: cat };
        persist();
        current = current ? analyze(current.st, { data }) : null;
        refreshTable();
        toast(`“${cat}” salvo só para este lançamento.`);
        break;
      }
      data.overrides[key] = cat;
      persist();
      current = current ? analyze(current.st, { data }) : null;
      refreshTable();
      const stillSub = current?.txs.some((t) => t.key === key && t.sub);
      toast(`“${cat}” salvo para todas as compras de “${el.dataset.name || key}”, em todos os meses. Para desfazer: Configurações → Categorias que você escolheu.${stillSub ? ' Ela continua marcada como assinatura; se não for, desmarque na coluna Assinatura.' : ''}`);
      break;
    }
    case 'toggle-sub': {
      const key = el.dataset.key!;
      data.subs[key] = (el as HTMLInputElement).checked;
      persist();
      current = current ? analyze(current.st, { data }) : null;
      refreshTable();
      toast((el as HTMLInputElement).checked ? 'Marcado como assinatura.' : 'Marcado como “não é assinatura”.');
      break;
    }
    case 'f-cat':
      filters.cat = el.value;
      render();
      break;
    case 'f-holder':
      filters.holder = el.value;
      render();
      break;
    case 'f-person':
      filters.person = el.value;
      render();
      break;
    case 'f-scope':
      filters.scope = el.value;
      render();
      break;
    case 'f-tag':
      filters.tag = el.value;
      render();
      break;
    case 'f-type':
      filters.type = el.value;
      render();
      break;
    case 'f-inst':
    case 'menu-toggle': {
      const t = (el as HTMLInputElement).dataset.value!;
      const h = new Set(data.hiddenTabs ?? []);
      if ((el as HTMLInputElement).checked) h.delete(t);
      else h.add(t);
      if (h.size) data.hiddenTabs = [...h];
      else delete data.hiddenTabs;
      persist();
      render();
      break;
    }
    case 'f-sub':
    case 'f-unc':
      filters[action.slice(2) as 'inst' | 'sub' | 'unc'] = (el as HTMLInputElement).checked;
      render();
      break;
  }
});

app.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement;
  assistantInput(el);
  planInput(el, host);
  setupInput(el, data);
  houseInput(el);
  if (el.dataset?.action === 'search') {
    filters.q = el.value;
    refreshTable();
  }
});

// Arrastar e soltar em qualquer lugar da janela
let dragDepth = 0;
const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  document.getElementById('drop')?.classList.add('show');
});
window.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) document.getElementById('drop')?.classList.remove('show');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.getElementById('drop')?.classList.remove('show');
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length) void importFiles(files);
});

// Atalho N: anotar um gasto de qualquer tela
window.addEventListener('keydown', (e) => {
  if (!quickShortcut(e) || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  if (!document.getElementById('q-text')) {
    tab = 'hoje';
    render();
    window.scrollTo(0, 0);
  }
  focusQuick();
});

async function unlockNow(): Promise<void> {
  const input = document.getElementById('vault-pass') as HTMLInputElement | null;
  const pass = input?.value ?? '';
  if (!pass) return;
  setBusy(true);
  setLockError('');
  render();
  try {
    data = sanitize(JSON.parse(await vaultUnlock(pass)));
    primeLocal(JSON.stringify(data));
    setTimeout(() => {
      void startDataFile(host);
      void pullInbox(host);
      scheduleSync(host, 300);
    }, 0);
  } catch (err) {
    setLockError(err instanceof WrongPassword ? 'Senha incorreta.' : `Não consegui abrir: ${(err as Error).message}`);
  }
  setBusy(false);
  render();
}

installAutoLock(() => {
  // bloqueado: tira os dados da memória
  data = emptyData();
  current = null;
  resetAssistant();
  document.querySelector('dialog[open]')?.remove();
  render();
});

installTooltip();
render();
startConnector(host);
void startDataFile(host);
startUpdater(host);

// Exposto para testes manuais no console do navegador
(window as unknown as { raioX: unknown }).raioX = { get data() { return data; } };
