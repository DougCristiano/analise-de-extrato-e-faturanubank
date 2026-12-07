// Atualização automática (só no app instalado). Ao abrir, procura uma versão nova na última
// release do GitHub (o arquivo latest.json, assinado); se houver, mostra um aviso com
// "Atualizar e reiniciar". Nenhum dado seu é enviado: é só o download desse arquivo.
import { esc, toast } from './dom.ts';
import { isTauri } from './save.ts';

const PREFS = 'raiox:update:v1';

interface UpdatePrefs {
  auto: boolean;
  /** versão que a pessoa mandou "lembrar depois" (não insiste no aviso até a próxima) */
  skipped?: string;
}

interface UpdateLike {
  version: string;
  currentVersion: string;
  body?: string;
  date?: string;
  downloadAndInstall(cb?: (e: { event: string; data?: { contentLength?: number; chunkLength?: number } }) => void): Promise<void>;
}

export interface UpdaterHost {
  rerender(): void;
}

const st = {
  prefs: load(),
  current: '',
  checking: false,
  lastCheck: '',
  error: '',
  update: null as UpdateLike | null,
  progress: -1,
};

function load(): UpdatePrefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? '{}');
    return { auto: p.auto !== false, skipped: typeof p.skipped === 'string' ? p.skipped : undefined };
  } catch {
    return { auto: true };
  }
}

function save(): void {
  try {
    localStorage.setItem(PREFS, JSON.stringify(st.prefs));
  } catch {
    /* ignora */
  }
}

async function currentVersion(): Promise<string> {
  if (st.current) return st.current;
  try {
    const { getVersion } = await import('@tauri-apps/api/app');
    st.current = await getVersion();
  } catch {
    st.current = '';
  }
  return st.current;
}

/** Procura atualização. `manual` = clicou no botão (mostra "já está atualizado"). */
export async function checkForUpdate(host: UpdaterHost, manual = false): Promise<void> {
  if (!isTauri() || st.checking) return;
  st.checking = true;
  st.error = '';
  host.rerender();
  try {
    await currentVersion();
    const { check } = await import('@tauri-apps/plugin-updater');
    const u = (await check({ timeout: 20000 })) as UpdateLike | null;
    st.update = u;
    st.lastCheck = new Date().toLocaleString('pt-BR');
    if (u) {
      if (manual || st.prefs.skipped !== u.version) showBar(host);
    } else if (manual) toast(`Você já está na versão mais nova (${st.current}).`, 'info');
  } catch (e) {
    st.error = String((e as Error)?.message ?? e);
    if (manual) toast(`Não consegui procurar atualização: ${st.error}`, 'error');
  } finally {
    st.checking = false;
    host.rerender();
  }
}

async function install(host: UpdaterHost): Promise<void> {
  const u = st.update;
  if (!u || st.progress >= 0) return;
  let total = 0;
  let got = 0;
  st.progress = 0;
  updateBar(host);
  try {
    await u.downloadAndInstall((e) => {
      if (e.event === 'Started') total = e.data?.contentLength ?? 0;
      else if (e.event === 'Progress') {
        got += e.data?.chunkLength ?? 0;
        st.progress = total ? Math.min(99, Math.round((got / total) * 100)) : 0;
        updateBar(host);
      } else if (e.event === 'Finished') {
        st.progress = 100;
        updateBar(host);
      }
    });
    const { relaunch } = await import('@tauri-apps/plugin-process');
    await relaunch();
  } catch (e) {
    st.progress = -1;
    st.error = String((e as Error)?.message ?? e);
    toast(`A atualização falhou: ${st.error}. Você pode baixar o instalador na página de releases.`, 'error', 9000);
    updateBar(host);
    host.rerender();
  }
}

// --- aviso flutuante (fica fora do #app, então não some quando a tela é redesenhada) ---

let bar: HTMLDivElement | null = null;

function showBar(host: UpdaterHost): void {
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'update-bar';
    bar.setAttribute('role', 'status');
    bar.addEventListener('click', (ev) => {
      const a = (ev.target as HTMLElement).closest<HTMLElement>('[data-up]')?.dataset.up;
      if (a === 'install') void install(host);
      if (a === 'later') {
        if (st.update) st.prefs.skipped = st.update.version;
        save();
        hideBar();
      }
    });
    document.body.appendChild(bar);
  }
  updateBar(host);
}

function hideBar(): void {
  bar?.remove();
  bar = null;
}

function updateBar(host: UpdaterHost): void {
  void host;
  if (!bar || !st.update) return;
  const u = st.update;
  const busy = st.progress >= 0;
  bar.innerHTML = `<div><b>Versão ${esc(u.version)} disponível</b> <span class="muted">(você tem a ${esc(u.currentVersion)})</span></div>
    ${busy ? `<div class="update-progress"><span style="width:${Math.max(3, st.progress)}%"></span></div><div class="muted">${st.progress >= 100 ? 'Instalando… o app vai reiniciar.' : `Baixando… ${st.progress}%`}</div>` : `<div class="update-actions"><button class="btn primary small" data-up="install">Atualizar e reiniciar</button><button class="btn small" data-up="later">Depois</button></div>`}`;
}

// --- cartão na página Regras ---

export function updaterCard(host: UpdaterHost): string {
  if (!isTauri()) return '';
  if (!st.current) void currentVersion().then(() => host.rerender());
  const u = st.update;
  const status = st.checking
    ? '<span class="badge muted">procurando…</span>'
    : u
      ? `<span class="badge info">versão ${esc(u.version)} disponível</span>`
      : st.lastCheck
        ? '<span class="badge good">atualizado</span>'
        : '';
  return `<section class="card"><header><h2>Atualizações</h2>${status}</header>
    <p class="note" style="margin-top:0">Versão instalada: <b>${esc(st.current || '…')}</b>. Ao abrir, o app confere se há versão nova no GitHub (só baixa o arquivo de versões, assinado; nenhum dado seu é enviado) e avisa antes de instalar.</p>
    <label class="check"><input type="checkbox" data-action="update-auto"${st.prefs.auto ? ' checked' : ''}> Procurar atualização ao abrir o app</label>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
      <button class="btn" data-action="update-check"${st.checking ? ' disabled' : ''}>Procurar agora</button>
      ${u ? `<button class="btn primary" data-action="update-install">Atualizar para ${esc(u.version)} e reiniciar</button>` : ''}
    </div>
    ${st.lastCheck ? `<p class="note">Última verificação: ${esc(st.lastCheck)}.</p>` : ''}
    ${st.error ? `<div class="callout bad" style="margin-top:8px"><span class="ico">✗</span><span>${esc(st.error)}</span></div>` : ''}
    <p class="note">No Linux, a atualização automática funciona no AppImage; quem instalou o .deb atualiza baixando o novo .deb.</p>
  </section>`;
}

export function updaterAction(action: string, host: UpdaterHost): boolean {
  if (action === 'update-check') {
    void checkForUpdate(host, true);
    return true;
  }
  if (action === 'update-install') {
    showBar(host);
    void install(host);
    return true;
  }
  return false;
}

export function updaterChange(action: string, el: HTMLInputElement): boolean {
  if (action !== 'update-auto') return false;
  st.prefs.auto = el.checked;
  save();
  return true;
}

/** Ao abrir o app: procura atualização em segundo plano (se a pessoa não desligou). */
export function startUpdater(host: UpdaterHost): void {
  if (!isTauri() || !st.prefs.auto) return;
  setTimeout(() => void checkForUpdate(host), 4000);
}
