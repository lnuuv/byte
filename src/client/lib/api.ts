import { freshToken, supabase } from './supabase';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

type Opts = {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  form?: FormData;
  signal?: AbortSignal;
  /** Long-running work (jobs) needs a token that stays valid for the whole job. */
  longRunning?: boolean;
};

async function parseError(res: Response): Promise<ApiError> {
  try {
    const data = (await res.json()) as { error?: { code?: string; message?: string; details?: unknown } };
    return new ApiError(res.status, data.error?.code ?? 'http_error', data.error?.message ?? res.statusText, data.error?.details);
  } catch {
    return new ApiError(res.status, 'http_error', res.statusText || 'Request failed');
  }
}

export async function request(path: string, opts: Opts = {}): Promise<Response> {
  const exec = async (minMinutes: number) => {
    const token = await freshToken(minMinutes);
    const headers: Record<string, string> = { accept: 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    return fetch(`/api${path}`, {
      method: opts.method ?? (opts.body !== undefined || opts.form ? 'POST' : 'GET'),
      headers,
      body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
      signal: opts.signal,
    });
  };
  let res = await exec(opts.longRunning ? 25 : 2);
  if (res.status === 401) {
    await supabase().auth.refreshSession();
    res = await exec(opts.longRunning ? 25 : 2);
  }
  if (!res.ok) throw await parseError(res);
  return res;
}

export async function api<T>(path: string, opts: Opts = {}): Promise<T> {
  const res = await request(path, opts);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface StreamHandlers {
  onEvent: (event: string, data: unknown) => void;
}

/** POSTs and consumes a Server-Sent Events response. */
export async function streamPost(path: string, body: unknown, handlers: StreamHandlers, signal?: AbortSignal) {
  const res = await request(path, { method: 'POST', body, signal, longRunning: true });
  if (!res.body) throw new ApiError(500, 'no_stream', 'No response stream');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) >= 0) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of raw.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trim());
      }
      if (!data.length) continue;
      try {
        handlers.onEvent(event, JSON.parse(data.join('\n')));
      } catch {
        /* ignore malformed event */
      }
    }
  }
}
