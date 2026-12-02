import { aiStream, type AIContext } from './service.js';
import type { AIMessage, ContentPart, GenerateResult, ToolDefinition } from './types.js';
import { AppError } from '../http/errors.js';
import { logger } from '../logger.js';

/**
 * Minimal, provider-neutral tool-using agent loop with streaming. Tools are plain async
 * functions; their results are returned to the model as data. The loop is bounded.
 */
export interface AgentTool {
  definition: ToolDefinition;
  run(args: Record<string, unknown>): Promise<unknown>;
}

export type AgentEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool_start'; name: string; args: Record<string, unknown> }
  | { type: 'tool_end'; name: string; ok: boolean };

export interface AgentRunResult {
  text: string;
  toolTrace: Array<{ name: string; args: Record<string, unknown>; ok: boolean; summary?: string }>;
  model: string | null;
  usage: { inputTokens: number; outputTokens: number };
}

export async function runAgent(opts: {
  ctx: AIContext;
  system: string;
  history: AIMessage[];
  userText: string;
  tools: AgentTool[];
  maxSteps?: number;
  onEvent: (e: AgentEvent) => void;
  signal?: AbortSignal;
}): Promise<AgentRunResult> {
  const messages: AIMessage[] = [...opts.history, { role: 'user', parts: [{ type: 'text', text: opts.userText }] }];
  const toolsByName = new Map(opts.tools.map((t) => [t.definition.name, t]));
  const trace: AgentRunResult['toolTrace'] = [];
  let text = '';
  let last: GenerateResult | null = null;
  const usage = { inputTokens: 0, outputTokens: 0 };
  const maxSteps = opts.maxSteps ?? 8;

  for (let step = 0; step < maxSteps; step++) {
    const isLast = step === maxSteps - 1;
    last = await aiStream(
      opts.ctx,
      {
        system: opts.system,
        messages,
        tools: opts.tools.map((t) => t.definition),
        toolChoice: isLast ? 'none' : 'auto',
        temperature: 0.3,
        maxOutputTokens: 8000,
        signal: opts.signal,
      },
      { onTextDelta: (d) => { text += d; opts.onEvent({ type: 'delta', text: d }); } },
    );
    usage.inputTokens += last.usage.inputTokens ?? 0;
    usage.outputTokens += last.usage.outputTokens ?? 0;
    messages.push(last.message);
    if (!last.toolCalls.length) break;

    const results: ContentPart[] = [];
    for (const call of last.toolCalls) {
      const tool = toolsByName.get(call.name);
      opts.onEvent({ type: 'tool_start', name: call.name, args: call.args });
      let ok = true;
      let result: unknown;
      if (!tool) {
        ok = false;
        result = { error: `Unknown tool ${call.name}` };
      } else {
        try {
          result = await tool.run(call.args ?? {});
        } catch (err) {
          ok = false;
          const message = err instanceof AppError ? err.message : 'The tool failed.';
          if (!(err instanceof AppError)) logger.error({ err, tool: call.name }, 'agent tool failed');
          result = { error: message };
        }
      }
      opts.onEvent({ type: 'tool_end', name: call.name, ok });
      trace.push({ name: call.name, args: call.args, ok });
      results.push({ type: 'tool_result', id: call.id, name: call.name, result: result ?? { ok: true }, isError: !ok });
    }
    messages.push({ role: 'user', parts: results });
    if (text && !text.endsWith('\n')) {
      text += '\n\n';
      opts.onEvent({ type: 'delta', text: '\n\n' });
    }
  }
  if (!text.trim()) {
    text = '…';
  }
  return { text: text.trim(), toolTrace: trace, model: last?.model ?? null, usage };
}

/** Converts stored conversation messages into model history (text only; tools are re-run as needed). */
export function historyFromMessages(rows: Array<{ role: string; content: string }>, maxMessages = 20, maxChars = 60_000): AIMessage[] {
  const picked: AIMessage[] = [];
  let chars = 0;
  for (const r of [...rows].reverse()) {
    if (r.role !== 'user' && r.role !== 'assistant') continue;
    if (picked.length >= maxMessages || chars + r.content.length > maxChars) break;
    chars += r.content.length;
    picked.unshift({ role: r.role === 'user' ? 'user' : 'assistant', parts: [{ type: 'text', text: r.content }] });
  }
  // Model histories must start with a user turn.
  while (picked.length && picked[0]!.role !== 'user') picked.shift();
  return picked;
}
