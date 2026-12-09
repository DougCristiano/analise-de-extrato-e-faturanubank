// Senha do app: dados salvos criptografados, tela de bloqueio e bloqueio automático.
import { deriveKey, isEnvelope, ITERATIONS, MIN_PASSWORD, newSalt, seal, unseal, WrongPassword, type Envelope } from '../core/crypto.ts';
import { esc } from './dom.ts';

const DATA_KEY = 'raiox:data:v1';
const LOCK_KEY = 'raiox:autolock';

const st = {
  key: null as CryptoKey | null,
  salt: '',
  iter: ITERATIONS,
  /** envelope salvo (quando bloqueado) */
  stored: null as Envelope | null,
  queue: Promise.resolve() as Promise<void>,
  timer: 0 as ReturnType<typeof setTimeout> | 0,
  onLock: null as (() => void) | null,
  error: '',
  busy: false,
};

function readStored(): Envelope | null {
  try {
    const raw = localStorage.getItem(DATA_KEY);
    if (!raw || !raw.startsWith('{"vault"')) return null;
    const env = JSON.parse(raw);
    return isEnvelope(env) ? env : null;
  } catch {
    return null;
  }
}

/** Chamado na abertura: há dados protegidos por senha? */
export function vaultDetect(): boolean {
  st.stored = readStored();
  return !!st.stored;
}

/** Protegido por senha (aberto ou bloqueado). */
export function vaultEnabled(): boolean {
  return !!st.key || !!st.stored;
}

export function vaultLocked(): boolean {
  return !st.key && !!st.stored;
}

/** Abre os dados. Devolve o JSON em texto. */
export async function vaultUnlock(password: string): Promise<string> {
  const env = st.stored ?? readStored();
  if (!env) throw new Error('Não há dados protegidos.');
  const key = await deriveKey(password, env.salt, env.iter);
  const json = await unseal(key, env);
  st.key = key;
  st.salt = env.salt;
  st.iter = env.iter;
  st.stored = null;
  st.error = '';
  arm();
  return json;
}

/** Grava (em fila, para não inverter a ordem de gravações seguidas). */
export function vaultSave(json: string): Promise<void> {
  const key = st.key;
  if (!key) return Promise.resolve();
  const { salt, iter } = st;
  st.queue = st.queue.then(async () => {
    const env = await seal(key, salt, iter, json);
    localStorage.setItem(DATA_KEY, JSON.stringify(env));
  });
  return st.queue;
}

/** Liga a senha: a partir daqui tudo é salvo criptografado. */
export async function vaultEnable(password: string, json: string): Promise<void> {
  checkPassword(password);
  st.salt = newSalt();
  st.iter = ITERATIONS;
  st.key = await deriveKey(password, st.salt, st.iter);
  await vaultSave(json);
  arm();
}

/** Troca a senha (pede a atual). */
export async function vaultChange(current: string, next: string, json: string): Promise<void> {
  await verify(current);
  checkPassword(next);
  st.salt = newSalt();
  st.key = await deriveKey(next, st.salt, st.iter);
  await vaultSave(json);
}

/** Tira a senha: volta a salvar os dados abertos. Devolve depois de confirmar a senha atual. */
export async function vaultDisable(current: string): Promise<void> {
  await verify(current);
  await st.queue;
  st.key = null;
  st.stored = null;
  disarm();
}

/** Apagar tudo esquece a senha também. */
export function vaultForget(): void {
  st.key = null;
  st.stored = null;
  disarm();
}

async function verify(password: string): Promise<void> {
  const k = await deriveKey(password, st.salt, st.iter);
  // confere abrindo um envelope feito com a chave atual
  const probe = await seal(st.key!, st.salt, st.iter, 'ok');
  await unseal(k, probe);
}

function checkPassword(p: string): void {
  if (p.length < MIN_PASSWORD) throw new Error(`A senha precisa de pelo menos ${MIN_PASSWORD} caracteres.`);
}

/** Bloqueia: esquece a chave e os dados da memória (quem chamou limpa o estado do app). */
export async function vaultLock(): Promise<void> {
  if (!st.key) return;
  await st.queue;
  st.stored = readStored();
  st.key = null;
  disarm();
  st.onLock?.();
}

/** Envelope com a chave atual (para backup criptografado). */
export async function vaultSeal(json: string): Promise<Envelope | null> {
  return st.key ? seal(st.key, st.salt, st.iter, json) : null;
}

/** Abre um envelope feito com a senha atual (ex.: o arquivo de dados). Falha se foi outra senha. */
export async function vaultOpen(env: Envelope): Promise<string> {
  if (!st.key || env.salt !== st.salt || env.iter !== st.iter) throw new WrongPassword();
  return unseal(st.key, env);
}

/** Abre um backup criptografado com a senha dele. */
export async function openBackup(env: Envelope, password: string): Promise<string> {
  return unseal(await deriveKey(password, env.salt, env.iter), env);
}

// ----- bloqueio automático -----

export const AUTOLOCK_OPTIONS: [number, string][] = [
  [5, '5 minutos'],
  [15, '15 minutos'],
  [30, '30 minutos'],
  [60, '1 hora'],
  [0, 'Nunca'],
];

export function autoLockMinutes(): number {
  try {
    const v = Number(localStorage.getItem(LOCK_KEY) ?? '15');
    return AUTOLOCK_OPTIONS.some(([m]) => m === v) ? v : 15;
  } catch {
    return 15;
  }
}

export function setAutoLock(min: number): void {
  try {
    localStorage.setItem(LOCK_KEY, String(min));
  } catch {
    /* sem armazenamento: vale só nesta sessão */
  }
  arm();
}

function disarm(): void {
  if (st.timer) clearTimeout(st.timer);
  st.timer = 0;
}

function arm(): void {
  disarm();
  const min = autoLockMinutes();
  if (!st.key || !min) return;
  st.timer = setTimeout(() => void vaultLock(), min * 60_000);
}

let installed = false;
/** Reinicia o relógio do bloqueio a cada interação; `onLock` redesenha a tela. */
export function installAutoLock(onLock: () => void): void {
  st.onLock = onLock;
  if (installed) return;
  installed = true;
  let last = 0;
  const bump = () => {
    const now = Date.now();
    if (now - last < 5000 || !st.key) return;
    last = now;
    arm();
  };
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, bump, { passive: true, capture: true });
}

// ----- telas -----

const ICON_LOCK_BIG = `<svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/><circle cx="12" cy="16" r="1.3" fill="currentColor"/></svg>`;

export function lockScreen(): string {
  return `<div class="lock-screen"><form class="card lock-card" data-form="unlock" autocomplete="off">
    <div class="lock-ico">${ICON_LOCK_BIG}</div>
    <h1>Raio-X da Fatura</h1>
    <p class="muted">Seus dados estão protegidos por senha.</p>
    <input type="password" id="vault-pass" placeholder="Senha" aria-label="Senha" autocomplete="current-password" autofocus>
    ${st.error ? `<div class="lock-err" role="alert">${esc(st.error)}</div>` : ''}
    <button type="button" class="btn primary" data-action="vault-unlock" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Abrindo…' : 'Entrar'}</button>
    <details class="lock-forgot"><summary>Esqueci a senha</summary>
      <p class="muted">Não há como recuperar: a senha é a chave da criptografia e não fica guardada em lugar nenhum. Se você tem um backup aberto (sem senha), pode apagar tudo e importá-lo.</p>
      <button type="button" class="btn danger small" data-action="vault-reset">Apagar tudo e começar de novo</button>
    </details>
  </form></div>`;
}

export function setLockError(msg: string): void {
  st.error = msg;
}

export function setBusy(b: boolean): void {
  st.busy = b;
}

export function securityCard(): string {
  if (!vaultEnabled()) {
    return `<section class="card"><header><h2>Senha</h2><span class="badge muted">sem senha</span></header>
      <p class="note" style="margin-top:0">Proteja os dados deste computador com uma senha: tudo passa a ser salvo criptografado (AES-256) e o app pede a senha ao abrir.</p>
      <div class="goal-form vault-form">
        <label>Nova senha<input type="password" id="v-new" autocomplete="new-password" minlength="${MIN_PASSWORD}"></label>
        <label>Repita<input type="password" id="v-new2" autocomplete="new-password"></label>
        <div class="row-actions"><button class="btn primary" data-action="vault-enable">Proteger</button></div>
      </div>
      <p class="note">Se esquecer a senha, não há recuperação. Exporte um backup antes.</p>
    </section>`;
  }
  const min = autoLockMinutes();
  return `<section class="card"><header><h2>Senha</h2><span class="badge good">✓ dados criptografados</span></header>
    <div class="vault-row"><label>Bloquear sozinho depois de<select data-action="vault-autolock">${AUTOLOCK_OPTIONS.map(([m, l]) => `<option value="${m}"${m === min ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <button class="btn" data-action="vault-lock">Bloquear agora</button></div>
    <details class="vault-more"><summary>Trocar ou remover a senha</summary>
      <div class="goal-form vault-form">
        <label>Senha atual<input type="password" id="v-cur" autocomplete="current-password"></label>
        <label>Nova senha<input type="password" id="v-new" autocomplete="new-password"></label>
        <label>Repita<input type="password" id="v-new2" autocomplete="new-password"></label>
        <div class="row-actions"><button class="btn primary" data-action="vault-change">Trocar senha</button><button class="btn danger" data-action="vault-disable">Remover senha</button></div>
      </div>
    </details>
    <p class="note">Preferências de tela (tema, aba aberta) e a chave do Claude na versão de navegador não entram na criptografia. No app instalado, a chave do Claude fica no cofre do sistema.</p>
  </section>`;
}

export { WrongPassword };
