import { AIProviderError, type AIProvider, type GenerateRequest, type GenerateResult } from '../types.js';

/**
 * Anthropic Claude adapter — intentionally NOT implemented yet.
 *
 * The platform is provider-independent: selecting AI_PROVIDER=claude routes every feature here,
 * and this adapter reports itself as unavailable instead of pretending to work. To implement it,
 * translate the neutral types in ../types.ts to the Anthropic Messages API (see
 * docs/ai-providers.md for the exact mapping: system prompt, tool_use/tool_result blocks,
 * structured output, streaming events, usage, error kinds). Embeddings stay on a separate
 * EMBEDDING_PROVIDER because Anthropic does not offer an embeddings endpoint.
 */
export class ClaudeProvider implements AIProvider {
  readonly id = 'claude';
  readonly models: { main: string; light: string };
  readonly capabilities = { tools: true, structuredOutput: true, streaming: true, maxInputTokens: 200_000 };

  constructor(model: string | undefined) {
    this.models = { main: model ?? 'unset', light: model ?? 'unset' };
  }

  private notImplemented(): AIProviderError {
    return new AIProviderError(
      'not_implemented',
      'The Claude provider adapter has not been implemented yet. Set AI_PROVIDER=gemini, or implement src/server/ai/providers/claude.ts (see docs/ai-providers.md).',
      this.id,
    );
  }

  generate(_req: GenerateRequest): Promise<GenerateResult> {
    return Promise.reject(this.notImplemented());
  }

  stream(_req: GenerateRequest): Promise<GenerateResult> {
    return Promise.reject(this.notImplemented());
  }
}
