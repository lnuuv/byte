import {
  AIProviderError,
  type AIMessage,
  type AIProvider,
  type ContentPart,
  type EmbeddingKind,
  type EmbeddingProvider,
  type FinishReason,
  type GenerateRequest,
  type GenerateResult,
  type JsonSchema,
  type StreamHandlers,
  type Usage,
} from '../types.js';

/**
 * Google Gemini adapter (REST, v1beta). All Gemini-specific behaviour lives here:
 * wire format, schema dialect, thinking configuration, thought signatures, retries.
 */

interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
}
interface GeminiContent { role: 'user' | 'model'; parts: GeminiPart[] }
interface GeminiResponse {
  candidates?: Array<{ content?: GeminiContent; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number; thoughtsTokenCount?: number };
  modelVersion?: string;
}

const ALLOWED_SCHEMA_KEYS = new Set([
  'type', 'description', 'enum', 'items', 'properties', 'required', 'nullable',
  'minItems', 'maxItems', 'minimum', 'maximum', 'propertyOrdering', 'format', 'title',
]);

/** Converts draft-07 JSON Schema (as produced by zod) to Gemini's OpenAPI-style schema subset. */
export function toGeminiSchema(schema: JsonSchema): JsonSchema {
  const convert = (node: unknown): unknown => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
    const s = { ...(node as Record<string, unknown>) };
    // anyOf [X, {type:null}] → X + nullable
    if (Array.isArray(s.anyOf)) {
      const variants = s.anyOf as Array<Record<string, unknown>>;
      const nonNull = variants.filter((v) => v.type !== 'null');
      if (nonNull.length === 1 && nonNull.length < variants.length) {
        return { ...(convert(nonNull[0]) as object), nullable: true, ...(s.description ? { description: s.description } : {}) };
      }
      if (nonNull.length >= 1) return convert(nonNull[0]);
    }
    if (Array.isArray(s.type)) {
      const types = (s.type as string[]).filter((t) => t !== 'null');
      s.nullable = (s.type as string[]).includes('null') || undefined;
      s.type = types[0] ?? 'string';
    }
    if ('const' in s) {
      s.enum = [s.const];
      delete s.const;
    }
    if (typeof s.maximum === 'number' && s.maximum >= Number.MAX_SAFE_INTEGER) delete s.maximum;
    if (typeof s.minimum === 'number' && s.minimum <= Number.MIN_SAFE_INTEGER) delete s.minimum;
    if (s.format && s.format !== 'date-time' && s.format !== 'enum') delete s.format;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(s)) {
      if (!ALLOWED_SCHEMA_KEYS.has(k) || v === undefined) continue;
      if (k === 'properties' && v && typeof v === 'object') {
        out.properties = Object.fromEntries(Object.entries(v as object).map(([pk, pv]) => [pk, convert(pv)]));
        out.propertyOrdering = Object.keys(v as object);
      } else if (k === 'items') out.items = convert(v);
      else out[k] = v;
    }
    return out;
  };
  return convert(schema) as JsonSchema;
}

function toGeminiContents(messages: AIMessage[]): GeminiContent[] {
  return messages.map((m) => {
    if (m.role === 'assistant' && m.providerState?.provider === 'gemini') {
      return m.providerState.data as GeminiContent; // echo verbatim (keeps thought signatures)
    }
    const parts: GeminiPart[] = m.parts.map((p): GeminiPart => {
      if (p.type === 'text') return { text: p.text };
      if (p.type === 'tool_call') return { functionCall: { id: p.id, name: p.name, args: p.args } };
      const response = p.result !== null && typeof p.result === 'object' && !Array.isArray(p.result)
        ? (p.result as Record<string, unknown>)
        : { result: p.result };
      return { functionResponse: { id: p.id, name: p.name, response: p.isError ? { error: response } : response } };
    });
    return { role: m.role === 'assistant' ? 'model' : 'user', parts };
  });
}

function mapFinish(reason: string | undefined, hasToolCalls: boolean): FinishReason {
  if (hasToolCalls) return 'tool_calls';
  switch (reason) {
    case 'STOP': return 'stop';
    case 'MAX_TOKENS': return 'length';
    case 'SAFETY': case 'PROHIBITED_CONTENT': case 'BLOCKLIST': case 'SPII': case 'RECITATION': return 'safety';
    default: return reason ? 'other' : 'stop';
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(new AIProviderError('aborted', 'Request aborted', 'gemini')); }, { once: true });
  });

function retryDelayFrom(body: unknown): number | undefined {
  const details = (body as { error?: { details?: Array<Record<string, unknown>> } })?.error?.details ?? [];
  for (const d of details) {
    const delay = d['retryDelay'];
    if (typeof delay === 'string') {
      const secs = parseFloat(delay);
      if (Number.isFinite(secs)) return Math.ceil(secs * 1000);
    }
  }
  return undefined;
}

export interface GeminiOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  lightModel: string;
  embeddingModel: string;
}

export class GeminiProvider implements AIProvider {
  readonly id = 'gemini';
  readonly models: { main: string; light: string };
  readonly capabilities = { tools: true, structuredOutput: true, streaming: true, maxInputTokens: 1_000_000 };

  constructor(private readonly opts: GeminiOptions) {
    this.models = { main: opts.model, light: opts.lightModel };
  }

  private thinkingConfig(model: string, level: GenerateRequest['thinking']) {
    if (!level) return undefined;
    if (/gemini-3/.test(model)) return { thinkingLevel: level === 'high' ? 'high' : 'low' };
    if (/gemini-2\.5/.test(model)) {
      const isPro = /pro/.test(model);
      const budget = level === 'high' ? 8192 : level === 'low' ? 1024 : isPro ? 128 : 0;
      return { thinkingBudget: budget };
    }
    return undefined;
  }

  private buildBody(req: GenerateRequest, model: string) {
    const generationConfig: Record<string, unknown> = {};
    if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
    if (req.maxOutputTokens) generationConfig.maxOutputTokens = req.maxOutputTokens;
    if (req.responseSchema) {
      generationConfig.responseMimeType = 'application/json';
      generationConfig.responseSchema = toGeminiSchema(req.responseSchema);
    }
    const thinking = this.thinkingConfig(model, req.thinking);
    if (thinking) generationConfig.thinkingConfig = thinking;
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: toGeminiContents(req.messages),
      generationConfig,
    };
    if (req.tools?.length) {
      body.tools = [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parameters: toGeminiSchema(t.parameters) })) }];
      const mode = req.toolChoice === 'none' ? 'NONE' : req.toolChoice === 'required' ? 'ANY' : 'AUTO';
      body.toolConfig = { functionCallingConfig: { mode } };
    }
    return body;
  }

  /** Adapter-internal HTTP call with retry/backoff (shared by generation and embeddings). */
  async post(path: string, body: unknown, signal?: AbortSignal, stream = false): Promise<Response> {
    const url = `${this.opts.baseUrl}/${path}${stream ? (path.includes('?') ? '&' : '?') + 'alt=sse' : ''}`;
    let attempt = 0;
    for (;;) {
      attempt++;
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': this.opts.apiKey },
          body: JSON.stringify(body),
          signal: signal ?? AbortSignal.timeout(300_000),
        });
      } catch (err) {
        if ((err as Error).name === 'AbortError' || signal?.aborted) throw new AIProviderError('aborted', 'Request aborted', this.id);
        if (attempt < 4) { await sleep(1000 * 2 ** attempt, signal); continue; }
        throw new AIProviderError('unavailable', `Network error contacting Gemini: ${(err as Error).message}`, this.id);
      }
      if (res.ok) return res;
      const text = await res.text();
      let parsed: unknown = null;
      try { parsed = JSON.parse(text); } catch { /* not json */ }
      const message = (parsed as { error?: { message?: string } })?.error?.message ?? text.slice(0, 300);
      if ((res.status === 429 || res.status === 503 || res.status === 500) && attempt < 6) {
        const hinted = retryDelayFrom(parsed);
        await sleep(Math.min(hinted ?? 1500 * 2 ** attempt, 60_000), signal);
        continue;
      }
      if (res.status === 429) throw new AIProviderError('rate_limited', message, this.id, retryDelayFrom(parsed));
      if (res.status === 401 || res.status === 403 || /API[_ ]KEY[_ ]INVALID|API key not valid/i.test(text)) {
        throw new AIProviderError('auth', `Gemini rejected the API key: ${message}`, this.id);
      }
      if (res.status === 400 || res.status === 404) throw new AIProviderError('invalid_request', message, this.id);
      throw new AIProviderError('unavailable', `Gemini error ${res.status}: ${message}`, this.id);
    }
  }

  private finalize(model: string, contents: GeminiContent | undefined, finishReason: string | undefined, blockReason: string | undefined, usageMeta: GeminiResponse['usageMetadata'], t0: number): GenerateResult {
    if (blockReason) throw new AIProviderError('safety_blocked', `The request was blocked by the provider (${blockReason}).`, this.id);
    const parts = contents?.parts ?? [];
    let text = '';
    const toolCalls: GenerateResult['toolCalls'] = [];
    const neutral: ContentPart[] = [];
    parts.forEach((p, i) => {
      if (p.thought) return;
      if (typeof p.text === 'string') {
        text += p.text;
        neutral.push({ type: 'text', text: p.text });
      }
      if (p.functionCall) {
        const id = p.functionCall.id ?? `call_${i}_${p.functionCall.name}`;
        const args = p.functionCall.args ?? {};
        toolCalls.push({ id, name: p.functionCall.name, args });
        neutral.push({ type: 'tool_call', id, name: p.functionCall.name, args });
      }
    });
    const finish = mapFinish(finishReason, toolCalls.length > 0);
    if (finish === 'safety' && !text && !toolCalls.length) {
      throw new AIProviderError('safety_blocked', `The response was blocked by the provider (${finishReason}).`, this.id);
    }
    const usage: Usage = {
      inputTokens: usageMeta?.promptTokenCount ?? null,
      outputTokens: (usageMeta?.candidatesTokenCount ?? 0) + (usageMeta?.thoughtsTokenCount ?? 0) || null,
      totalTokens: usageMeta?.totalTokenCount ?? null,
    };
    return {
      provider: this.id,
      model,
      text,
      toolCalls,
      finishReason: finish,
      usage,
      message: { role: 'assistant', parts: neutral, providerState: { provider: 'gemini', data: { role: 'model', parts } } },
      latencyMs: Date.now() - t0,
    };
  }

  private modelFor(req: GenerateRequest) {
    return req.tier === 'light' ? this.models.light : this.models.main;
  }

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    const model = this.modelFor(req);
    const t0 = Date.now();
    const res = await this.post(`models/${model}:generateContent`, this.buildBody(req, model), req.signal);
    const data = (await res.json()) as GeminiResponse;
    const cand = data.candidates?.[0];
    return this.finalize(data.modelVersion ?? model, cand?.content, cand?.finishReason, data.promptFeedback?.blockReason, data.usageMetadata, t0);
  }

  async stream(req: GenerateRequest, handlers: StreamHandlers): Promise<GenerateResult> {
    const model = this.modelFor(req);
    const t0 = Date.now();
    const res = await this.post(`models/${model}:streamGenerateContent`, this.buildBody(req, model), req.signal, true);
    if (!res.body) throw new AIProviderError('unavailable', 'Empty streaming response', this.id);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const allParts: GeminiPart[] = [];
    let finishReason: string | undefined;
    let blockReason: string | undefined;
    let usageMeta: GeminiResponse['usageMetadata'];
    let modelVersion: string | undefined;

    const handleEvent = (json: string) => {
      if (!json.trim()) return;
      const chunk = JSON.parse(json) as GeminiResponse;
      const cand = chunk.candidates?.[0];
      for (const p of cand?.content?.parts ?? []) {
        if (!p.thought && typeof p.text === 'string' && p.text) handlers.onTextDelta?.(p.text);
        // Merge consecutive plain text parts; keep everything else (signatures, calls) as-is.
        const last = allParts[allParts.length - 1];
        if (last && typeof p.text === 'string' && typeof last.text === 'string' && !p.thought && !last.thought && !p.functionCall && !last.functionCall && !p.thoughtSignature) {
          last.text += p.text;
        } else allParts.push({ ...p });
      }
      if (cand?.finishReason) finishReason = cand.finishReason;
      if (chunk.promptFeedback?.blockReason) blockReason = chunk.promptFeedback.blockReason;
      if (chunk.usageMetadata) usageMeta = chunk.usageMetadata;
      if (chunk.modelVersion) modelVersion = chunk.modelVersion;
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) >= 0 || (idx = buffer.indexOf('\r\n\r\n')) >= 0) {
        const rawEvent = buffer.slice(0, idx);
        buffer = buffer.slice(idx + (buffer[idx] === '\r' ? 4 : 2));
        const data = rawEvent.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
        if (data) handleEvent(data);
      }
    }
    const tail = buffer.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
    if (tail) handleEvent(tail);
    return this.finalize(modelVersion ?? model, { role: 'model', parts: allParts }, finishReason, blockReason, usageMeta, t0);
  }
}

export class GeminiEmbeddings implements EmbeddingProvider {
  readonly id = 'gemini';
  readonly dimensions = 768;
  readonly batchSize = 100;
  constructor(private readonly opts: GeminiOptions, private readonly provider: GeminiProvider) {}
  get model() {
    return this.opts.embeddingModel;
  }

  async embed(texts: string[], kind: EmbeddingKind, titles?: (string | undefined)[]) {
    const t0 = Date.now();
    const model = `models/${this.opts.embeddingModel}`;
    const requests = texts.map((text, i) => ({
      model,
      content: { parts: [{ text: text.slice(0, 7000) }] },
      taskType: kind === 'document' ? 'RETRIEVAL_DOCUMENT' : 'RETRIEVAL_QUERY',
      ...(kind === 'document' && titles?.[i] ? { title: titles[i]!.slice(0, 200) } : {}),
      outputDimensionality: this.dimensions,
    }));
    const res = await this.provider.post(`${model}:batchEmbedContents`, { requests });
    const data = (await res.json()) as { embeddings?: Array<{ values?: number[] }> };
    const vectors = (data.embeddings ?? []).map((e) => {
      const v = e.values ?? [];
      const norm = Math.sqrt(v.reduce((a, x) => a + x * x, 0)) || 1;
      return v.map((x) => x / norm); // reduced-dimension vectors must be re-normalised for cosine
    });
    if (vectors.length !== texts.length || vectors.some((v) => v.length !== this.dimensions)) {
      throw new AIProviderError('invalid_output', 'Embedding response did not match the request.', this.id);
    }
    const approx = texts.reduce((a, t) => a + Math.ceil(t.length / 3), 0);
    return { vectors, usage: { inputTokens: approx, outputTokens: 0, totalTokens: approx }, latencyMs: Date.now() - t0 };
  }
}
