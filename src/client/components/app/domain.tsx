import { useCallback, useRef, useState, type ReactNode } from 'react';
import { CircleCheck, CircleX, Eye, FileUp, Loader2, MapPin, ShieldCheck, ShieldQuestion, UserCheck } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import type { Band, Citation, CriterionStatus, Job } from '../../lib/types';
import { Badge, ProgressBar, cx } from '../ui';
import type { MessageKey } from '../../i18n/en';

export function Logo({ className, withText = true }: { className?: string; withText?: boolean }) {
  return (
    <span className={cx('inline-flex items-center gap-2.5', className)}>
      <svg viewBox="0 0 32 32" className="size-8 shrink-0" aria-hidden>
        <rect width="32" height="32" rx="8" fill="var(--primary)" />
        <rect x="7" y="17" width="4.5" height="8" rx="1.4" fill="var(--primary-soft)" />
        <rect x="13.75" y="12" width="4.5" height="13" rx="1.4" fill="var(--primary-soft)" />
        <rect x="20.5" y="7" width="4.5" height="18" rx="1.4" fill="var(--accent)" />
      </svg>
      {withText ? (
        <span className="font-display text-[17px] font-semibold tracking-tight ltr-run">
          BTEC<span className="text-muted"> AI</span>
        </span>
      ) : null}
    </span>
  );
}

const STATUS_META: Record<CriterionStatus, { tone: 'success' | 'danger' | 'warning'; Icon: typeof CircleCheck }> = {
  achieved: { tone: 'success', Icon: CircleCheck },
  not_achieved: { tone: 'danger', Icon: CircleX },
  needs_review: { tone: 'warning', Icon: Eye },
};
export function StatusBadge({ status, className }: { status: CriterionStatus; className?: string }) {
  const { t } = useI18n();
  const { tone, Icon } = STATUS_META[status];
  return <Badge tone={tone} className={className} icon={<Icon className="size-3.5" aria-hidden />}>{t(`crit.${status}` as MessageKey)}</Badge>;
}

export function StatusDot({ status }: { status: CriterionStatus | null }) {
  if (!status) return <span className="inline-block size-2.5 rounded-full border border-line-strong" aria-hidden />;
  const color = status === 'achieved' ? 'bg-success' : status === 'not_achieved' ? 'bg-danger' : 'bg-warning';
  return <span className={cx('inline-block size-2.5 rounded-full', color)} aria-hidden />;
}

const BAND_LETTER: Record<Band, string> = { pass: 'P', merit: 'M', distinction: 'D' };
export function BandBadge({ band, showLabel = false }: { band: Band; showLabel?: boolean }) {
  const { t } = useI18n();
  const color = band === 'pass' ? 'text-band-pass border-band-pass/40' : band === 'merit' ? 'text-band-merit border-band-merit/40' : 'text-band-distinction border-band-distinction/40';
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-sm border px-1.5 py-px font-mono text-[11px] font-medium', color)} title={t(`band.${band}` as MessageKey)}>
      {BAND_LETTER[band]}
      {showLabel ? <span className="font-sans">{t(`band.${band}` as MessageKey)}</span> : <span className="sr-only">{t(`band.${band}` as MessageKey)}</span>}
    </span>
  );
}

export function CriterionCode({ code, className }: { code: string; className?: string }) {
  return <span className={cx('font-mono text-[13px] font-medium ltr-run', className)}>{code}</span>;
}

export function VerificationBadge({ verification }: { verification: 'unverified' | 'teacher_confirmed' | 'official_verified' }) {
  const { t } = useI18n();
  if (verification === 'official_verified') return <Badge tone="success" icon={<ShieldCheck className="size-3.5" aria-hidden />}>{t('crit.verification.official_verified')}</Badge>;
  if (verification === 'teacher_confirmed') return <Badge tone="info" icon={<UserCheck className="size-3.5" aria-hidden />}>{t('crit.verification.teacher_confirmed')}</Badge>;
  return <Badge tone="warning" icon={<ShieldQuestion className="size-3.5" aria-hidden />}>{t('crit.verification.unverified')}</Badge>;
}

export function AuthorityBadge({ authority }: { authority: string }) {
  const { t, tCode } = useI18n();
  const tone = authority === 'official' ? 'primary' : authority === 'student' ? 'warning' : authority === 'historical' ? 'neutral' : 'info';
  return <Badge tone={tone} title={t('kb.col.authority')}>{tCode('authority', authority)}</Badge>;
}

export function DocStatusBadge({ status, detail }: { status: string; detail?: string | null }) {
  const { t, tCode } = useI18n();
  if (status === 'ready') return <Badge tone={detail === 'keyword_only' ? 'warning' : 'success'}>{detail === 'keyword_only' ? t('status.keyword_only') : t('status.ready')}</Badge>;
  if (status === 'failed') return <Badge tone="danger">{t('status.failed')}</Badge>;
  return <Badge tone="info" icon={<Loader2 className="size-3 animate-spin" aria-hidden />}>{tCode('status', status)}</Badge>;
}

/** "p.12 ¶3" for paged documents, "¶45" otherwise — numbers always rendered LTR. */
export function locationLabel(t: (k: MessageKey) => string, loc: { page_number?: number | null; page_end?: number | null; para_in_page?: number | null; para_index?: number | null }) {
  if (loc.page_number) {
    const pages = loc.page_end && loc.page_end !== loc.page_number ? `${loc.page_number}–${loc.page_end}` : `${loc.page_number}`;
    return `${t('common.page')} ${pages}${loc.para_in_page ? ` · ${t('common.paragraph')}${loc.para_in_page}` : ''}`;
  }
  return loc.para_index ? `${t('common.paragraph')}${loc.para_index}` : '—';
}

export function LocationChip({ loc, onClick }: { loc: Parameters<typeof locationLabel>[1]; onClick?: () => void }) {
  const { t } = useI18n();
  const content = (
    <>
      <MapPin className="size-3" aria-hidden />
      <span className="tabular">{locationLabel(t, loc)}</span>
    </>
  );
  const cls = 'inline-flex items-center gap-1 rounded-sm bg-sunken px-1.5 py-0.5 text-xs text-muted';
  return onClick ? (
    <button type="button" onClick={onClick} className={cx(cls, 'transition-colors hover:bg-primary-soft hover:text-primary')} title={t('as.ws.showInReport')}>{content}</button>
  ) : (
    <span className={cls}>{content}</span>
  );
}

export function PageHeader({ title, subtitle, actions, eyebrow }: { title: string; subtitle?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow ? <div className="mb-1.5 text-xs text-muted">{eyebrow}</div> : null}
        <h1 className="text-2xl font-semibold sm:text-[28px]">{title}</h1>
        {subtitle ? <p className="mt-1.5 max-w-2xl text-sm text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/** Drag-and-drop or click-to-choose file input (keyboard accessible). */
export function FileDrop({ file, onFile, accept = '.pdf,.docx,.txt,.md', label, maxMb }: {
  file: File | null; onFile: (f: File | null) => void; accept?: string; label: string; maxMb: number;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const take = useCallback((f: File | undefined | null) => {
    if (!f) return;
    if (f.size > maxMb * 1024 * 1024) {
      setError(t('err.file_too_large'));
      return;
    }
    setError(null);
    onFile(f);
  }, [maxMb, onFile, t]);
  return (
    <div>
      <span className="mb-1.5 block text-[13px] font-medium">{label}</span>
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files?.[0]); }}
        className={cx(
          'flex w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-7 text-center transition-colors',
          over ? 'border-primary bg-primary-soft' : 'border-line-strong bg-sunken/60 hover:border-primary/60',
        )}
      >
        <FileUp className={cx('size-6', over ? 'text-primary' : 'text-muted')} aria-hidden />
        {file ? (
          <span className="text-sm font-medium text-ink"><span className="ltr-run">{file.name}</span> <span className="text-muted tabular">· {(file.size / 1048576).toFixed(1)} MB</span></span>
        ) : (
          <span className="text-sm text-muted">{over ? t('kb.dropActive') : t('kb.drop')}</span>
        )}
      </button>
      <input ref={input} type="file" accept={accept} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => take(e.target.files?.[0])} />
      {error ? <p className="mt-1 text-xs text-danger" role="alert">{error}</p> : null}
    </div>
  );
}

/** Inline progress for a background job, with honest failure/interruption states. */
export function JobProgress({ job, compact }: { job: Job | null; compact?: boolean }) {
  const { t, tCode } = useI18n();
  if (!job) return null;
  const stageKey = (job.stage ?? '').split(':')[0] ?? '';
  const stageDetail = (job.stage ?? '').split(':')[1];
  const label = `${tCode('job', stageKey, t('chat.thinking'))}${stageDetail ? ` · ${stageDetail}` : ''}`;
  if (job.status === 'failed') {
    return <p className="text-sm text-danger" role="alert">{tCode('err', job.error?.code, job.error?.message ?? t('job.failed'))}</p>;
  }
  if (job.status === 'interrupted') return <p className="text-sm text-warning" role="alert">{t('job.interrupted')}</p>;
  if (job.status === 'succeeded') return compact ? null : <p className="text-sm text-success">{t('job.done')}</p>;
  return (
    <div className={compact ? 'w-40' : 'w-full'} aria-live="polite">
      <ProgressBar value={Math.max(job.progress, 3)} label={label} />
    </div>
  );
}

export function CitationList({ citations, onOpen }: { citations: Citation[]; onOpen?: (c: Citation) => void }) {
  const { t } = useI18n();
  if (!citations.length) return null;
  return (
    <ol className="mt-3 flex flex-col gap-1.5">
      {citations.map((c) => (
        <li key={c.ref} id={`cite-${c.ref}`} className="flex items-start gap-2 rounded-md bg-sunken px-2.5 py-2 text-xs">
          <span className="mt-px rounded-xs bg-highlight px-1 font-mono font-medium text-ink ltr-run">{c.ref}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" className="truncate font-medium text-ink hover:underline" onClick={() => onOpen?.(c)} disabled={!onOpen}>{c.documentTitle}</button>
              {c.pageStart ? <span className="text-muted tabular">{t('common.page')} {c.pageStart}{c.pageEnd && c.pageEnd !== c.pageStart ? `–${c.pageEnd}` : ''}</span> : null}
              <AuthorityBadge authority={c.authority} />
            </div>
            {c.heading ? <p className="mt-0.5 truncate text-muted">{c.heading}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}
