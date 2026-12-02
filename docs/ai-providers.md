# AI providers

Features never call a provider directly. They use `src/server/ai/service.ts`:

* `aiGenerate`, `aiStream` — text / tool-calling generation
* `aiStructured` — JSON output validated against a zod schema (one repair round)
* `embedTexts` — embeddings (separate provider setting)

Each call records token usage per teacher and feature in `ai_usage`, and provider errors are mapped
to stable application error codes (`ai_not_configured`, `ai_rate_limited`, `ai_auth_failed`, …).

## Neutral contract (`ai/types.ts`)

* `AIMessage { role: 'user' | 'assistant'; parts: ContentPart[]; providerState? }`
* `ContentPart = text | tool_call {id,name,args} | tool_result {id,name,result,isError}`
* `GenerateRequest { system, messages, tools?, toolChoice?, responseSchema? (JSON Schema draft-07), temperature, maxOutputTokens, thinking?, tier: 'main' | 'light' }`
* `GenerateResult { text, toolCalls, finishReason, usage, message, model, provider }`
* `providerState` carries opaque data that a provider requires to be echoed back verbatim
  (Gemini thought signatures on function calls). Only the adapter that produced it reads it.

## Gemini adapter (`ai/providers/gemini.ts`)

* REST v1beta `generateContent` / `streamGenerateContent?alt=sse`, header `x-goog-api-key`.
* JSON Schema → Gemini schema subset conversion (`toGeminiSchema`): `anyOf[…, null]` → `nullable`,
  `propertyOrdering`, unsupported keys removed.
* Thinking: `thinkingLevel` for Gemini 3 models, `thinkingBudget` for 2.5 models.
* Retries 429/500/503 with the server-provided `retryDelay` or exponential backoff.
* Embeddings: `batchEmbedContents` (≤100 per call), `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY`,
  `outputDimensionality: 768`, vectors re-normalised.
* At startup the configured models are checked (`GET models/{id}`); if missing, the log lists the
  models available to the key.

## Implementing the Claude adapter (`ai/providers/claude.ts`)

The adapter is intentionally not implemented until credentials are available. With
`AI_PROVIDER=claude` the platform reports `ai_provider_not_implemented`. Mapping guide:

| Neutral | Anthropic Messages API |
|---|---|
| `system` | top-level `system` |
| `text` part | `{type:'text', text}` |
| `tool_call` part | assistant `{type:'tool_use', id, name, input: args}` |
| `tool_result` part | user `{type:'tool_result', tool_use_id: id, content: JSON.stringify(result), is_error}` |
| `tools` | `tools: [{name, description, input_schema: parameters}]` (JSON Schema can be used as-is) |
| `toolChoice` | `tool_choice: {type:'auto'|'any'|'none'}` |
| `responseSchema` | use the API's structured-output feature, or a single forced tool whose `input_schema` is the schema |
| `thinking` | extended thinking budget per model capability |
| streaming | SSE `content_block_delta` text deltas, `message_delta` usage |
| `usage` | `input_tokens`, `output_tokens` |
| errors | 429 → `rate_limited`, 401/403 → `auth`, 400 → `invalid_request`, 529/5xx → `unavailable` |

Check the current model IDs and API features against Anthropic's documentation when implementing.
Embeddings stay on `EMBEDDING_PROVIDER` (Anthropic has no embeddings endpoint); switching the
embedding model requires re-processing documents (the model name is stored per chunk).
