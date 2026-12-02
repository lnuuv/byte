import { z, type ZodType } from 'zod';
import type { Db } from '../db.js';
import { AppError } from '../http/errors.js';
import { logger } from '../logger.js';
import { getChatProvider, getEmbeddingProvider } from './registry.js';
import {
  AIProviderError,
  type AIMessage,
  type EmbeddingKind,
  type GenerateRequest,
  type GenerateResult,
  type StreamHandlers,
  type Usage,
} from './types.js';

/**
 * The single entry point features use for AI. It selects the configured provider, records
 * token usage per teacher and feature, validates structured outputs, and converts provider
 * failures into safe, translatable application errors.
 */
export interface AIContext {
  db: Db;
  userId: string;
  feature: string;
}

async function recordUsage(ctx: AIContext, provider: string, model: string, usage: Usage | null, latencyMs: number, success: boolean) {
  const { error } = await ctx.db.from('ai_usage').insert({
    owner_id: ctx.userId,
    provider,
    model,
    feature: ctx.feature,
    input_tokens: usage?.inputTokens ?? null,
    output_tokens: usage?.outputTokens ?? null,
    total_tokens: usage?.totalTokens ?? null,
    latency_ms: latencyMs,
    success,
  });
  if (error) logger.warn({ err: error.message, feature: ctx.feature }, 'usage record failed');
}

export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof AIProviderError) {
    switch (err.kind) {
      case 'not_configured':
        return new AppError(503, 'ai_not_configured', 'The AI provider is not configured on the server. Ask the administrator to set the API key and model.');
      case 'not_implemented':
        return new AppError(503, 'ai_provider_not_implemented', err.message);
      case 'rate_limited':
        return new AppError(429, 'ai_rate_limited', 'The AI provider is rate-limiting requests. Please wait a minute and try again.');
      case 'safety_blocked':
        return new AppError(422, 'ai_safety_blocked', 'The AI provider declined to process this content.');
      case 'auth':
        return new AppError(503, 'ai_auth_failed', 'The AI provider rejected the server credentials.');
      case 'aborted':
        return new AppError(499, 'ai_aborted', 'The AI request was cancelled.');
      case 'invalid_output':
        return new AppError(502, 'ai_invalid_output', 'The AI returned a response that could not be used. Please try again.');
      case 'invalid_request':
        logger.error({ err }, 'AI invalid request');
        return new AppError(502, 'ai_request_failed', 'The AI request failed. Please try again.');
      default:
        return new AppError(502, 'ai_unavailable', 'The AI provider is temporarily unavailable. Please try again.');
    }
  }
  logger.error({ err }, 'unexpected AI error');
  return new AppError(500, 'ai_failed', 'The AI request failed unexpectedly.');
}

export async function aiGenerate(ctx: AIContext, req: GenerateRequest): Promise<GenerateResult> {
  const provider = (() => {
    try {
      return getChatProvider();
    } catch (err) {
      throw toAppError(err);
    }
  })();
  const t0 = Date.now();
  try {
    const result = await provider.generate(req);
    void recordUsage(ctx, result.provider, result.model, result.usage, result.latencyMs, true);
    return result;
  } catch (err) {
    void recordUsage(ctx, provider.id, req.tier === 'light' ? provider.models.light : provider.models.main, null, Date.now() - t0, false);
    throw toAppError(err);
  }
}

export async function aiStream(ctx: AIContext, req: GenerateRequest, handlers: StreamHandlers): Promise<GenerateResult> {
  let provider;
  try {
    provider = getChatProvider();
  } catch (err) {
    throw toAppError(err);
  }
  const t0 = Date.now();
  try {
    const result = await provider.stream(req, handlers);
    void recordUsage(ctx, result.provider, result.model, result.usage, result.latencyMs, true);
    return result;
  } catch (err) {
    void recordUsage(ctx, provider.id, provider.models.main, null, Date.now() - t0, false);
    throw toAppError(err);
  }
}

/** JSON Schema (draft-07) for a zod schema, used as the provider-neutral output contract. */
export function jsonSchemaOf(schema: ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, { target: 'draft-7' }) as Record<string, unknown>;
}

function parseJsonLoose(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  return JSON.parse(trimmed);
}

/**
 * Structured generation: the model must return JSON matching `schema`. Output is validated;
 * one repair round is attempted with the validation errors before failing.
 */
export async function aiStructured<T>(
  ctx: AIContext,
  req: Omit<GenerateRequest, 'responseSchema' | 'tools'> & { schema: ZodType<T> },
): Promise<{ data: T; result: GenerateResult }> {
  const { schema, ...rest } = req;
  const responseSchema = jsonSchemaOf(schema);
  let messages: AIMessage[] = rest.messages;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const result = await aiGenerate(ctx, { ...rest, messages, responseSchema });
    if (result.finishReason === 'length') {
      if (attempt === 2) throw new AppError(502, 'ai_output_truncated', 'The AI response was too long and was cut off. Try a smaller input.');
    }
    let parsed: unknown;
    try {
      parsed = parseJsonLoose(result.text);
    } catch {
      parsed = undefined;
    }
    const check = parsed === undefined ? null : schema.safeParse(parsed);
    if (check?.success) return { data: check.data, result };
    const problems = check ? check.error.issues.slice(0, 8).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') : 'not valid JSON';
    logger.warn({ feature: ctx.feature, attempt, problems }, 'structured output invalid');
    if (attempt === 2) break;
    messages = [
      ...rest.messages,
      result.message,
      { role: 'user', parts: [{ type: 'text', text: `Your previous output did not match the required JSON schema (${problems}). Return ONLY the corrected JSON object.` }] },
    ];
  }
  throw new AppError(502, 'ai_invalid_output', 'The AI returned a response in an unexpected format. Please try again.');
}

export async function embedTexts(ctx: AIContext, texts: string[], kind: EmbeddingKind, titles?: (string | undefined)[]) {
  let provider;
  try {
    provider = getEmbeddingProvider();
  } catch (err) {
    throw toAppError(err);
  }
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += provider.batchSize) {
    const slice = texts.slice(i, i + provider.batchSize);
    try {
      const r = await provider.embed(slice, kind, titles?.slice(i, i + provider.batchSize));
      out.push(...r.vectors);
      void recordUsage(ctx, provider.id, provider.model, r.usage, r.latencyMs, true);
    } catch (err) {
      void recordUsage(ctx, provider.id, provider.model, null, 0, false);
      throw toAppError(err);
    }
  }
  return { vectors: out, model: provider.model, dimensions: provider.dimensions };
}

export const textMessage = (text: string, role: 'user' | 'assistant' = 'user'): AIMessage => ({ role, parts: [{ type: 'text', text }] });
