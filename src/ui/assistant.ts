// Tela "Assistente": conversa com o Claude sobre os dados do mês, com o usuário vendo
// exatamente o que é enviado. A conversa fica só na memória (some ao fechar o app).
import type Anthropic from '@anthropic-ai/sdk';
import type { AppData } from '../core/types.ts';
import { buildContext, LEVEL_INFO, unclassifiedItems, type ClassifyItem, type ContextResult, type PrivacyLevel } from '../core/aiContext.ts';
import { monthView } from '../core/month.ts';
import { parseRules, UNCLASSIFIED } from '../core/categories.ts';
import { brl, monthLabel, plural } from '../core/format.ts';
import { esc, toast } from './dom.ts';
import { markdown } from './markdown.ts';
import { isTauri } from './save.ts';
import {
  classify,
  deleteApiKey,
  estimateUsd,
  friendlyError,
  getApiKey,
  keyStorageLabel,
  loadAiPrefs,
  maskKey,
  MODELS,
  modelInfo,
  saveAiPrefs,
  setApiKey,
  streamChat,
  usd,
  type Cost,
  type Suggestion,
} from './claude.ts';

export interface Host {
  data(): AppData;
  month(): string | undefined;
  monthPicker(): string;
  categories(): string[];
  rerender(): void;
  persist(): void;
}

interface ViewMsg {
  role: 'user' | 'assistant';
  text: string;
  cost?: Cost;
  model?: string;
  error?: string;
  live?: boolean;
}

interface Conversation {
  ctx: ContextResult;
  model: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  view: ViewMsg[];
  total: number;
}

type ClassifyState =
  | { phase: 'preview'; items: ClassifyItem[]; off: Set<string> }
  | { phase: 'loading'; items: ClassifyItem[] }
  | { phase: 'result'; items: ClassifyItem[]; sugg: Map<string, Suggestion>; pick: Map<string, string>; off: Set<string>; cost: Cost };

const st = {
  prefs: loadAiPrefs(),
  key: undefined as string | null | undefined,
  keyError: '',
  editingKey: false,
  conv: null as Conversation | null,
  busy: false,
  abort: null as AbortController | null,
  consent: false,
  classify: null as ClassifyState | null,
  draft: '',
};

const SUGGESTIONS = [
  'Faça um relatório do mês: o que mudou, o que preocupa e 3 ações práticas.',
  'Onde dá para cortar uns R$ 300 por mês sem sofrimento?',
  'Minhas assinaturas valem a pena? Quais eu poderia cancelar ou trocar?',
  'Cabe uma nova compra parcelada de R$ 400 por mês nos próximos meses?',
  'Que limites de orçamento você sugere para cada categoria?',
];

const ICON_SPARK = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/></svg>`;
export const ASSISTANT_ICON = ICON_SPARK;

async function ensureKey(host: Host): Promise<void> {
  if (st.key !== undefined) return;
  try {
    st.key = await getApiKey();
  } catch (e) {
    st.key = null;
    st.keyError = (e as Error).message ?? String(e);
  }
  host.rerender();
}

function tokenHtml(conv: Conversation | null) {
  return (escaped: string) =>
    conv
      ? escaped.replace(/\[(Loja|Pessoa|Portador|Serviço|Meta|Membro) \d+\]/g, (m) => {
          const real = conv.ctx.pseudonyms.real(m);
          return real ? `<span class="pseudo" data-tip="${esc(`Enviado ao Claude como ${m}\nO nome real só existe neste computador.`)}">${esc(real)}</span>` : m;
        })
      : escaped;
}

function contextFor(host: Host): ContextResult | null {
  const m = host.month();
  if (!m) return null;
  return buildContext(host.data(), m, st.prefs.level);
}

// ---------------------------------------------------------------------------
// Renderização
// ---------------------------------------------------------------------------

function setupCard(): string {
  const browser = !isTauri();
  return `<section class="card ai-setup">
    <div class="ai-setup-head">${ICON_SPARK}<h2>Conectar o Claude</h2></div>
    <p>O assistente usa a <b>API da Anthropic</b> com uma chave sua. É opcional: sem ela, o app continua 100% offline.</p>
    <ol class="steps">
      <li>Entre em <code>console.anthropic.com</code>, vá em <b>API Keys</b> e crie uma chave (começa com <code>sk-ant-</code>).</li>
      <li>A conta da API é separada da assinatura do claude.ai e cobra por uso — adicione créditos em <b>Billing</b>. Uma pergunta costuma custar centavos.</li>
      <li>Cole a chave abaixo. Ela fica guardada ${keyStorageLabel()} e só é usada para falar direto com <code>api.anthropic.com</code>.</li>
    </ol>
    <div class="key-row">
      <input type="password" id="ai-key" placeholder="sk-ant-…" autocomplete="off" spellcheck="false" aria-label="Chave da API da Anthropic">
      <button class="btn primary" data-action="ai-key-save">Salvar chave</button>
      ${st.key ? '<button class="btn" data-action="ai-key-cancel">Cancelar</button>' : ''}
    </div>
    ${browser ? '<label class="check" style="margin-top:8px"><input type="checkbox" id="ai-key-remember" checked> Lembrar neste navegador (fica no armazenamento local do navegador)</label>' : ''}
    ${st.keyError ? `<div class="callout bad" style="margin-top:10px"><span class="ico">✗</span><span>${esc(st.keyError)}</span></div>` : ''}
    <div class="ai-privacy">
      <h3>Privacidade</h3>
      <ul class="list highlights">
        <li>Nada é enviado sem você clicar em enviar; no primeiro envio de cada sessão o app pede confirmação.</li>
        <li>Por padrão só vão <b>resumos</b> (totais por categoria, orçamentos, parcelas, assinaturas). Você escolhe se quer mandar mais.</li>
        <li>No modo detalhado, lojas e pessoas viram pseudônimos como [Loja 3]; o app troca de volta só na sua tela.</li>
        <li>Você pode ver o texto exato que será enviado antes de perguntar.</li>
      </ul>
    </div>
  </section>`;
}

function bubble(m: ViewMsg, conv: Conversation, idx: number): string {
  if (m.role === 'user') return `<div class="msg user"><div class="bubble">${esc(m.text).replace(/\n/g, '<br>')}</div></div>`;
  const body = m.error
    ? `<div class="callout bad"><span class="ico">✗</span><span>${esc(m.error)}</span></div>`
    : m.text
      ? markdown(m.text, tokenHtml(conv))
      : '<div class="typing"><span></span><span></span><span></span> pensando…</div>';
  const foot = m.cost
    ? `<div class="msg-foot">${esc(modelInfo(m.model ?? '').label.split(' —')[0])} · ${usd(m.cost.usd)} · ${(m.cost.input + m.cost.cacheRead + m.cost.cacheWrite).toLocaleString('pt-BR')} tokens enviados${m.cost.cacheRead ? ` (${m.cost.cacheRead.toLocaleString('pt-BR')} do cache)` : ''}, ${m.cost.output.toLocaleString('pt-BR')} gerados</div>`
    : '';
  return `<div class="msg assistant"><div class="avatar">${ICON_SPARK}</div><div class="bubble"${m.live ? ' id="ai-live"' : ''} data-idx="${idx}">${body}${foot}</div></div>`;
}

function classifyPanel(host: Host): string {
  const c = st.classify;
  if (!c) return '';
  if (c.phase === 'preview') {
    const n = c.items.length - c.off.size;
    return `<section class="card ai-classify"><header><h2>Classificar com o Claude</h2><button class="btn small" data-action="ai-classify-close">Fechar</button></header>
      <p class="note" style="margin-top:0">Vai só o <b>nome do estabelecimento</b> como aparece na fatura (sem valores, datas, pessoas ou números de documento). Desmarque o que não quiser enviar.</p>
      <ul class="list classify-list">${c.items
        .map((i) => `<li><label class="check"><input type="checkbox" data-action="ai-classify-toggle" data-key="${esc(i.id)}"${c.off.has(i.id) ? '' : ' checked'}> <code>${esc(i.sent)}</code></label><span class="muted num">${plural(i.count, 'lançamento')} · ${brl(i.amount)}</span></li>`)
        .join('')}</ul>
      <div class="row-actions"><button class="btn primary" data-action="ai-classify-send"${n ? '' : ' disabled'}>Enviar ${plural(n, 'nome')}</button></div>
    </section>`;
  }
  if (c.phase === 'loading') return `<section class="card ai-classify"><div class="typing"><span></span><span></span><span></span> classificando ${plural(c.items.length, 'estabelecimento')}…</div></section>`;
  const cats = host.categories();
  const rows = c.items
    .filter((i) => c.sugg.has(i.id))
    .map((i) => {
      const s = c.sugg.get(i.id)!;
      const pick = c.pick.get(i.id) ?? s.category;
      return `<tr>
        <td><label class="check"><input type="checkbox" data-action="ai-classify-toggle" data-key="${esc(i.id)}"${c.off.has(i.id) ? '' : ' checked'}></label></td>
        <td><div class="desc">${esc(i.desc)}</div><div class="tags"><span class="badge muted">${plural(i.count, 'lançamento')} · ${brl(i.amount)}</span></div></td>
        <td><select data-action="ai-classify-pick" data-key="${esc(i.id)}">${cats.map((x) => `<option${x === pick ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></td>
        <td><span class="badge ${s.confidence === 'alta' ? 'good' : s.confidence === 'media' ? 'info' : 'warn'}">${s.confidence === 'media' ? 'média' : s.confidence}</span></td>
      </tr>`;
    })
    .join('');
  return `<section class="card ai-classify"><header><h2>Sugestões do Claude</h2><span class="sub">${usd(c.cost.usd)}</span></header>
    <div class="table-wrap"><table class="data"><thead><tr><th></th><th>Estabelecimento</th><th>Categoria</th><th>Confiança</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="muted">Sem sugestões.</td></tr>'}</tbody></table></div>
    <p class="note">Ao aplicar, a categoria vale para todas as compras desse estabelecimento, como quando você escolhe na aba Transações.</p>
    <div class="row-actions"><button class="btn primary" data-action="ai-classify-apply">Aplicar selecionadas</button><button class="btn" data-action="ai-classify-close">Descartar</button></div>
  </section>`;
}

export function renderAssistant(host: Host): string {
  void ensureKey(host);
  const head = `<div class="page-head"><div><h1>Assistente</h1><div class="meta">Converse com o Claude sobre suas finanças. Opcional — usa sua chave da API e nada sai daqui sem você enviar.</div></div>${host.monthPicker()}</div>`;
  if (st.key === undefined) return `${head}<div class="card"><div class="typing"><span></span><span></span><span></span> verificando a chave…</div></div>`;
  if (!st.key || st.editingKey) return head + setupCard();

  const month = host.month();
  const ctx = contextFor(host);
  const conv = st.conv;
  const stale = conv && ctx && (conv.ctx.period !== ctx.period || conv.ctx.level !== ctx.level);
  const model = modelInfo(st.prefs.model);
  const unclassified = month ? unclassifiedItems(monthView(host.data(), month).docs.flatMap((a) => a.txs)) : [];

  const chat = conv?.view.length
    ? conv.view.map((m, i) => bubble(m, conv, i)).join('')
    : `<div class="ai-empty">${ICON_SPARK}<h2>Pergunte sobre ${month ? monthLabel(month) : 'seus gastos'}</h2>
        <p class="muted">O Claude recebe os dados no nível escolhido ao lado e responde com números e sugestões práticas.</p>
        <div class="chips">${SUGGESTIONS.map((s) => `<button class="chip" data-action="ai-suggest" data-value="${esc(s)}">${esc(s)}</button>`).join('')}
        ${unclassified.length ? `<button class="chip accent" data-action="ai-classify-open">Classificar ${plural(unclassified.length, 'loja')} “A classificar”</button>` : ''}</div>
      </div>`;

  const composer = `<div class="composer">
    <textarea id="ai-input" rows="2" placeholder="Pergunte algo… (Ctrl+Enter para enviar)" aria-label="Pergunta para o Claude"${st.busy ? ' disabled' : ''}>${esc(st.draft)}</textarea>
    ${st.busy ? '<button class="btn danger" data-action="ai-stop">Parar</button>' : `<button class="btn primary" data-action="ai-send"${month ? '' : ' disabled'}>${ICON_SPARK} Enviar</button>`}
  </div>`;

  const levels = (Object.keys(LEVEL_INFO) as PrivacyLevel[])
    .map(
      (l) => `<label class="level${l === st.prefs.level ? ' on' : ''}"><input type="radio" name="ai-level" data-action="ai-level" value="${l}"${l === st.prefs.level ? ' checked' : ''}>
        <span><b>${LEVEL_INFO[l].label}</b>${l === 'resumo' ? ' <span class="badge good">padrão</span>' : ''}<br><span class="muted">${LEVEL_INFO[l].desc}</span></span></label>`,
    )
    .join('');
  const preview = ctx
    ? `<details class="ai-preview"><summary>Ver exatamente o que será enviado</summary><pre>${tokenHtml({ ctx } as Conversation)(esc(ctx.text))}</pre>
        ${ctx.pseudonyms.size ? `<p class="note">Os nomes destacados foram enviados como pseudônimos (passe o mouse para ver). O mapa fica só neste computador.</p>` : ''}</details>`
    : '';

  const side = `<aside class="stack ai-side">
    <section class="card"><header><h2>O que o Claude vê</h2></header>
      <div class="levels">${levels}</div>
      ${ctx ? `<p class="note">≈ ${ctx.approxTokens.toLocaleString('pt-BR')} tokens de contexto · cerca de ${usd(estimateUsd(model.id, ctx.approxTokens))} por pergunta com o ${esc(model.label.split(' —')[0])} (perguntas seguintes ficam mais baratas pelo cache).</p>` : ''}
      ${stale ? '<div class="callout info"><span class="ico">i</span><span>A conversa atual usa outro mês ou nível. A próxima pergunta começa uma conversa nova.</span></div>' : ''}
      ${preview}
    </section>
    <section class="card"><header><h2>Modelo e chave</h2></header>
      <select data-action="ai-model" aria-label="Modelo" style="width:100%">${MODELS.map((m) => `<option value="${m.id}"${m.id === model.id ? ' selected' : ''}>${esc(m.label)} (US$ ${m.input.toLocaleString('pt-BR')} / ${m.output.toLocaleString('pt-BR')} por milhão)</option>`).join('')}</select>
      <div class="kv" style="margin-top:10px"><span>Chave <code>${esc(maskKey(st.key))}</code></span><span><button class="btn small" data-action="ai-key-edit">Trocar</button> <button class="btn small danger" data-action="ai-key-delete">Remover</button></span></div>
      <p class="note">Guardada ${keyStorageLabel()}. ${conv ? `Esta conversa: ${usd(conv.total)}.` : ''}</p>
      ${conv ? '<button class="btn" data-action="ai-new" style="margin-top:4px">Nova conversa</button>' : ''}
    </section>
  </aside>`;

  return `${head}<div class="ai-layout">
    <section class="card ai-chat">
      <div class="chat" id="ai-chat">${chat}</div>
      ${classifyPanel(host)}
      ${conv?.view.length && unclassified.length && !st.classify ? `<div class="chips"><button class="chip accent" data-action="ai-classify-open">Classificar ${plural(unclassified.length, 'loja')} “A classificar”</button></div>` : ''}
      ${composer}
    </section>
    ${side}
  </div>`;
}

// ---------------------------------------------------------------------------
// Ações
// ---------------------------------------------------------------------------

function scrollChat(): void {
  const live = document.getElementById('ai-live');
  (live ?? document.querySelector('.chat .msg:last-child'))?.scrollIntoView({ block: 'end', behavior: 'smooth' });
}

async function send(host: Host, question: string): Promise<void> {
  question = question.trim();
  if (!question || st.busy) return;
  const ctx = contextFor(host);
  if (!ctx) return;
  let conv = st.conv;
  if (!conv || conv.ctx.period !== ctx.period || conv.ctx.level !== ctx.level || conv.model !== st.prefs.model) {
    conv = { ctx, model: st.prefs.model, messages: [], view: [], total: 0 };
  }
  if (!st.consent) {
    const ok = confirm(
      `Enviar para o Claude (API da Anthropic) os dados de ${monthLabel(ctx.period)} no nível “${LEVEL_INFO[ctx.level].label}”?\n\n` +
        `${LEVEL_INFO[ctx.level].desc}\n\n≈ ${ctx.approxTokens.toLocaleString('pt-BR')} tokens · custo estimado ${usd(estimateUsd(st.prefs.model, ctx.approxTokens))}.\n` +
        'Você pode conferir o texto exato em “Ver exatamente o que será enviado”.',
    );
    if (!ok) return;
    st.consent = true;
  }
  st.conv = conv;
  const first = conv.messages.length === 0;
  conv.messages.push({
    role: 'user',
    content: first
      ? [
          { type: 'text', text: ctx.text, cache_control: { type: 'ephemeral' } },
          { type: 'text', text: question },
        ]
      : question,
  });
  conv.view.push({ role: 'user', text: question });
  const reply: ViewMsg = { role: 'assistant', text: '', live: true, model: conv.model };
  conv.view.push(reply);
  st.busy = true;
  st.draft = '';
  st.abort = new AbortController();
  host.rerender();
  scrollChat();

  let raf = 0;
  const paint = () => {
    raf = 0;
    const el = document.getElementById('ai-live');
    if (el) el.innerHTML = markdown(reply.text, tokenHtml(conv)) || '';
  };
  try {
    const r = await streamChat(
      conv.model,
      conv.messages,
      (snap) => {
        reply.text = snap;
        if (!raf) raf = requestAnimationFrame(paint);
      },
      st.abort.signal,
    );
    reply.text = r.text;
    reply.cost = r.cost;
    conv.total += r.cost.usd;
    // devolve o conteúdo exatamente como veio (inclui blocos de raciocínio)
    conv.messages.push({ role: 'assistant', content: r.message.content as unknown as Anthropic.Beta.BetaContentBlockParam[] });
    if (r.message.stop_reason === 'refusal') reply.error = 'O Claude não quis responder a esse pedido. Tente reformular.';
    else if (r.message.stop_reason === 'max_tokens') reply.text += '\n\n*(resposta cortada por tamanho)*';
    if (reply.error || !reply.text.trim()) {
      conv.messages.splice(-2, 2);
      reply.error ??= 'Resposta vazia. Tente de novo.';
    }
  } catch (e) {
    conv.messages.pop(); // remove a pergunta que não teve resposta
    reply.error = friendlyError(e);
    if (/Chave da API inválida/.test(reply.error)) st.keyError = reply.error;
  } finally {
    if (raf) cancelAnimationFrame(raf);
    reply.live = false;
    st.busy = false;
    st.abort = null;
    host.rerender();
    scrollChat();
    document.getElementById('ai-input')?.focus();
  }
}

export async function assistantAction(action: string, el: HTMLElement, host: Host): Promise<boolean> {
  if (!action.startsWith('ai-')) return false;
  const value = el.dataset.value ?? '';
  switch (action) {
    case 'ai-key-save': {
      const input = document.getElementById('ai-key') as HTMLInputElement | null;
      const k = input?.value.trim() ?? '';
      if (!/^sk-ant-[\w-]{10,}$/.test(k)) {
        st.keyError = 'Isso não parece uma chave da API da Anthropic (começa com sk-ant-).';
        host.rerender();
        return true;
      }
      try {
        const remember = (document.getElementById('ai-key-remember') as HTMLInputElement | null)?.checked ?? true;
        await setApiKey(k, remember);
        st.key = k;
        st.keyError = '';
        st.editingKey = false;
        toast(`Chave salva ${keyStorageLabel()}.`);
      } catch (e) {
        st.keyError = `Não consegui guardar a chave: ${(e as Error).message ?? e}`;
      }
      host.rerender();
      return true;
    }
    case 'ai-key-cancel':
      st.editingKey = false;
      st.keyError = '';
      host.rerender();
      return true;
    case 'ai-key-edit':
      st.editingKey = true;
      host.rerender();
      return true;
    case 'ai-key-delete':
      if (!confirm('Remover a chave da API deste computador?')) return true;
      try {
        await deleteApiKey();
        st.key = null;
        st.conv = null;
        toast('Chave removida.');
      } catch (e) {
        toast(`Não consegui remover: ${(e as Error).message ?? e}`, 'error');
      }
      host.rerender();
      return true;
    case 'ai-send': {
      const ta = document.getElementById('ai-input') as HTMLTextAreaElement | null;
      await send(host, ta?.value ?? '');
      return true;
    }
    case 'ai-suggest':
      await send(host, value);
      return true;
    case 'ai-stop':
      st.abort?.abort();
      return true;
    case 'ai-new':
      if (st.busy) return true;
      st.conv = null;
      host.rerender();
      return true;
    case 'ai-classify-open': {
      const m = host.month();
      if (!m) return true;
      const items = unclassifiedItems(monthView(host.data(), m).docs.flatMap((a) => a.txs));
      st.classify = { phase: 'preview', items, off: new Set() };
      host.rerender();
      document.querySelector('.ai-classify')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return true;
    }
    case 'ai-classify-close':
      st.classify = null;
      host.rerender();
      return true;
    case 'ai-classify-toggle':
      return true; // tratado no evento change
    case 'ai-classify-send': {
      const c = st.classify;
      if (!c || c.phase !== 'preview') return true;
      const items = c.items.filter((i) => !c.off.has(i.id));
      if (!st.consent && !confirm(`Enviar ${plural(items.length, 'nome')} de estabelecimento para o Claude classificar?`)) return true;
      st.consent = true;
      st.classify = { phase: 'loading', items };
      host.rerender();
      try {
        const cats = host.categories();
        const { suggestions, cost } = await classify(st.prefs.model, items.map((i) => ({ id: i.id, text: i.sent })), cats);
        const sugg = new Map(suggestions.map((s) => [s.id, s]));
        const off = new Set(suggestions.filter((s) => s.confidence === 'baixa' || s.category === UNCLASSIFIED).map((s) => s.id));
        st.classify = { phase: 'result', items, sugg, pick: new Map(), off, cost };
      } catch (e) {
        st.classify = null;
        toast(friendlyError(e), 'error');
      }
      host.rerender();
      return true;
    }
    case 'ai-classify-apply': {
      const c = st.classify;
      if (!c || c.phase !== 'result') return true;
      const data = host.data();
      let n = 0;
      for (const i of c.items) {
        const s = c.sugg.get(i.id);
        if (!s || c.off.has(i.id)) continue;
        const cat = c.pick.get(i.id) ?? s.category;
        if (cat === UNCLASSIFIED) continue;
        data.overrides[i.key] = cat;
        n++;
      }
      st.classify = null;
      host.persist();
      host.rerender();
      toast(n ? `${plural(n, 'estabelecimento classificado', 'estabelecimentos classificados')}.` : 'Nada aplicado.');
      return true;
    }
  }
  return false;
}

export function assistantChange(action: string, el: HTMLInputElement | HTMLSelectElement, host: Host): boolean {
  switch (action) {
    case 'ai-level':
      st.prefs.level = el.value as PrivacyLevel;
      saveAiPrefs(st.prefs);
      host.rerender();
      return true;
    case 'ai-model':
      st.prefs.model = el.value;
      saveAiPrefs(st.prefs);
      host.rerender();
      return true;
    case 'ai-classify-toggle': {
      const c = st.classify;
      if (c && c.phase !== 'loading') {
        const id = el.dataset.key!;
        if ((el as HTMLInputElement).checked) c.off.delete(id);
        else c.off.add(id);
        if (c.phase === 'preview') host.rerender();
      }
      return true;
    }
    case 'ai-classify-pick': {
      const c = st.classify;
      if (c?.phase === 'result') {
        c.pick.set(el.dataset.key!, el.value);
        c.off.delete(el.dataset.key!);
      }
      return true;
    }
  }
  return false;
}

export function assistantInput(el: HTMLElement): void {
  if (el.id === 'ai-input') st.draft = (el as HTMLTextAreaElement).value;
}

export function assistantKeydown(e: KeyboardEvent, host: Host): boolean {
  const el = e.target as HTMLElement;
  if (el.id === 'ai-input' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    void send(host, (el as HTMLTextAreaElement).value);
    return true;
  }
  if (el.id === 'ai-key' && e.key === 'Enter') {
    e.preventDefault();
    (document.querySelector('[data-action="ai-key-save"]') as HTMLElement | null)?.click();
    return true;
  }
  return false;
}

/** Regras atuais + escolhas do usuário (para a lista de categorias permitidas). */
export function allCategories(data: AppData): string[] {
  const set = new Set<string>();
  for (const r of parseRules(data.rulesText).rules) set.add(r.category);
  for (const v of Object.values(data.overrides)) set.add(v);
  set.add(UNCLASSIFIED);
  return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Esquece a conversa (ao bloquear o app com senha). */
export function resetAssistant(): void {
  st.abort?.abort();
  st.conv = null;
  st.classify = null;
  st.draft = '';
  st.consent = false;
}
