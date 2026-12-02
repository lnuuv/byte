import { Children, isValidElement, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useI18n } from '../../lib/i18n';
import { cx } from '../ui';

/* ───────────── Mind map (radial-ish tree rendered with HTML for perfect RTL text) ───────────── */
export interface MindNode { label: string; children?: MindNode[] }
export interface MindMapData { central: string; branches: MindNode[] }

const BRANCH_COLORS = ['var(--band-pass)', 'var(--band-merit)', 'var(--band-distinction)', 'var(--info)', 'var(--success)', 'var(--danger)', 'var(--warning)'];

export function MindMap({ data }: { data: MindMapData }) {
  return (
    <figure className="my-3 overflow-x-auto rounded-lg border border-line bg-sunken/50 p-4 scroll-thin" aria-label={data.central}>
      <div className="mx-auto mb-4 w-fit rounded-full bg-primary px-5 py-2.5 text-center font-display font-semibold text-on-primary shadow-2">{data.central}</div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data.branches.map((b, i) => (
          <section key={i} className="rounded-md border border-line bg-surface p-3" style={{ borderInlineStartWidth: 4, borderInlineStartColor: BRANCH_COLORS[i % BRANCH_COLORS.length] }}>
            <h4 className="text-sm font-semibold">{b.label}</h4>
            {b.children?.length ? (
              <ul className="mt-2 space-y-1.5 text-sm">
                {b.children.map((c, j) => (
                  <li key={j}>
                    <span className="text-ink">{c.label}</span>
                    {c.children?.length ? (
                      <ul className="ms-3 mt-1 space-y-0.5 border-s border-line ps-2.5 text-[13px] text-muted">
                        {c.children.map((g, k) => <li key={k}>{g.label}</li>)}
                      </ul>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
      </div>
    </figure>
  );
}

/* ───────────── Quiz ───────────── */
export interface QuizItem { question: string; options?: string[]; answer: string; explanation?: string; type?: string; criterion?: string }

export function Quiz({ items }: { items: QuizItem[] }) {
  const { t } = useI18n();
  const [shown, setShown] = useState<Record<number, boolean>>({});
  return (
    <ol className="my-3 space-y-3">
      {items.map((q, i) => (
        <li key={i} className="rounded-md border border-line bg-surface p-3.5">
          <p className="font-medium"><span className="me-1.5 text-muted tabular">{i + 1}.</span>{q.question}</p>
          {q.options?.length ? (
            <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {q.options.map((o, j) => (
                <li key={j} className={cx('rounded-sm border px-2.5 py-1.5 text-sm', shown[i] && o.trim() === q.answer.trim() ? 'border-success bg-success-soft' : 'border-line')}>{o}</li>
              ))}
            </ul>
          ) : null}
          <button type="button" className="mt-2.5 text-[13px] font-medium text-primary hover:underline" aria-expanded={!!shown[i]} onClick={() => setShown((s) => ({ ...s, [i]: !s[i] }))}>
            {shown[i] ? t('mat.hideAnswer') : t('mat.showAnswer')}
          </button>
          {shown[i] ? (
            <div className="mt-2 rounded-sm bg-success-soft px-3 py-2 text-sm">
              <p><span className="font-semibold">{t('mat.answer')}: </span>{q.answer}</p>
              {q.explanation ? <p className="mt-1 text-muted">{q.explanation}</p> : null}
            </div>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/* ───────────── Markdown with citation refs and rich blocks ───────────── */
function withCitationChips(children: ReactNode, onRef?: (ref: string) => void): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child !== 'string') return child;
    const parts = child.split(/(\[K\d+\])/g);
    if (parts.length === 1) return child;
    return parts.map((p, i) => {
      const m = /^\[(K\d+)\]$/.exec(p);
      if (!m) return p;
      return (
        <button key={i} type="button" onClick={() => onRef?.(m[1]!)} className="mx-0.5 inline rounded-xs bg-highlight px-1 align-baseline font-mono text-[11px] font-medium text-ink ltr-run hover:bg-[var(--highlight-strong)]">
          {m[1]}
        </button>
      );
    });
  });
}

export function Markdown({ text, onRef, className }: { text: string; onRef?: (ref: string) => void; className?: string }) {
  const components: Components = {
    p: ({ children }) => <p>{withCitationChips(children, onRef)}</p>,
    li: ({ children }) => <li>{withCitationChips(children, onRef)}</li>,
    td: ({ children }) => <td>{withCitationChips(children, onRef)}</td>,
    a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline">{children}</a>,
    table: ({ children }) => <div className="my-3 overflow-x-auto scroll-thin"><table>{children}</table></div>,
    pre: ({ children }) => {
      const child = Children.toArray(children)[0];
      if (isValidElement<{ className?: string; children?: ReactNode }>(child)) {
        const lang = /language-(\w+)/.exec(child.props.className ?? '')?.[1];
        const raw = String(child.props.children ?? '').trim();
        if (lang === 'mindmap' || lang === 'quiz') {
          try {
            const data = JSON.parse(raw);
            if (lang === 'mindmap' && data?.central && Array.isArray(data.branches)) return <MindMap data={data as MindMapData} />;
            if (lang === 'quiz' && Array.isArray(data)) return <Quiz items={data as QuizItem[]} />;
          } catch { /* fall through to code rendering */ }
        }
      }
      return <pre className="ltr-run my-3 overflow-x-auto rounded-md bg-sunken p-3 text-[13px] scroll-thin">{children}</pre>;
    },
  };
  return (
    <div className={cx('prose-btec', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml>
        {text}
      </ReactMarkdown>
    </div>
  );
}
