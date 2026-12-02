import { config } from '../config.js';
import { GeminiEmbeddings, GeminiProvider } from './providers/gemini.js';
import { ClaudeProvider } from './providers/claude.js';
import { AIProviderError, type AIProvider, type EmbeddingProvider } from './types.js';

/**
 * Selects provider adapters from configuration. Features never import adapters directly.
 */
let chat: AIProvider | null = null;
let embeddings: EmbeddingProvider | null = null;
let gemini: GeminiProvider | null = null;

function geminiProvider(): GeminiProvider {
  if (gemini) return gemini;
  if (!config.GEMINI_API_KEY) throw new AIProviderError('not_configured', 'GEMINI_API_KEY is not set on the server.', 'gemini');
  if (!config.GEMINI_MODEL) throw new AIProviderError('not_configured', 'GEMINI_MODEL is not set on the server.', 'gemini');
  gemini = new GeminiProvider({
    apiKey: config.GEMINI_API_KEY,
    baseUrl: config.GEMINI_API_BASE,
    model: config.GEMINI_MODEL,
    lightModel: config.GEMINI_MODEL_LIGHT ?? config.GEMINI_MODEL,
    embeddingModel: config.GEMINI_EMBEDDING_MODEL,
  });
  return gemini;
}

export function getChatProvider(): AIProvider {
  if (chat) return chat;
  chat = config.AI_PROVIDER === 'claude' ? new ClaudeProvider(config.ANTHROPIC_MODEL) : geminiProvider();
  return chat;
}

export function getEmbeddingProvider(): EmbeddingProvider {
  if (embeddings) return embeddings;
  // Only Gemini embeddings are wired today; the interface allows adding others (e.g. Voyage).
  embeddings = new GeminiEmbeddings(
    {
      apiKey: config.GEMINI_API_KEY ?? '',
      baseUrl: config.GEMINI_API_BASE,
      model: config.GEMINI_MODEL ?? '',
      lightModel: config.GEMINI_MODEL_LIGHT ?? config.GEMINI_MODEL ?? '',
      embeddingModel: config.GEMINI_EMBEDDING_MODEL,
    },
    geminiProvider(),
  );
  return embeddings;
}

/** Status for the settings page and health checks. Never includes secrets. */
export function providerStatus() {
  const chatStatus = (() => {
    if (config.AI_PROVIDER === 'claude') {
      return { provider: 'claude', configured: false, implemented: false, model: config.ANTHROPIC_MODEL ?? null, reason: 'claude_adapter_not_implemented' };
    }
    const configured = Boolean(config.GEMINI_API_KEY && config.GEMINI_MODEL);
    return {
      provider: 'gemini', configured, implemented: true, check: modelCheck.state,
      model: config.GEMINI_MODEL ?? null, lightModel: config.GEMINI_MODEL_LIGHT ?? config.GEMINI_MODEL ?? null,
      reason: configured ? null : !config.GEMINI_API_KEY ? 'missing_api_key' : 'missing_model',
    };
  })();
  return {
    chat: chatStatus,
    embeddings: {
      provider: config.EMBEDDING_PROVIDER,
      model: config.GEMINI_EMBEDDING_MODEL,
      dimensions: 768,
      configured: Boolean(config.GEMINI_API_KEY),
    },
  };
}

/**
 * Startup check: confirms the configured Gemini model exists for this key. If not, logs the
 * available generation models so the administrator can fix GEMINI_MODEL. Never blocks startup.
 */
let modelCheck: { state: 'unchecked' | 'ok' | 'model_not_found' | 'key_rejected' | 'unreachable'; detail?: string } = { state: 'unchecked' };

export async function verifyChatModel(log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void }) {
  if (config.AI_PROVIDER !== 'gemini' || !config.GEMINI_API_KEY || !config.GEMINI_MODEL) return;
  const headers = { 'x-goog-api-key': config.GEMINI_API_KEY };
  try {
    for (const model of new Set([config.GEMINI_MODEL, config.GEMINI_MODEL_LIGHT ?? config.GEMINI_MODEL, config.GEMINI_EMBEDDING_MODEL])) {
      const res = await fetch(`${config.GEMINI_API_BASE}/models/${model}`, { headers, signal: AbortSignal.timeout(15_000) });
      if (res.ok) continue;
      const text = await res.text();
      if (res.status === 404) {
        const list = await fetch(`${config.GEMINI_API_BASE}/models?pageSize=200`, { headers, signal: AbortSignal.timeout(15_000) });
        const data = list.ok ? ((await list.json()) as { models?: Array<{ name: string; supportedGenerationMethods?: string[] }> }) : { models: [] };
        const available = (data.models ?? []).filter((m) => m.supportedGenerationMethods?.some((x) => x === 'generateContent' || x === 'embedContent')).map((m) => m.name.replace('models/', ''));
        modelCheck = { state: 'model_not_found', detail: model };
        log.error({ model, available }, 'Configured Gemini model was not found for this API key. Set GEMINI_MODEL / GEMINI_EMBEDDING_MODEL to one of the available models.');
        return;
      }
      modelCheck = { state: res.status === 400 || res.status === 401 || res.status === 403 ? 'key_rejected' : 'unreachable', detail: `${res.status}` };
      log.error({ status: res.status, body: text.slice(0, 200) }, 'Gemini model check failed');
      return;
    }
    modelCheck = { state: 'ok' };
    log.info({ model: config.GEMINI_MODEL, embedding: config.GEMINI_EMBEDDING_MODEL }, 'Gemini models verified');
  } catch (err) {
    modelCheck = { state: 'unreachable', detail: (err as Error).message };
    log.error({ err }, 'Gemini model check could not reach the API');
  }
}

export function chatModelCheck() {
  return modelCheck;
}
