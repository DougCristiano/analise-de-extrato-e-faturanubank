// Conector do Claude (MCP): liga/desliga, grava o resumo que o Claude Desktop vê
// e importa os gastos que ele anotou. Só existe no app instalado.
import type { AppData } from '../core/types.ts';
import { LEVEL_INFO, type PrivacyLevel } from '../core/aiContext.ts';
import { buildSnapshot, inboxToManual } from '../core/mcpBridge.ts';
import { brl, plural } from '../core/format.ts';
import { esc, toast } from './dom.ts';
import { isTauri } from './save.ts';
import { today } from './planning.ts';

const PREFS = 'raiox:mcp:v1';

interface McpPrefs {
  enabled: boolean;
  level: PrivacyLevel;
}

export interface ConnectorHost {
  data(): AppData;
  locked(): boolean;
  rerender(): void;
  persist(): void;
}

const st = {
  prefs: load(),
  info: null as { exe: string; dir: string } | null,
  lastSync: '',
  error: '',
  timer: 0 as ReturnType<typeof setTimeout> | 0,
};

function load(): McpPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? '{}');
    return { enabled: p.enabled === true, level: p.level === 'anonimo' || p.level === 'completo' ? p.level : 'resumo' };
  } catch {
    return { enabled: false, level: 'resumo' };
  }
}

function save(): void {
  try {
    localStorage.setItem(PREFS, JSON.stringify(st.prefs));
  } catch {
    /* ignora */
  }
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export function connectorEnabled(): boolean {
  return isTauri() && st.prefs.enabled;
}

/** Grava o resumo (com atraso, para juntar várias mudanças seguidas). */
export function scheduleSync(host: ConnectorHost, delay = 1500): void {
  if (!connectorEnabled() || host.locked()) return;
  if (st.timer) clearTimeout(st.timer);
  st.timer = setTimeout(() => void syncNow(host), delay);
}

async function syncNow(host: ConnectorHost): Promise<void> {
  st.timer = 0;
  if (!connectorEnabled() || host.locked()) return;
  try {
    const snap = buildSnapshot(host.data(), st.prefs.level, new Date());
    await invoke('mcp_write_snapshot', { json: JSON.stringify(snap) });
    st.lastSync = snap.updatedAt;
    st.error = '';
  } catch (e) {
    st.error = String((e as Error)?.message ?? e);
  }
}

/** Importa o que o Claude anotou. Devolve quantos lançamentos entraram. */
export async function pullInbox(host: ConnectorHost): Promise<number> {
  if (!connectorEnabled() || host.locked()) return 0;
  let lines: string[];
  try {
    lines = await invoke<string[]>('mcp_inbox_take');
  } catch {
    return 0;
  }
  if (!lines.length) return 0;
  const data = host.data();
  const added = [];
  for (const line of lines) {
    const m = inboxToManual(line, data, today());
    if (m) {
      (data.manual ??= []).push(m);
      added.push(m);
    }
  }
  if (added.length) {
    host.persist();
    host.rerender();
    const total = added.reduce((s, m) => s + Math.abs(m.amount), 0);
    toast(`O Claude anotou ${plural(added.length, 'lançamento')} (${brl(total)}): ${added.map((m) => m.desc).slice(0, 3).join(', ')}${added.length > 3 ? '…' : ''}. Veja em Lançamentos.`, 'ok', 8000);
  }
  return added.length;
}

let polling = false;
export function startConnector(host: ConnectorHost): void {
  if (!isTauri() || polling) return;
  polling = true;
  const tick = () => void pullInbox(host);
  setInterval(tick, 8000);
  window.addEventListener('focus', tick);
  tick();
  scheduleSync(host, 300);
}

async function ensureInfo(host: ConnectorHost): Promise<void> {
  if (st.info || !isTauri()) return;
  try {
    const [exe, dir] = await invoke<[string, string]>('mcp_info');
    st.info = { exe, dir };
    host.rerender();
  } catch (e) {
    st.error = String((e as Error)?.message ?? e);
  }
}

function configSnippet(exe: string): string {
  return JSON.stringify({ mcpServers: { 'raio-x-da-fatura': { command: exe, args: ['--mcp'] } } }, null, 2);
}

export function connectorCard(host: ConnectorHost, vaultOn: boolean): string {
  if (!isTauri()) {
    return `<section class="card"><header><h2>Conector do Claude (MCP)</h2><span class="badge muted">só no app instalado</span></header>
      <p class="note" style="margin-top:0">No app desktop, o Claude Desktop pode consultar seus resumos e anotar gastos por conversa (“anota 35 reais de padaria”). Nesta versão de navegador não há como o Claude Desktop falar com a página.</p></section>`;
  }
  void ensureInfo(host);
  const p = st.prefs;
  const levels = (Object.keys(LEVEL_INFO) as PrivacyLevel[])
    .map(
      (l) => `<label class="level${p.level === l ? ' on' : ''}"><input type="radio" name="mcp-level" value="${l}" data-action="mcp-level"${p.level === l ? ' checked' : ''}>
        <span><b>${LEVEL_INFO[l].label}</b><br><span class="muted">${esc(LEVEL_INFO[l].desc)}</span></span></label>`,
    )
    .join('');
  const how = st.info
    ? `<details class="mcp-how" open><summary>Como ligar no Claude Desktop</summary>
        <ol>
          <li>No Claude Desktop: <b>Configurações → Desenvolvedor → Editar configuração</b> (arquivo <code>claude_desktop_config.json</code>).</li>
          <li>Cole dentro dele (se já houver <code>mcpServers</code>, acrescente só a entrada <code>raio-x-da-fatura</code>):</li>
        </ol>
        <pre class="mcp-config">${esc(configSnippet(st.info.exe))}</pre>
        <button class="btn small" data-action="mcp-copy">Copiar</button>
        <ol start="3"><li>Reinicie o Claude Desktop. Pergunte, por exemplo: “Como foi meu mês no Raio-X?” ou “Anota 42 reais de feira em dinheiro”.</li></ol>
        <p class="note">Pasta que o conector usa: <code>${esc(st.info.dir)}</code></p>
      </details>`
    : '';
  return `<section class="card"><header><h2>Conector do Claude (MCP)</h2>${p.enabled ? '<span class="badge good">ligado</span>' : '<span class="badge muted">desligado</span>'}</header>
    <p class="note" style="margin-top:0">Deixa o <b>Claude Desktop</b> (neste computador) consultar seus resumos e anotar gastos conversando. Ele só vê o que você liberar abaixo; os gastos que ele anotar entram em Lançamentos quando o app estiver aberto.</p>
    <label class="check"><input type="checkbox" data-action="mcp-toggle"${p.enabled ? ' checked' : ''}> Ligar o conector</label>
    ${p.enabled ? `<div class="levels mcp-levels">${levels}</div><p class="note">No Claude Desktop os pseudônimos (como [Loja 3]) não são trocados de volta pelo nome — só aqui no Assistente do app.</p>` : ''}
    ${p.enabled && vaultOn ? `<div class="callout warn" style="margin-top:10px"><span class="ico">●</span><span>Com senha ligada, o resumo para o Claude Desktop fica <b>sem criptografia</b> numa pasta do app (só no nível escolhido). Prefira “Só resumos”.</span></div>` : ''}
    ${p.enabled && st.lastSync ? `<p class="note">Resumo atualizado em ${esc(st.lastSync)}.</p>` : ''}
    ${st.error ? `<div class="callout bad" style="margin-top:8px"><span class="ico">✗</span><span>${esc(st.error)}</span></div>` : ''}
    ${how}
  </section>`;
}

export async function connectorAction(action: string, host: ConnectorHost): Promise<boolean> {
  if (action !== 'mcp-copy') return false;
  if (!st.info) return true;
  try {
    await navigator.clipboard.writeText(configSnippet(st.info.exe));
    toast('Configuração copiada.');
  } catch {
    toast('Não consegui copiar; selecione o texto e copie.', 'error');
  }
  void host;
  return true;
}

export function connectorChange(action: string, el: HTMLInputElement, host: ConnectorHost): boolean {
  if (action === 'mcp-toggle') {
    st.prefs.enabled = el.checked;
    save();
    if (el.checked) {
      void syncNow(host).then(() => host.rerender());
      toast('Conector ligado. Configure o Claude Desktop (instruções no cartão).');
    } else {
      st.lastSync = '';
      invoke('mcp_clear').then(
        () => toast('Conector desligado: o resumo foi apagado e o Claude Desktop não vê mais nada.', 'info'),
        (e) => toast(`Não consegui apagar o resumo: ${e}`, 'error'),
      );
    }
    host.rerender();
    return true;
  }
  if (action === 'mcp-level') {
    st.prefs.level = el.value as PrivacyLevel;
    save();
    void syncNow(host).then(() => host.rerender());
    host.rerender();
    return true;
  }
  return false;
}

/** Ao apagar tudo: apaga também o resumo do conector. */
export function connectorWipe(): void {
  if (isTauri()) void invoke('mcp_clear').catch(() => undefined);
}
