// Integração opcional com o Claude (API da Anthropic). Só é usada quando o usuário
// ativa e confirma o envio; a única rede permitida pela CSP é api.anthropic.com.
import type Anthropic from '@anthropic-ai/sdk';

// O SDK só é carregado quando o assistente é usado (mantém o app leve e offline por padrão).
type SdkModule = typeof import('@anthropic-ai/sdk');
let sdk: SdkModule | null = null;
async function loadSdk(): Promise<SdkModule> {
  sdk ??= await import('@anthropic-ai/sdk');
  return sdk;
}
import type { PrivacyLevel } from '../core/aiContext.ts';
import { isTauri } from './save.ts';

export interface ModelInfo {
  id: string;
  label: string;
  /** US$ por milhão de tokens */
  input: number;
  output: number;
  cacheRead: number;
}

export const MODELS: ModelInfo[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 — mais capaz', input: 4, output: 20, cacheRead: 0.2 },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 — equilibrado', input: 2, output: 10, cacheRead: 0.1 },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 — mais barato', input: 0.1, output: 0.5, cacheRead: 0.01 },
];
export const DEFAULT_MODEL = MODELS[0].id;

export function modelInfo(id: string): ModelInfo {
  return MODELS.find((m) => m.id === id) ?? MODELS[0];
}

// ---------------------------------------------------------------------------
// Preferências
// ---------------------------------------------------------------------------

export interface AiPrefs {
  model: string;
  level: PrivacyLevel;
}

const PREFS_KEY = 'raiox:ai:v1';
const BROWSER_KEY = 'raiox:ai:key';

export function loadAiPrefs(): AiPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<AiPrefs>;
    return {
      model: MODELS.some((m) => m.id === p.model) ? p.model! : DEFAULT_MODEL,
      level: p.level === 'anonimo' || p.level === 'completo' ? p.level : 'resumo',
    };
  } catch {
    return { model: DEFAULT_MODEL, level: 'resumo' };
  }
}

export function saveAiPrefs(p: AiPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* sem armazenamento: vale só nesta sessão */
  }
}

// ---------------------------------------------------------------------------
// Chave da API: chaveiro do sistema (app desktop) ou memória/localStorage (navegador)
// ---------------------------------------------------------------------------

let memKey: string | null | undefined;

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export function keyStorageLabel(): string {
  return isTauri() ? 'no chaveiro do sistema' : 'só neste navegador';
}

export async function getApiKey(): Promise<string | null> {
  if (memKey !== undefined) return memKey;
  if (isTauri()) {
    memKey = await tauriInvoke<string | null>('api_key_get');
  } else {
    try {
      memKey = localStorage.getItem(BROWSER_KEY);
    } catch {
      memKey = null;
    }
  }
  return memKey;
}

/** No navegador, `remember` grava no localStorage; senão a chave vale só até fechar a aba. */
export async function setApiKey(key: string, remember = true): Promise<void> {
  key = key.trim();
  if (isTauri()) await tauriInvoke('api_key_set', { key });
  else if (remember) localStorage.setItem(BROWSER_KEY, key);
  memKey = key;
}

export async function deleteApiKey(): Promise<void> {
  if (isTauri()) await tauriInvoke('api_key_delete');
  else {
    try {
      localStorage.removeItem(BROWSER_KEY);
    } catch {
      /* nada */
    }
  }
  memKey = null;
}

export function maskKey(k: string): string {
  return k.length > 12 ? `${k.slice(0, 7)}…${k.slice(-4)}` : '••••';
}

async function client(): Promise<Anthropic> {
  const apiKey = await getApiKey();
  if (!apiKey) throw new Error('Nenhuma chave da API configurada.');
  const { default: AnthropicClient } = await loadSdk();
  // A chave é do próprio usuário e a chamada sai direto deste computador para a Anthropic.
  return new AnthropicClient({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
}

// ---------------------------------------------------------------------------
// Erros e custo
// ---------------------------------------------------------------------------

export function friendlyError(e: unknown): string {
  if (!sdk) return (e as Error)?.message ?? String(e);
  const Anthropic = sdk.default;
  if (e instanceof Anthropic.APIUserAbortError) return 'Resposta interrompida.';
  if (e instanceof Anthropic.AuthenticationError) return 'Chave da API inválida ou revogada. Confira a chave nas configurações do Claude.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'A chave não tem permissão para usar este modelo.';
  if (e instanceof Anthropic.RateLimitError) return 'Limite de uso da API atingido. Espere um pouco e tente de novo.';
  if (e instanceof Anthropic.BadRequestError) {
    if (/credit balance|billing/i.test(e.message)) return 'Sua conta da API está sem créditos. Adicione créditos no Console da Anthropic.';
    return `Pedido recusado pela API: ${e.message}`;
  }
  if (e instanceof Anthropic.OverloadedError || e instanceof Anthropic.InternalServerError) return 'O serviço da Anthropic está instável agora. Tente de novo em instantes.';
  if (e instanceof Anthropic.APIConnectionError) return 'Sem conexão com a API da Anthropic. Verifique a internet.';
  if (e instanceof Anthropic.APIError) return `Erro da API (${e.status}): ${e.message}`;
  return (e as Error)?.message ?? String(e);
}

export interface Cost {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  usd: number;
}

export function costOf(model: string, u: Anthropic.Beta.BetaUsage): Cost {
  const m = modelInfo(model);
  const input = u.input_tokens ?? 0;
  const output = u.output_tokens ?? 0;
  const cacheRead = u.cache_read_input_tokens ?? 0;
  const cacheWrite = u.cache_creation_input_tokens ?? 0;
  const usd = (input * m.input + cacheWrite * m.input * 1.25 + cacheRead * m.cacheRead + output * m.output) / 1e6;
  return { input, output, cacheRead, cacheWrite, usd };
}

export function usd(v: number): string {
  return `US$ ${v < 0.01 ? v.toLocaleString('pt-BR', { maximumFractionDigits: 4 }) : v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Estimativa antes de enviar (entrada + uma resposta de ~800 tokens). */
export function estimateUsd(model: string, inputTokens: number, outputTokens = 800): number {
  const m = modelInfo(model);
  return (inputTokens * m.input + outputTokens * m.output) / 1e6;
}

// ---------------------------------------------------------------------------
// Chamadas
// ---------------------------------------------------------------------------

export const SYSTEM_PROMPT = `Você é o assistente de finanças pessoais do app Raio-X da Fatura e conversa em português do Brasil com a pessoa dona dos dados.

Os dados financeiros chegam na primeira mensagem, já processados pelo app (totais, categorias, orçamentos, histórico, parcelas, assinaturas, projeção e, conforme o nível de detalhe, os lançamentos do mês). Trabalhe só com eles: quando faltar algo para responder, diga o que falta (por exemplo, importar o extrato da conta ou meses anteriores) em vez de inventar.

Como responder:
- Seja direto e concreto: cite valores em reais no formato brasileiro (R$ 1.234,56), compare com a média e com o orçamento quando fizer sentido e termine com ações práticas (qual assinatura rever, que limite pôr em qual categoria, quanto daria para guardar).
- Por padrão, responda em até umas 250 palavras; faça relatórios mais longos só quando pedirem.
- Use markdown simples: títulos ###, listas, **negrito** e, se ajudar, uma tabela pequena.
- Nomes entre colchetes, como [Loja 3], [Pessoa 1], [Serviço 2], [Portador 1], [Meta 1] ou [Membro 1] (pessoa da família), são pseudônimos que protegem a privacidade. Cite-os exatamente assim, com os colchetes — o app troca pelo nome real na tela. Não tente adivinhar quem são.
- Você não tem acesso à conta bancária nem pode fazer pagamentos ou mudanças; sugira o que a pessoa pode fazer no app ou no banco.
- Sobre investimentos, crédito e impostos, explique opções e cuidados de forma educativa, sem prometer resultados nem indicar um produto específico como certo.`;

export interface StreamResult {
  message: Anthropic.Beta.BetaMessage;
  text: string;
  cost: Cost;
}

function fallbackParams(model: string): { betas?: Anthropic.Beta.AnthropicBeta[]; fallbacks?: 'default' } {
  // Recusa de segurança → a API refaz o pedido em outro modelo (não existe para o Haiku)
  return model === 'claude-haiku-5-5' ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };
}

export async function streamChat(
  model: string,
  messages: Anthropic.Beta.BetaMessageParam[],
  onText: (snapshot: string) => void,
  signal: AbortSignal,
): Promise<StreamResult> {
  const c = await client();
  const stream = c.beta.messages.stream(
    {
      model,
      max_tokens: 64000,
      system: SYSTEM_PROMPT,
      messages,
      output_config: { effort: 'medium' },
      ...fallbackParams(model),
    },
    { signal },
  );
  stream.on('text', (_delta, snapshot) => onText(snapshot));
  const message = await stream.finalMessage();
  const text = message.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  return { message, text, cost: costOf(model, message.usage) };
}

export interface Suggestion {
  id: string;
  category: string;
  confidence: 'alta' | 'media' | 'baixa';
}

export async function classify(
  model: string,
  items: { id: string; text: string }[],
  categories: string[],
): Promise<{ suggestions: Suggestion[]; cost: Cost }> {
  const c = await client();
  const schema = {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            category: { type: 'string', enum: categories },
            confidence: { type: 'string', enum: ['alta', 'media', 'baixa'] },
          },
          required: ['id', 'category', 'confidence'],
          additionalProperties: false,
        },
      },
    },
    required: ['items'],
    additionalProperties: false,
  };
  const prompt = `Classifique cada estabelecimento de uma fatura de cartão/extrato brasileiro em uma das categorias permitidas. Use o nome como aparece na fatura (pode estar abreviado, com prefixos de maquininha como "PAG*", "MP*", "IFD*", "EC*"). Se não der para saber com segurança, use "A classificar" com confiança "baixa".

Categorias permitidas: ${categories.join('; ')}

Estabelecimentos (id: nome):
${items.map((i) => `${i.id}: ${i.text}`).join('\n')}`;
  const msg = await c.beta.messages.create({
    model,
    max_tokens: 16000,
    messages: [{ role: 'user', content: prompt }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    ...fallbackParams(model),
  });
  if (msg.stop_reason === 'refusal') throw new Error('O Claude recusou o pedido de classificação.');
  const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  let parsed: { items?: Suggestion[] };
  try {
    parsed = JSON.parse(text) as { items?: Suggestion[] };
  } catch {
    throw new Error('Resposta da classificação veio incompleta. Tente de novo.');
  }
  const ids = new Set(items.map((i) => i.id));
  const suggestions = (parsed.items ?? []).filter((s) => ids.has(s.id) && categories.includes(s.category));
  return { suggestions, cost: costOf(model, msg.usage) };
}
