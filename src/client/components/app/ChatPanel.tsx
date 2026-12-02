import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { ArrowUp, Bot, CircleCheck, CircleX, Loader2, Square } from 'lucide-react';
import { streamPost } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import type { ChatMessage, Citation } from '../../lib/types';
import type { MessageKey } from '../../i18n/en';
import { Alert, cx } from '../ui';
import { CitationList } from './domain';
import { Markdown } from './rich';

interface ToolStep { name: string; label: string; status: 'start' | 'done' | 'error' }
interface Revision { code: string; from: string | null; to: string }

export function ChatPanel({
  messages, endpoint, placeholder, suggestions, intro, onTurnDone, onCitation, header, compact,
}: {
  messages: ChatMessage[];
  endpoint: string;
  placeholder: string;
  suggestions?: string[];
  intro?: ReactNode;
  onTurnDone?: (info: { revisions: Revision[] }) => void;
  onCitation?: (c: Citation) => void;
  header?: ReactNode;
  compact?: boolean;
}) {
  const { t, tCode, errorMessage } = useI18n();
  const [local, setLocal] = useState<ChatMessage[]>(messages);
  const [draft, setDraft] = useState('');
  const [streaming, setStreaming] = useState<{ text: string; tools: ToolStep[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  const serverKey = messages.map((m) => m.id).join('|');
  useEffect(() => setLocal(messages), [serverKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [local, streaming?.text, streaming?.tools.length]);

  const send = async (content: string) => {
    const text = content.trim();
    if (!text || streaming) return;
    setError(null);
    setRevisions([]);
    setDraft('');
    const userMsg: ChatMessage = { id: `local-${Date.now()}`, role: 'user', content: text, citations: [], created_at: new Date().toISOString() };
    setLocal((l) => [...l, userMsg]);
    setStreaming({ text: '', tools: [] });
    const controller = new AbortController();
    abort.current = controller;
    let acc = '';
    let doneInfo: { messageId?: string; citations?: Citation[]; revisions?: Revision[] } | null = null;
    try {
      await streamPost(endpoint, { content: text }, {
        onEvent: (event, data) => {
          const d = data as Record<string, unknown>;
          if (event === 'delta') {
            acc += String(d.text ?? '');
            setStreaming((s) => (s ? { ...s, text: acc } : s));
          } else if (event === 'tool') {
            const step = { name: String(d.name), label: String(d.label), status: d.status as ToolStep['status'] };
            setStreaming((s) => {
              if (!s) return s;
              const tools = [...s.tools];
              const idx = tools.findIndex((x) => x.name === step.name && x.status === 'start');
              if (step.status !== 'start' && idx >= 0) tools[idx] = step;
              else tools.push(step);
              return { ...s, tools };
            });
          } else if (event === 'done') {
            doneInfo = d as typeof doneInfo;
          } else if (event === 'error') {
            setError(tCode('err', String(d.code ?? ''), String(d.message ?? t('chat.error'))));
          }
        },
      }, controller.signal);
      const info = doneInfo as { messageId?: string; citations?: Citation[]; revisions?: Revision[] } | null;
      if (info) {
        setLocal((l) => [...l, { id: info.messageId ?? `a-${Date.now()}`, role: 'assistant', content: acc, citations: info.citations ?? [], created_at: new Date().toISOString() }]);
        setRevisions(info.revisions ?? []);
        onTurnDone?.({ revisions: info.revisions ?? [] });
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') setError(errorMessage(err));
      else if (acc) setLocal((l) => [...l, { id: `a-${Date.now()}`, role: 'assistant', content: acc, citations: [], created_at: new Date().toISOString() }]);
    } finally {
      setStreaming(null);
      abort.current = null;
      textarea.current?.focus();
    }
  };

  return (
    <div className={cx('flex min-h-0 flex-col', compact ? 'h-full' : 'h-[calc(100dvh-14rem)] min-h-[420px]')}>
      {header}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-1 py-3 scroll-thin" aria-live="polite" aria-busy={Boolean(streaming)}>
        {local.length === 0 && !streaming ? (
          <div className="px-2 py-4">
            {intro}
            {suggestions?.length ? (
              <div className="mt-4 flex flex-col gap-2">
                {suggestions.map((s) => (
                  <button key={s} type="button" onClick={() => void send(s)} className="rounded-md border border-line bg-surface px-3 py-2 text-start text-sm text-ink transition-colors hover:border-primary/50 hover:bg-primary-soft">
                    {s}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        <ul className="flex flex-col gap-4">
          <AnimatePresence initial={false}>
            {local.map((msg) => (
              <m.li key={msg.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}>
                <MessageBubble msg={msg} onCitation={onCitation} />
              </m.li>
            ))}
          </AnimatePresence>
          {streaming ? (
            <li>
              <div className="flex gap-2.5">
                <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary" aria-hidden><Bot className="size-4" /></span>
                <div className="min-w-0 flex-1">
                  {streaming.tools.length ? (
                    <ul className="mb-2 flex flex-wrap gap-1.5">
                      {streaming.tools.map((tool, i) => (
                        <li key={i} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs text-muted">
                          {tool.status === 'start' ? <Loader2 className="size-3 animate-spin" aria-hidden /> : tool.status === 'done' ? <CircleCheck className="size-3 text-success" aria-hidden /> : <CircleX className="size-3 text-danger" aria-hidden />}
                          {t(`chat.tool.${tool.label}` as MessageKey)}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {streaming.text ? (
                    <div className="caret"><Markdown text={streaming.text} /></div>
                  ) : (
                    <p className="text-sm text-muted">{t('chat.thinking')}</p>
                  )}
                </div>
              </div>
            </li>
          ) : null}
        </ul>
        {revisions.length ? (
          <div className="mt-3 rounded-md border border-accent/60 bg-highlight px-3 py-2 text-sm" role="status">
            {revisions.map((r, i) => (
              <p key={i} className="font-medium">
                {t('disc.revised', { code: r.code, from: r.from ? t(`crit.${r.from}` as MessageKey) : '—', to: t(`crit.${r.to}` as MessageKey) })}
              </p>
            ))}
          </div>
        ) : null}
        {error ? <Alert tone="danger" className="mt-3">{error}</Alert> : null}
      </div>

      <form
        className="mt-2 flex items-end gap-2 rounded-lg border border-line-strong bg-surface p-2 shadow-1 focus-within:border-primary focus-within:ring-3 focus-within:ring-primary/15"
        onSubmit={(e) => { e.preventDefault(); void send(draft); }}
      >
        <label className="sr-only" htmlFor={`chat-input-${endpoint}`}>{placeholder}</label>
        <textarea
          id={`chat-input-${endpoint}`}
          ref={textarea}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(draft);
            }
          }}
          rows={Math.min(6, Math.max(1, draft.split('\n').length))}
          placeholder={placeholder}
          className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-sm text-ink placeholder:text-subtle focus:outline-none"
          maxLength={12000}
        />
        {streaming ? (
          <button type="button" onClick={() => abort.current?.abort()} className="flex size-10 shrink-0 items-center justify-center rounded-md bg-sunken text-ink hover:bg-line" aria-label={t('chat.stop')}>
            <Square className="size-4" />
          </button>
        ) : (
          <button type="submit" disabled={!draft.trim()} className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary text-on-primary transition-opacity disabled:opacity-40" aria-label={t('chat.send')}>
            <ArrowUp className="size-4" />
          </button>
        )}
      </form>
    </div>
  );
}

function MessageBubble({ msg, onCitation }: { msg: ChatMessage; onCitation?: (c: Citation) => void }) {
  const { t } = useI18n();
  if (msg.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-lg rounded-se-sm bg-primary px-3.5 py-2.5 text-sm text-on-primary">{msg.content}</div>
      </div>
    );
  }
  const scrollTo = (ref: string) => {
    const c = msg.citations.find((x) => x.ref === ref);
    if (c && onCitation) onCitation(c);
    document.getElementById(`cite-${msg.id}-${ref}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  return (
    <div className="flex gap-2.5">
      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary" aria-hidden><Bot className="size-4" /></span>
      <div className="min-w-0 flex-1">
        <Markdown text={msg.content} onRef={scrollTo} />
        {msg.citations?.length ? (
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer text-xs font-medium text-muted hover:text-ink">{t('chat.sources')} ({msg.citations.length})</summary>
            <CitationList citations={msg.citations.map((c) => ({ ...c, ref: c.ref }))} onOpen={onCitation} />
          </details>
        ) : null}
      </div>
    </div>
  );
}
