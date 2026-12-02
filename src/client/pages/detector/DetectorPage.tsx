import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, ScanSearch } from 'lucide-react';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useJob } from '../../lib/useJob';
import type { Job } from '../../lib/types';
import { Alert, Badge, Button, Card, Field, Input, Select, Skeleton, Spinner, useToast, cx } from '../../components/ui';
import { JobProgress, PageHeader } from '../../components/app/domain';
import { useMeta } from '../../components/app/AppShell';

export interface DetectionListItem {
  id: string; title: string; source: string; language: string | null; word_count: number; provider: string; status: string;
  classification: string | null; ai_score: number | null; created_at: string; error: string | null;
}

function countWords(text: string) {
  return (text.trim().match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
}
function guessLanguage(text: string): 'ar' | 'en' | 'mixed' | null {
  const ar = text.match(/[ء-ي]/g)?.length ?? 0;
  const en = text.match(/[A-Za-z]/g)?.length ?? 0;
  if (ar + en < 20) return null;
  if (ar / (ar + en) > 0.7) return 'ar';
  if (en / (ar + en) > 0.7) return 'en';
  return 'mixed';
}

export function classTone(c: string | null) {
  return c === 'ai_associated' ? 'danger' : c === 'human_associated' ? 'success' : c === 'mixed' ? 'warning' : 'neutral';
}

export default function DetectorPage() {
  const { t, tCode, fmtDate, fmtNumber, errorMessage } = useI18n();
  const meta = useMeta();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [language, setLanguage] = useState<'' | 'ar' | 'en'>('');
  const [dragOver, setDragOver] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [recordId, setRecordId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const status = meta.data?.detection;
  const words = useMemo(() => countWords(text), [text]);
  const detected = useMemo(() => guessLanguage(text), [text]);
  const history = useQuery({ queryKey: ['detections'], queryFn: () => api<DetectionListItem[]>('/detections') });

  const onDone = useCallback((job: Job) => {
    void qc.invalidateQueries({ queryKey: ['detections'] });
    if (job.status === 'succeeded' && recordId) navigate(`/detector/${recordId}`);
  }, [navigate, qc, recordId]);
  const job = useJob(jobId, onDone);

  const analyze = useMutation({
    mutationFn: () => api<{ id: string; jobId: string }>('/detections', { body: { kind: 'text', title: title.trim() || text.trim().slice(0, 60), text, language: language || null }, longRunning: true }),
    onSuccess: (r) => { setRecordId(r.id); setJobId(r.jobId); },
  });

  const extractFile = async (file: File | undefined) => {
    if (!file) return;
    setExtracting(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await api<{ text: string; filename: string }>('/detection/extract', { form: fd });
      setText(r.text);
      if (!title) setTitle(r.filename.replace(/\.[^.]+$/, ''));
    } catch (e) {
      toast.push('danger', errorMessage(e));
    } finally {
      setExtracting(false);
    }
  };

  const min = status?.minWords ?? 40;
  const reliable = status?.reliableWords ?? 150;
  const tooLong = status ? text.length > status.maxChars : false;
  const running = job && ['queued', 'running'].includes(job.status);

  return (
    <div>
      <PageHeader title={t('det.title')} subtitle={t('det.subtitle')} />
      {status && !status.configured ? <Alert tone="warning" className="mb-5">{t('det.notConfigured')}</Alert> : null}
      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <Card className="p-5">
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (words >= min && !tooLong) analyze.mutate(); }}>
            <div className="grid gap-4 sm:grid-cols-[1fr_200px]">
              <Field label={t('det.titleField')} htmlFor="det-title" optionalLabel={t('common.optional')}>
                <Input id="det-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
              </Field>
              <Field label={t('det.language')} htmlFor="det-lang">
                <Select id="det-lang" value={language} onChange={(e) => setLanguage(e.target.value as '' | 'ar' | 'en')}>
                  <option value="">{t('det.languageAuto')}</option>
                  <option value="ar">العربية</option>
                  <option value="en">English</option>
                </Select>
              </Field>
            </div>
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor="det-text" className="text-[13px] font-medium">{t('det.editorLabel')}</label>
                <Button type="button" variant="ghost" size="sm" icon={<FileUp className="size-4" />} onClick={() => fileInput.current?.click()} loading={extracting}>{t('det.upload')}</Button>
                <input ref={fileInput} type="file" accept=".pdf,.docx,.txt,.md" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => void extractFile(e.target.files?.[0])} />
              </div>
              <div
                className={cx('relative rounded-md', dragOver && 'ring-3 ring-primary/30')}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); void extractFile(e.dataTransfer.files?.[0]); }}
              >
                <textarea
                  id="det-text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={t('det.editorPlaceholder')}
                  dir="auto"
                  className="quote-text min-h-[340px] w-full resize-y rounded-md border border-line-strong bg-surface p-4 text-[15px] text-ink placeholder:text-subtle focus:border-primary focus:outline-none focus:ring-3 focus:ring-primary/20"
                />
                {extracting ? <div className="absolute inset-0 flex items-center justify-center rounded-md bg-surface/80"><Spinner label={t('common.loading')} /></div> : null}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted" aria-live="polite">
                <span className={cx('tabular', words < min && words > 0 && 'text-danger')}>{t('det.words', { count: fmtNumber(words) })}</span>
                <span className={cx('tabular', tooLong && 'text-danger')}>{t('det.chars', { count: fmtNumber(text.length) })}</span>
                {detected && !language ? <span>{t('det.detected', { lang: detected === 'ar' ? 'العربية' : detected === 'en' ? 'English' : 'mixed' })}</span> : null}
                {status ? <span className="ms-auto">{t('det.provider', { provider: status.label })}</span> : null}
              </div>
              <p className="mt-1 text-xs text-subtle">{t('det.minWords', { min, reliable })}</p>
            </div>
            {detected === 'ar' || language === 'ar' ? <Alert tone="info">{t('det.warn.non_english_multilingual_model')}</Alert> : null}
            {analyze.isError ? <Alert tone="danger">{errorMessage(analyze.error)}</Alert> : null}
            <JobProgress job={job} />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-lg text-xs text-muted">{t('det.disclaimer')}</p>
              <Button type="submit" icon={<ScanSearch className="size-4" />} disabled={!status?.configured || words < min || tooLong} loading={analyze.isPending || Boolean(running)}>
                {running ? t('det.analyzing') : t('det.analyze')}
              </Button>
            </div>
          </form>
        </Card>
        <aside>
          <h2 className="mb-2 text-sm font-semibold">{t('det.history')}</h2>
          {history.isLoading ? <Skeleton className="h-48" /> : (history.data ?? []).length === 0 ? <p className="text-sm text-muted">{t('det.historyEmpty')}</p> : (
            <ul className="flex flex-col gap-2">
              {history.data!.map((d) => (
                <li key={d.id}>
                  <Link to={`/detector/${d.id}`} className="block rounded-md border border-line bg-surface p-3 transition-colors hover:border-primary/40">
                    <p className="truncate text-sm font-medium">{d.title}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      {d.status === 'completed' && d.classification ? <Badge tone={classTone(d.classification) as 'neutral'}>{tCode('det.class', d.classification)}</Badge> : <Badge tone={d.status === 'failed' ? 'danger' : 'info'}>{d.status === 'failed' ? t('det.failed') : t('det.analyzing')}</Badge>}
                      <span className="tabular">{t('det.words', { count: fmtNumber(d.word_count) })}</span>
                      {d.source === 'submission' ? <span>· {t('det.fromReport')}</span> : null}
                    </div>
                    <p className="mt-1 text-[11px] text-subtle">{fmtDate(d.created_at)}</p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
