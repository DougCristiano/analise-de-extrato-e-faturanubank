// Arquivo de dados: o app lê e salva sozinho um .json escolhido pelo usuário (ex.: numa pasta do Google Drive/OneDrive),
// e lembra de fazer backup quando não há arquivo ligado. Só no navegador (Chrome/Edge); no app instalado, depois.
import type { AppData } from '../core/types.ts';
import { isEnvelope, type Envelope } from '../core/crypto.ts';
import { plural } from '../core/format.ts';
import { esc, toast } from './dom.ts';
import { isTauri } from './save.ts';
import { backupJson, sanitize } from './storage.ts';
import { openBackup, vaultEnabled, vaultLocked, vaultOpen, vaultSeal } from './vault.ts';

export interface FileHost {
  data(): AppData;
  /** troca os dados do app pelos do arquivo (e salva neste computador) */
  replaceData(d: AppData): void;
  rerender(): void;
}

// ----- tipos mínimos da File System Access API (não estão no lib.dom do TypeScript) -----
interface Writable {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}
interface FileHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<Writable>;
  queryPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
}
type PickerOpts = { suggestedName?: string; types?: { description: string; accept: Record<string, string[]> }[]; multiple?: boolean };
type Picker = {
  showSaveFilePicker?(o: PickerOpts): Promise<FileHandle>;
  showOpenFilePicker?(o: PickerOpts): Promise<FileHandle[]>;
};
const win = (typeof window !== 'undefined' ? window : {}) as unknown as Picker;
const TYPES = [{ description: 'Dados do Raio-X (JSON)', accept: { 'application/json': ['.json'] } }];

// ----- chaves locais -----
const K_SAVED = 'raiox:savedAt'; // quando os dados deste computador mudaram por último
const K_SYNCED = 'raiox:file:synced'; // savedAt da última versão lida/gravada no arquivo
const K_PREV = 'raiox:data:anterior'; // cópia dos dados antes de trocar pelos do arquivo
const K_BK_LAST = 'raiox:backup:last';
const K_BK_FIRST = 'raiox:backup:first';
const K_BK_SNOOZE = 'raiox:backup:snooze';

const get = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const set = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* sem armazenamento */
  }
};

// ----- IndexedDB: guarda o "atalho" do arquivo (não dá para guardar em localStorage) -----
function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open('raiox-arquivo', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('h');
      open.onerror = () => resolve(undefined);
      open.onsuccess = () => {
        try {
          const tx = open.result.transaction('h', mode);
          const req = fn(tx.objectStore('h'));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(undefined);
          tx.oncomplete = () => open.result.close();
        } catch {
          resolve(undefined);
        }
      };
    } catch {
      resolve(undefined);
    }
  });
}
const loadHandle = () => idb<FileHandle>('readonly', (s) => s.get('data') as IDBRequest<FileHandle>);
const storeHandle = (h: FileHandle | null) => idb<unknown>('readwrite', (s) => (h ? s.put(h, 'data') : s.delete('data')) as IDBRequest<unknown>);

// ----- estado -----
type Status = 'off' | 'ok' | 'perm' | 'error';
const st = {
  handle: null as FileHandle | null,
  status: 'off' as Status,
  error: '',
  lastWrite: '',
  lastJson: '',
  timer: 0 as ReturnType<typeof setTimeout> | 0,
  queue: Promise.resolve() as Promise<void>,
  busy: false,
};

export function fileSupported(): boolean {
  return !isTauri() && typeof win.showSaveFilePicker === 'function' && typeof win.showOpenFilePicker === 'function' && typeof indexedDB !== 'undefined';
}

export function fileConnected(): boolean {
  return st.status === 'ok';
}

/** Chamado a cada gravação local: marca quando os dados mudaram de verdade e agenda a cópia no arquivo. */
export function noteLocalSave(json: string, host: FileHost): void {
  if (json === st.lastJson) return;
  const first = !st.lastJson;
  st.lastJson = json;
  if (first) return; // primeira gravação depois de abrir: são os mesmos dados que já estavam salvos
  set(K_SAVED, new Date().toISOString());
  if (!get(K_BK_FIRST) && host.data().statements.length) set(K_BK_FIRST, new Date().toISOString());
  if (st.status === 'ok') {
    clearTimeout(st.timer);
    st.timer = setTimeout(() => void writeFile(host), 800);
  }
}

async function serialize(data: AppData, savedAt: string): Promise<string> {
  const json = JSON.stringify(data);
  if (vaultEnabled()) {
    const env = await vaultSeal(json);
    if (!env) throw new Error('dados bloqueados');
    return JSON.stringify({ ...env, app: 'raio-x-da-fatura', savedAt });
  }
  return JSON.stringify({ ...JSON.parse(backupJson(data)), savedAt });
}

function writeFile(host: FileHost): Promise<void> {
  st.queue = st.queue.then(async () => {
    const h = st.handle;
    if (!h || st.status !== 'ok' || vaultLocked()) return;
    const savedAt = get(K_SAVED) ?? new Date().toISOString();
    try {
      const text = await serialize(host.data(), savedAt);
      const w = await h.createWritable();
      await w.write(text);
      await w.close();
      set(K_SYNCED, savedAt);
      st.lastWrite = new Date().toISOString();
    } catch (e) {
      fail(host, `não consegui gravar no arquivo: ${(e as Error).message}`);
    }
  });
  return st.queue;
}

function fail(host: FileHost, msg: string): void {
  st.status = 'error';
  st.error = msg;
  toast(`Arquivo de dados: ${msg}`, 'error');
  host.rerender();
}

interface FileContent {
  savedAt: string;
  data?: AppData;
  env?: Envelope;
  empty: boolean;
}

async function readFile(h: FileHandle): Promise<FileContent> {
  const text = (await (await h.getFile()).text()).trim();
  if (!text) return { savedAt: '', empty: true };
  const raw = JSON.parse(text) as Record<string, unknown>;
  const savedAt = typeof raw.savedAt === 'string' ? raw.savedAt : typeof raw.exportedAt === 'string' ? raw.exportedAt : '';
  if (isEnvelope(raw)) return { savedAt, env: raw, empty: false };
  if (raw.app !== 'raio-x-da-fatura' && !Array.isArray(raw.statements)) throw new Error('este arquivo não é do Raio-X');
  return { savedAt, data: sanitize(raw), empty: false };
}

async function decode(c: FileContent): Promise<AppData | null> {
  if (c.data) return c.data;
  if (!c.env) return null;
  try {
    return sanitize(JSON.parse(await vaultOpen(c.env)));
  } catch {
    const pass = prompt('O arquivo de dados está protegido por outra senha. Digite a senha dele:');
    if (!pass) return null;
    return sanitize(JSON.parse(await openBackup(c.env, pass)));
  }
}

const isEmpty = (d: AppData) => !d.statements.length && !Object.keys(d.overrides).length && !(d.manual ?? []).length && !d.house;
const when = (iso: string) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'data desconhecida');

async function useFile(host: FileHost, c: FileContent, why: string): Promise<boolean> {
  const d = await decode(c);
  if (!d) return false;
  const cur = host.data();
  if (!isEmpty(cur) && !vaultEnabled()) set(K_PREV, JSON.stringify(cur));
  const savedAt = c.savedAt || new Date().toISOString();
  st.lastJson = JSON.stringify(d);
  set(K_SAVED, savedAt);
  set(K_SYNCED, savedAt);
  host.replaceData(d);
  toast(`${why} ${plural(d.statements.length, 'documento')}, salvo em ${when(c.savedAt)}.`, 'info');
  return true;
}

/**
 * Compara o arquivo com este computador e acerta os dois.
 * ask = pergunta quando os dois têm dados e não há como saber qual vale (ex.: ao escolher um arquivo existente).
 */
async function reconcile(host: FileHost, ask = false): Promise<void> {
  const h = st.handle;
  if (!h || vaultLocked() || st.busy) return;
  st.busy = true;
  try {
    const c = await readFile(h);
    const local = get(K_SAVED) ?? '';
    const synced = get(K_SYNCED) ?? '';
    const cur = host.data();
    st.status = 'ok';
    st.error = '';
    if (c.empty) {
      await writeFile(host);
    } else if (isEmpty(cur)) {
      await useFile(host, c, 'Dados carregados do arquivo:');
    } else if (!synced || ask) {
      // primeira vez com este arquivo e os dois lados têm dados
      const d = await decode(c);
      if (!d) throw new Error('não consegui abrir o arquivo');
      const useIt = confirm(
        `O arquivo “${h.name}” já tem dados (${plural(d.statements.length, 'documento')}, salvo em ${when(c.savedAt)}).\n` +
          `Este computador tem ${plural(cur.statements.length, 'documento')}${local ? `, alterado em ${when(local)}` : ''}.\n\n` +
          'OK = usar os dados do arquivo (os deste computador ficam guardados para desfazer).\nCancelar = gravar os dados deste computador no arquivo.',
      );
      if (useIt) await useFile(host, { ...c, data: d, env: undefined }, 'Dados carregados do arquivo:');
      else await writeFile(host);
    } else {
      const fileNew = !!c.savedAt && c.savedAt > synced;
      const localNew = !!local && local > synced;
      if (fileNew && localNew) {
        const useIt = confirm(
          `Os dados mudaram nos dois lugares desde a última vez:\n• no arquivo, em ${when(c.savedAt)} (outro computador?)\n• neste computador, em ${when(local)}\n\n` +
            'OK = usar o arquivo (os deste computador ficam guardados para desfazer).\nCancelar = manter os deste computador e gravar no arquivo.',
        );
        if (useIt) await useFile(host, c, 'Dados carregados do arquivo:');
        else await writeFile(host);
      } else if (fileNew) await useFile(host, c, 'Dados atualizados a partir do arquivo:');
      else if (localNew) await writeFile(host);
    }
  } catch (e) {
    fail(host, (e as Error).message);
  } finally {
    st.busy = false;
  }
  host.rerender();
}

/** Na abertura (e depois de desbloquear a senha): reconecta o arquivo escolhido antes. */
export async function startDataFile(host: FileHost): Promise<void> {
  if (!fileSupported() || vaultLocked()) return;
  const h = st.handle ?? (await loadHandle());
  if (!h) return;
  st.handle = h;
  watch(host);
  const perm = (await h.queryPermission?.({ mode: 'readwrite' })) ?? 'granted';
  if (perm === 'granted') await reconcile(host);
  else {
    st.status = 'perm';
    host.rerender();
  }
}

let watching = false;
function watch(host: FileHost): void {
  if (watching) return;
  watching = true;
  // voltou para a janela: confere se o arquivo mudou (ex.: editado em outro computador e sincronizado pelo Drive)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && st.status === 'ok') void reconcile(host);
  });
}

/** Esquece o arquivo (ele continua onde está). */
export async function fileForget(): Promise<void> {
  clearTimeout(st.timer);
  st.handle = null;
  st.status = 'off';
  st.error = '';
  set(K_SYNCED, null);
  await storeHandle(null);
}

// ---------------------------------------------------------------------------
// Lembrete de backup
// ---------------------------------------------------------------------------

const DAY = 86400000;

function markBackup(): void {
  set(K_BK_LAST, new Date().toISOString());
  set(K_BK_SNOOZE, null);
}

/** Dias desde o último backup (ou desde o primeiro documento, se nunca houve backup). */
export function backupDue(data: AppData, now = Date.now()): { days: number; never: boolean } | null {
  if (st.status === 'ok' || !data.statements.length) return null;
  const snooze = get(K_BK_SNOOZE);
  if (snooze && now < Date.parse(snooze)) return null;
  const last = get(K_BK_LAST);
  const first = get(K_BK_FIRST);
  if (!first && !last) {
    set(K_BK_FIRST, new Date(now).toISOString());
    return null;
  }
  const since = Date.parse(last ?? first!);
  const days = Math.floor((now - since) / DAY);
  return days >= (last ? 14 : 7) ? { days, never: !last } : null;
}

/** Aviso no topo da tela (arquivo esperando permissão ou com erro; backup atrasado no painel). */
export function storageBanner(data: AppData, showBackup: boolean): string {
  if (st.status === 'perm')
    return `<div class="banner no-print"><span>Os dados são salvos no arquivo <b>${esc(st.handle?.name ?? '')}</b>. O navegador pede para liberar de novo a cada vez que abre o app.</span><button class="btn small primary" data-action="file-reconnect">Liberar e sincronizar</button></div>`;
  if (st.status === 'error')
    return `<div class="banner warn no-print"><span>Arquivo de dados: ${esc(st.error)}. As mudanças continuam salvas neste computador.</span><button class="btn small" data-action="file-reconnect">Tentar de novo</button></div>`;
  const due = showBackup ? backupDue(data) : null;
  if (!due) return '';
  return `<div class="banner no-print"><span>${due.never ? 'Você ainda não fez backup' : `Último backup há ${plural(due.days, 'dia')}`}. Os dados ficam só neste navegador: se ele for limpo, só o backup recupera.</span>
    <span class="row-actions"><button class="btn small primary" data-action="backup-export">Baixar backup</button>${fileSupported() ? '<button class="btn small" data-action="file-new">Salvar automático num arquivo</button>' : ''}<button class="btn small" data-action="backup-snooze">Lembrar em 7 dias</button></span></div>`;
}

/** Cartão em Regras → junto do Backup. */
export function dataFileCard(): string {
  const prev = !!get(K_PREV);
  const undo = prev ? '<button class="btn small" data-action="file-undo">Voltar aos dados de antes do arquivo</button>' : '';
  if (!fileSupported())
    return `<section class="card"><header><h2>Arquivo de dados</h2></header>
      <p>${isTauri() ? 'No app instalado, salvar num arquivo escolhido por você chega numa próxima versão.' : 'Para salvar automaticamente num arquivo (por exemplo numa pasta do Google Drive ou OneDrive), abra o app no Chrome ou no Edge de computador.'} Enquanto isso, use o backup abaixo.</p>${undo}</section>`;
  const last = get(K_BK_LAST);
  const info =
    st.status === 'ok'
      ? `<p>Ligado: tudo o que muda é gravado em <b>${esc(st.handle?.name ?? '')}</b>${st.lastWrite ? ` (última gravação ${when(st.lastWrite)})` : ''}. Ao abrir o app, ou voltar para ele, os dados do arquivo são conferidos; se foram alterados em outro computador, são carregados.</p>`
      : st.status === 'perm'
        ? `<p>Arquivo <b>${esc(st.handle?.name ?? '')}</b> escolhido, esperando você liberar o acesso.</p>`
        : st.status === 'error'
          ? `<p class="lvl-text lvl-over">Arquivo <b>${esc(st.handle?.name ?? '')}</b>: ${esc(st.error)}.</p>`
          : `<p>Escolha um arquivo, de preferência dentro de uma pasta sincronizada (Google Drive, OneDrive, Dropbox), e o app passa a salvar tudo nele sozinho. Em outro computador, é só escolher o mesmo arquivo em “Usar um arquivo existente”.${vaultEnabled() ? ' Como os dados têm senha, o arquivo também fica criptografado.' : ' Dica: ligue a senha do app para o arquivo ficar criptografado.'}</p>`;
  const buttons =
    st.status === 'off'
      ? '<button class="btn primary" data-action="file-new">Criar arquivo de dados</button><button class="btn" data-action="file-open">Usar um arquivo existente</button>'
      : `${st.status !== 'ok' ? '<button class="btn primary" data-action="file-reconnect">Liberar e sincronizar</button>' : '<button class="btn" data-action="file-reconnect">Sincronizar agora</button>'}<button class="btn" data-action="file-off">Parar de usar o arquivo</button>`;
  return `<section class="card"><header><h2>Arquivo de dados</h2></header>${info}
    <div class="row-actions">${buttons}${undo}</div>
    ${st.status === 'ok' ? '' : `<p class="note">${last ? `Último backup baixado em ${when(last)}.` : 'Nenhum backup baixado ainda.'}</p>`}</section>`;
}

/** Cliques. Devolve true se tratou. */
export async function fileAction(action: string, host: FileHost): Promise<boolean> {
  switch (action) {
    case 'backup-exported':
      markBackup();
      host.rerender();
      return true;
    case 'backup-snooze':
      set(K_BK_SNOOZE, new Date(Date.now() + 7 * DAY).toISOString());
      host.rerender();
      return true;
    case 'file-new':
    case 'file-open': {
      if (!fileSupported()) return true;
      let h: FileHandle;
      try {
        h = action === 'file-new' ? await win.showSaveFilePicker!({ suggestedName: 'raio-x-dados.json', types: TYPES }) : (await win.showOpenFilePicker!({ types: TYPES, multiple: false }))[0];
      } catch {
        return true; // cancelou
      }
      if (action === 'file-open' && (await h.requestPermission?.({ mode: 'readwrite' })) === 'denied') {
        toast('Sem permissão para gravar nesse arquivo.', 'error');
        return true;
      }
      st.handle = h;
      st.status = 'ok';
      set(K_SYNCED, null);
      await storeHandle(h);
      watch(host);
      if (action === 'file-new') {
        // arquivo novo (ou substituído): começa com os dados deste computador
        set(K_SAVED, get(K_SAVED) ?? new Date().toISOString());
        await writeFile(host);
        if (st.status === 'ok') {
          markBackup();
          toast(`Pronto: os dados agora são salvos também em “${h.name}”.`);
        }
        host.rerender();
      } else await reconcile(host, true);
      return true;
    }
    case 'file-reconnect': {
      const h = st.handle;
      if (!h) return true;
      const perm = (await h.requestPermission?.({ mode: 'readwrite' })) ?? 'granted';
      if (perm !== 'granted') {
        st.status = 'perm';
        toast('O navegador não liberou o arquivo.', 'error');
        host.rerender();
        return true;
      }
      watch(host);
      st.status = 'ok';
      await reconcile(host);
      return true;
    }
    case 'file-off':
      if (!confirm('Parar de salvar no arquivo de dados? O arquivo continua onde está, e os dados continuam neste computador.')) return true;
      await fileForget();
      host.rerender();
      return true;
    case 'file-undo': {
      const prev = get(K_PREV);
      if (!prev || !confirm('Voltar aos dados que este computador tinha antes de carregar o arquivo? Os dados atuais serão trocados.')) return true;
      set(K_PREV, null);
      host.replaceData(sanitize(JSON.parse(prev)));
      toast('Dados anteriores restaurados.');
      return true;
    }
  }
  return false;
}

/** Ao abrir o app com dados já salvos: a primeira gravação não conta como mudança. */
export function primeLocal(json: string): void {
  st.lastJson = json;
}
