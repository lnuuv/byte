/**
 * Provider-neutral AI contracts. Features talk ONLY to these types (via ai/service.ts);
 * provider adapters (Gemini today, Claude later) translate them to their own wire formats.
 */

export type JsonSchema = Record<string, unknown>;

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; result: unknown; isError?: boolean };

export interface AIMessage {
  role: 'user' | 'assistant';
  parts: ContentPart[];
  /**
   * Opaque provider data that must be echoed back verbatim on the next turn (e.g. Gemini
   * thought signatures on function calls). Only the adapter that produced it reads it.
   */
  providerState?: { provider: string; data: unknown };
}

export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema (draft-07 subset) for the tool's arguments. */
  parameters: JsonSchema;
}

export type ThinkingLevel = 'minimal' | 'low' | 'high';

export interface GenerateRequest {
  system: string;
  messages: AIMessage[];
  tools?: ToolDefinition[];
  toolChoice?: 'auto' | 'none' | 'required';
  temperature?: number;
  maxOutputTokens?: number;
  /** When set, the model must return JSON matching this schema. */
  responseSchema?: JsonSchema;
  thinking?: ThinkingLevel;
  /** 'main' for quality-sensitive work, 'light' for short/cheap tasks. */
  tier?: 'main' | 'light';
  signal?: AbortSignal;
}

export interface Usage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
}

export type FinishReason = 'stop' | 'length' | 'tool_calls' | 'safety' | 'other';

export interface GenerateResult {
  provider: string;
  model: string;
  text: string;
  toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  finishReason: FinishReason;
  usage: Usage;
  /** The assistant turn, ready to append to `messages` for multi-step tool use. */
  message: AIMessage;
  latencyMs: number;
}

export interface StreamHandlers {
  onTextDelta?: (delta: string) => void;
}

export interface ProviderCapabilities {
  tools: boolean;
  structuredOutput: boolean;
  streaming: boolean;
  /** Approximate maximum input tokens for the main model. */
  maxInputTokens: number;
}

export interface AIProvider {
  readonly id: string;
  readonly models: { main: string; light: string };
  readonly capabilities: ProviderCapabilities;
  generate(req: GenerateRequest): Promise<GenerateResult>;
  stream(req: GenerateRequest, handlers: StreamHandlers): Promise<GenerateResult>;
}

export type EmbeddingKind = 'document' | 'query';

export interface EmbeddingProvider {
  readonly id: string;
  readonly model: string;
  readonly dimensions: number;
  /** Max items per request accepted by the provider. */
  readonly batchSize: number;
  embed(texts: string[], kind: EmbeddingKind, titles?: (string | undefined)[]): Promise<{ vectors: number[][]; usage: Usage; latencyMs: number }>;
}

/** Errors raised by adapters, normalised so features never see provider-specific failures. */
export class AIProviderError extends Error {
  constructor(
    public readonly kind: 'not_configured' | 'not_implemented' | 'rate_limited' | 'safety_blocked' | 'invalid_request' | 'auth' | 'unavailable' | 'invalid_output' | 'aborted',
    message: string,
    public readonly provider: string,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'AIProviderError';
  }
}
