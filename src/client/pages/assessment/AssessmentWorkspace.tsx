import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCheck, Clock3, FileText, Lock, MessagesSquare, Play, Printer, RotateCcw, ScanSearch, ShieldAlert, Trash2, Unlock } from 'lucide-react';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useJob, useLatestJob } from '../../lib/useJob';
import type { AssessmentEvent, ChatMessage, Criterion, CriterionResult, CriterionStatus, Evidence, Job, Segment } from '../../lib/types';
import type { MessageKey } from '../../i18n/en';
import { Alert, Badge, Button, Card, ConfirmDialog, Dialog, Field, Select, Skeleton, Tabs, Textarea, useToast, cx } from '../../components/ui';
import { BandBadge, CriterionCode, JobProgress, LocationChip, StatusBadge, StatusDot, VerificationBadge } from '../../components/app/domain';
import { ChatPanel } from '../../components/app/ChatPanel';
import { indicativeGrade } from '../../lib/grading';

interface WorkspaceData {
  id: string;
  status: 'draft' | 'analyzing' | 'ready_for_review' | 'approved' | 'failed';
  summary: string | null;
  ai_model: string | null;
  report_strategy: string | null;
  limitations: string[];
  final_grade: string | null;
  teacher_feedback: string | null;
  approved_at: string | null;
  submissions: {
    id: string; attempt: number;
    students: { display_name: string; student_ref: string | null } | null;
    documents: { id: string; title: string; status: string; status_detail: string | null; error_message: string | null; page_count: number | null; page_source: 'pdf' | 'word_rendered' | 'none'; image_count: number; segment_count: number; language: string | null } | null;
  };
  assignment: { id: string; title: string } | null;
  criteria: Array<Criterion & { result: CriterionResult | null }>;
  events: AssessmentEvent[];
  detections: Array<{ id: string; status: string; classification: string | null; provider: string; created_at: string }>;
}

function highlightQuote(text: string, quote: string | null) {
  if (!quote) return text;
  const parts = quote.split(/\s*(?:\.\.\.|…)\s*/).filter((p) => p.length > 8);
  for (const p of parts) {
    const idx = text.indexOf(p.trim());
    if (idx >= 0) {
      return <>{text.slice(0, idx)}<mark className="mark-evidence-strong text-ink">{text.slice(idx, idx + p.trim().length)}</mark>{text.slice(idx + p.trim().length)}</>;
    }
  }
  return text;
}

function ReportPane({ documentId, focus, pageSource, evidenceSegments }: { documentId: string; focus: { segmentId: number | null; quote: string | null; nonce: number } | null; pageSource: string; evidenceSegments: Set<number> }) {
  const { t } = useI18n();
  const container = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState('');
  const segs = useInfiniteQuery({
    queryKey: ['segments', documentId, 'all'],
    queryFn: ({ pageParam }) => api<Segment[]>(`/documents/${documentId}/segments?from=${pageParam}&limit=500`),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.length === 500 ? last[last.length - 1]!.seq + 1 : undefined),
  });
  useEffect(() => { if (segs.hasNextPage && !segs.isFetchingNextPage) void segs.fetchNextPage(); }, [segs.hasNextPage, segs.isFetchingNextPage, segs]);
  const all = useMemo(() => segs.data?.pages.flat() ?? [], [segs.data]);
  useEffect(() => {
    if (!focus?.segmentId || !all.length) return;
    const el = container.current?.querySelector<HTMLElement>(`[data-seg-id="${focus.segmentId}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focus, all.length]);
  const jump = (p: number) => {
    const el = container.current?.querySelector<HTMLElement>(`[data-page="${p}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  if (segs.isLoading) return <Skeleton className="m-4 h-60" />;
  let lastPage: number | null = null;
  return (
    <div className="flex h-full min-h-0 flex-col">
      {pageSource !== 'none' ? (
        <form className="flex items-center gap-2 border-b border-line px-4 py-2 text-sm" onSubmit={(e) => { e.preventDefault(); if (page) jump(Number(page)); }}>
          <label htmlFor="jump" className="text-muted">{t('as.ws.pageJump')}</label>
          <input id="jump" type="number" min={1} value={page} onChange={(e) => setPage(e.target.value)} className="h-8 w-20 rounded-sm border border-line-strong bg-surface px-2 text-center tabular" />
          <Button type="submit" size="sm" variant="secondary">{t('common.open')}</Button>
          <span className="ms-auto text-xs text-muted">{pageSource === 'pdf' ? t('kb.viewer.pageSourcePdf') : t('kb.viewer.pageSourceWord')}</span>
        </form>
      ) : <p className="border-b border-line px-4 py-2 text-xs text-muted">{t('kb.viewer.pageSourceNone')}</p>}
      <div ref={container} className="min-h-0 flex-1 overflow-y-auto px-3 py-3 scroll-thin" lang="ar">
        {all.map((s) => {
          const pageMarker = s.page_number && s.page_number !== lastPage ? s.page_number : null;
          if (pageMarker) lastPage = pageMarker;
          const isFocus = focus?.segmentId === s.id;
          const isEvidence = evidenceSegments.has(s.id);
          return (
            <div key={s.id}>
              {pageMarker ? <div data-page={pageMarker} className="my-3 flex items-center gap-2 text-[11px] text-subtle"><span className="h-px flex-1 bg-line" /><span className="tabular">{t('common.page')} {pageMarker}</span><span className="h-px flex-1 bg-line" /></div> : null}
              <div data-seg-id={s.id} className={cx('grid grid-cols-[2.8rem_1fr] gap-2 rounded-sm py-0.5 transition-colors', isFocus ? 'bg-highlight status-flash' : isEvidence ? 'bg-highlight/40' : '')}>
                <span className="pt-1 text-end font-mono text-[10px] text-subtle tabular ltr-run">{s.page_number ? `${t('common.paragraph')}${s.para_in_page}` : `${t('common.paragraph')}${s.para_index}`}</span>
                {s.kind === 'image' ? <p className="text-xs text-muted">🖼 {s.text}</p> : (
                  <p className={cx('quote-text text-[14px]', s.kind === 'heading' && 'font-display font-semibold not-italic', s.kind === 'table_row' && 'rounded-xs bg-sunken/60 px-1.5 text-[13px]')}>
                    {isFocus ? highlightQuote(s.text, focus?.quote ?? null) : s.text}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function EvidenceCard({ ev, onShow }: { ev: Evidence; onShow: () => void }) {
  const { t } = useI18n();
  const tone = ev.stance === 'supports' ? 'border-success/40' : ev.stance === 'contradicts' ? 'border-danger/40' : 'border-warning/40';
  return (
    <li className={cx('rounded-md border-s-4 border bg-surface p-3', tone, !ev.verified && 'border-dashed opacity-90')}>
      <blockquote className={cx('quote-text text-[14.5px]', ev.verified ? 'text-ink' : 'text-muted line-through decoration-danger/50')}>
        <span className={ev.verified ? 'mark-evidence' : ''}>{ev.quote}</span>
      </blockquote>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Badge tone={ev.stance === 'supports' ? 'success' : ev.stance === 'contradicts' ? 'danger' : 'warning'}>{t(`stance.${ev.stance}` as MessageKey)}</Badge>
        {ev.verified ? (
          <>
            <LocationChip loc={ev} onClick={onShow} />
            <Badge tone="neutral" icon={<CheckCheck className="size-3" aria-hidden />}>{t('as.ws.verified')}</Badge>
          </>
        ) : <Badge tone="danger" icon={<ShieldAlert className="size-3" aria-hidden />}>{t('as.ws.unverified')}</Badge>}
      </div>
      {ev.explanation ? <p className="mt-2 text-sm leading-relaxed text-muted">{ev.explanation}</p> : null}
    </li>
  );
}

function CriterionDetail({ c, locked, assessmentId, onShow }: { c: WorkspaceData['criteria'][number]; locked: boolean; assessmentId: string; onShow: (ev: Evidence) => void }) {
  const { t, errorMessage, fmtDate } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const r = c.result;
  const [note, setNote] = useState(r?.teacher_note ?? '');
  useEffect(() => setNote(r?.teacher_note ?? ''), [r?.id, r?.teacher_note]);
  const [flash, setFlash] = useState(false);
  const prev = useRef(r?.final_status);
  useEffect(() => {
    if (prev.current && r?.final_status && prev.current !== r.final_status) { setFlash(true); setTimeout(() => setFlash(false), 1000); }
    prev.current = r?.final_status;
  }, [r?.final_status]);
  const update = useMutation({
    mutationFn: (body: { teacherStatus?: CriterionStatus | null; teacherNote?: string | null }) => api(`/assessments/${assessmentId}/results/${r!.id}`, { method: 'PATCH', body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['assessment', assessmentId] }),
    onError: (e) => toast.push('danger', errorMessage(e)),
  });
  return (
    <article className="flex flex-col gap-5" aria-labelledby={`crit-${c.id}`}>
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={`crit-${c.id}`}><CriterionCode code={c.code} className="text-lg" /></h2>
          <BandBadge band={c.band} showLabel />
          <VerificationBadge verification={c.verification} />
        </div>
        <p className="quote-text text-[15.5px]">{c.description}</p>
      </header>

      {!r ? <Alert tone="info">{t('as.ws.notAssessed')}</Alert> : (
        <>
          <Card className={cx('p-4', flash && 'status-flash')}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted">{t('as.ws.aiSuggests')}:</span>
                <StatusBadge status={r.ai_status} />
                {r.ai_confidence ? <span className="text-xs text-muted">{t('as.ws.confidence', { level: t(`confidence.${r.ai_confidence}` as MessageKey) })}</span> : null}
                <span className="text-xs text-subtle">· {t('as.ws.revision', { n: r.revision })} · {fmtDate(r.updated_at)}</span>
              </div>
              {r.teacher_status ? <span className="flex items-center gap-1.5 text-sm"><span className="text-muted">{t('as.ws.teacherSet')}:</span><StatusBadge status={r.teacher_status} /></span> : null}
            </div>
            <fieldset className="mt-4" disabled={locked || update.isPending}>
              <legend className="mb-2 text-[13px] font-semibold">{t('as.ws.yourDecision')}</legend>
              <div className="flex flex-wrap gap-1.5">
                {([null, 'achieved', 'not_achieved', 'needs_review'] as const).map((s) => {
                  const active = (r.teacher_status ?? null) === s;
                  return (
                    <button key={String(s)} type="button" aria-pressed={active}
                      onClick={() => update.mutate({ teacherStatus: s, teacherNote: note || null })}
                      className={cx('rounded-md border px-3 py-1.5 text-[13px] transition-colors disabled:opacity-50', active ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface hover:bg-sunken')}>
                      {s === null ? t('as.ws.useAi') : t(`crit.${s}` as MessageKey)}
                    </button>
                  );
                })}
              </div>
              <div className="mt-3">
                <label htmlFor={`note-${r.id}`} className="mb-1 block text-[13px] font-medium">{t('as.ws.note')}</label>
                <Textarea id={`note-${r.id}`} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('as.ws.notePlaceholder')} rows={2} maxLength={4000} />
                {note !== (r.teacher_note ?? '') ? <Button size="sm" variant="secondary" className="mt-2" loading={update.isPending} onClick={() => update.mutate({ teacherNote: note || null })}>{t('as.ws.saveNote')}</Button> : null}
              </div>
            </fieldset>
          </Card>

          <section><h3 className="mb-1.5 text-sm font-semibold text-muted">{t('as.ws.requirement')}</h3><p className="leading-relaxed">{r.requirement}</p></section>

          {r.requirement_breakdown?.length ? (
            <section>
              <h3 className="mb-2 text-sm font-semibold text-muted">{t('as.ws.breakdown')}</h3>
              <ul className="flex flex-col divide-y divide-line rounded-md border border-line">
                {r.requirement_breakdown.map((b, i) => (
                  <li key={i} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                    <span>{b.element}</span>
                    <Badge tone={b.met === 'yes' ? 'success' : b.met === 'partial' ? 'warning' : 'danger'}>{t(`met.${b.met}` as MessageKey)}</Badge>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section>
            <h3 className="mb-2 text-sm font-semibold text-muted">{t('as.ws.evidence')} <span className="tabular">({r.evidence.length})</span></h3>
            {r.evidence.length === 0 ? <p className="rounded-md bg-sunken px-3 py-2.5 text-sm text-muted">{t('as.ws.noEvidence')}</p> : (
              <ul className="flex flex-col gap-2.5">{r.evidence.map((ev) => <EvidenceCard key={ev.id} ev={ev} onShow={() => onShow(ev)} />)}</ul>
            )}
          </section>

          <section><h3 className="mb-1.5 text-sm font-semibold text-muted">{t('as.ws.reasoning')}</h3><p className="whitespace-pre-line leading-relaxed">{r.reasoning}</p></section>
          {r.missing_elements?.length ? (
            <section><h3 className="mb-1.5 text-sm font-semibold text-muted">{t('as.ws.missing')}</h3><ul className="flex list-disc flex-col gap-1 ps-5 text-sm">{r.missing_elements.map((m, i) => <li key={i}>{m}</li>)}</ul></section>
          ) : null}
          {r.suggested_action ? <Alert tone="info" title={t('as.ws.action')}>{r.suggested_action}</Alert> : null}
        </>
      )}
    </article>
  );
}

function HistoryPane({ events, criteria }: { events: AssessmentEvent[]; criteria: WorkspaceData['criteria'] }) {
  const { t, fmtDate } = useI18n();
  const codeOf = new Map(criteria.filter((c) => c.result).map((c) => [c.result!.id, c.code]));
  if (!events.length) return <p className="p-4 text-sm text-muted">{t('hist.empty')}</p>;
  return (
    <ol className="flex flex-col gap-3 p-4">
      {events.map((e) => (
        <li key={e.id} className="relative border-s-2 border-line ps-4">
          <span className={cx('absolute -start-[5px] top-1.5 size-2 rounded-full', e.actor === 'teacher' ? 'bg-primary' : e.actor === 'ai' ? 'bg-accent' : 'bg-subtle')} aria-hidden />
          <p className="text-sm">
            <span className="font-medium">{t(`actor.${e.actor}` as MessageKey)}</span> · {t(`event.${e.event_type}` as MessageKey)}
            {e.criterion_result_id && codeOf.get(e.criterion_result_id) ? <> · <CriterionCode code={codeOf.get(e.criterion_result_id)!} className="text-xs" /></> : null}
          </p>
          {e.to_status ? <div className="mt-1 flex items-center gap-1.5 text-xs">{e.from_status ? <><StatusBadge status={e.from_status} /><span aria-hidden>→</span></> : null}<StatusBadge status={e.to_status} /></div> : null}
          {e.rationale ? <p className="mt-1 text-xs leading-relaxed text-muted">{e.rationale}</p> : null}
          <p className="mt-0.5 text-[11px] text-subtle">{fmtDate(e.created_at)}</p>
        </li>
      ))}
    </ol>
  );
}

export default function AssessmentWorkspace() {
  const { id } = useParams();
  const { t, tCode, fmtDate, errorMessage } = useI18n();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [selected, setSelected] = useState<string | null>(null);
  const [pane, setPane] = useState<'report' | 'discussion' | 'history'>('report');
  const [focus, setFocus] = useState<{ segmentId: number | null; quote: string | null; nonce: number } | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [approveOpen, setApproveOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [grade, setGrade] = useState('');
  const [feedback, setFeedback] = useState('');
  const [reason, setReason] = useState('');

  const q = useQuery({
    queryKey: ['assessment', id],
    queryFn: () => api<WorkspaceData>(`/assessments/${id}`),
    refetchInterval: (qq) => (qq.state.data && (qq.state.data.status === 'analyzing' || qq.state.data.submissions.documents?.status !== 'ready') ? 3000 : false),
  });
  const discussion = useQuery({
    queryKey: ['discussion', id],
    queryFn: () => api<{ messages: ChatMessage[] }>(`/assessments/${id}/discussion`),
    enabled: pane === 'discussion',
  });
  const latest = useLatestJob(id, q.data?.status === 'analyzing' && !jobId);
  const effectiveJob = jobId ?? (q.data?.status === 'analyzing' && latest.data?.kind === 'assessment' ? latest.data.id : null);
  const onDone = useCallback((job: Job) => {
    void qc.invalidateQueries({ queryKey: ['assessment', id] });
    void qc.invalidateQueries({ queryKey: ['assessments'] });
    if (job.status === 'succeeded') toast.push('success', t('job.done'));
  }, [id, qc, t, toast]);
  const job = useJob(effectiveJob, onDone);

  const run = useMutation({
    mutationFn: () => api<{ jobId: string }>(`/assessments/${id}/run`, { method: 'POST', longRunning: true }),
    onSuccess: (r) => { setJobId(r.jobId); void qc.invalidateQueries({ queryKey: ['assessment', id] }); },
    onError: (e) => toast.push('danger', errorMessage(e)),
  });
  const approve = useMutation({
    mutationFn: () => api(`/assessments/${id}/approve`, { body: { finalGrade: grade, teacherFeedback: feedback || null } }),
    onSuccess: () => { setApproveOpen(false); void qc.invalidateQueries({ queryKey: ['assessment', id] }); toast.push('success', t('as.status.approved')); },
  });
  const reopen = useMutation({
    mutationFn: () => api(`/assessments/${id}/reopen`, { body: { reason } }),
    onSuccess: () => { setReopenOpen(false); setReason(''); void qc.invalidateQueries({ queryKey: ['assessment', id] }); },
  });
  const remove = useMutation({
    mutationFn: () => api(`/submissions/${q.data!.submissions.id}`, { method: 'DELETE' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['assessments'] }); navigate('/assessments'); },
  });
  const detect = useMutation({
    mutationFn: () => api<{ id: string }>('/detections', { body: { kind: 'submission', submissionId: q.data!.submissions.id }, longRunning: true }),
    onSuccess: (r) => navigate(`/detector/${r.id}`),
    onError: (e) => toast.push('danger', errorMessage(e)),
  });

  const data = q.data;
  const criteria = data?.criteria ?? [];
  const current = criteria.find((c) => c.id === selected) ?? criteria[0];
  const evidenceSegments = useMemo(() => new Set(criteria.flatMap((c) => c.result?.evidence.filter((e) => e.verified && e.segment_id).map((e) => e.segment_id!) ?? [])), [criteria]);
  const indicative = indicativeGrade(criteria);
  useEffect(() => { if (approveOpen) { setGrade(indicative ?? data?.final_grade ?? ''); setFeedback(data?.teacher_feedback ?? ''); } }, [approveOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isLoading) return <Skeleton className="h-96" />;
  if (q.isError || !data) return <Alert tone="danger">{errorMessage(q.error)}</Alert>;
  const doc = data.submissions.documents;
  const locked = data.status === 'approved';
  const running = data.status === 'analyzing' || (job && ['queued', 'running'].includes(job.status));
  const hasResults = criteria.some((c) => c.result);
  const unresolved = criteria.filter((c) => c.result?.final_status === 'needs_review').length;
  const counts = {
    achieved: criteria.filter((c) => c.result?.final_status === 'achieved').length,
    notAchieved: criteria.filter((c) => c.result?.final_status === 'not_achieved').length,
    review: unresolved,
  };
  const showEvidence = (ev: Evidence) => { setPane('report'); setFocus({ segmentId: ev.segment_id, quote: ev.quote, nonce: Date.now() }); };

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <p className="mb-1 text-xs text-muted"><Link to="/assessments" className="hover:text-primary">{t('as.title')}</Link> · <Link to={`/assignments/${data.assignment?.id}`} className="hover:text-primary">{data.assignment?.title}</Link></p>
          <h1 className="text-2xl font-semibold">{data.submissions.students?.display_name}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={locked ? 'success' : data.status === 'ready_for_review' ? 'warning' : data.status === 'failed' ? 'danger' : 'neutral'} icon={locked ? <Lock className="size-3" aria-hidden /> : undefined}>{tCode('as.status', data.status)}{data.final_grade ? ` · ${data.final_grade}` : ''}</Badge>
            {hasResults ? <span className="text-muted">{t('as.counts', counts)}</span> : null}
            {locked && data.approved_at ? <span className="text-xs text-muted">{t('as.ws.approved', { date: fmtDate(data.approved_at) })}</span> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!locked ? (
            <Button icon={hasResults ? <RotateCcw className="size-4" /> : <Play className="size-4" />} variant={hasResults ? 'secondary' : 'primary'} onClick={() => run.mutate()} loading={run.isPending || Boolean(running)} disabled={doc?.status !== 'ready'}>
              {hasResults ? t('as.rerun') : t('as.run')}
            </Button>
          ) : null}
          {hasResults && !locked ? <Button icon={<CheckCheck className="size-4" />} onClick={() => setApproveOpen(true)} disabled={Boolean(running) || data.status !== 'ready_for_review'}>{t('as.ws.approve')}</Button> : null}
          {locked ? <Button variant="secondary" icon={<Unlock className="size-4" />} onClick={() => setReopenOpen(true)}>{t('as.ws.reopen')}</Button> : null}
          <Button variant="secondary" size="sm" icon={<ScanSearch className="size-4" />} onClick={() => detect.mutate()} loading={detect.isPending} disabled={doc?.status !== 'ready'}>{t('as.ws.runDetection')}</Button>
          <Link to={`/assessments/${id}/print`} target="_blank" className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-line-strong bg-surface px-3 text-[13px] hover:bg-sunken"><Printer className="size-4" aria-hidden />{t('as.ws.printReport')}</Link>
          <Button variant="ghost" size="sm" aria-label={t('common.delete')} onClick={() => setDeleteOpen(true)}><Trash2 className="size-4" /></Button>
        </div>
      </header>

      {doc && doc.status !== 'ready' ? (doc.status === 'failed' ? <Alert tone="danger">{tCode('err', doc.status_detail, doc.error_message ?? t('status.failed'))}</Alert> : <Alert tone="info">{t('as.reportProcessing')}</Alert>) : null}
      {running || (job && job.status !== 'succeeded') ? <Card className="p-4"><JobProgress job={job} /></Card> : null}
      {!hasResults && !running && doc?.status === 'ready' ? (criteria.length ? <Alert tone="info">{t('as.runHint')}</Alert> : <Alert tone="warning">{t('as.noCriteria')} <Link className="font-medium underline" to={`/assignments/${data.assignment?.id}`}>{data.assignment?.title}</Link></Alert>) : null}
      {data.limitations?.length ? (
        <Alert tone="warning" title={t('as.ws.limitations')}>
          <ul className="mt-1 flex list-disc flex-col gap-0.5 ps-4">{data.limitations.map((l) => <li key={l}>{tCode('as.lim', l)}</li>)}</ul>
        </Alert>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[240px_minmax(0,1fr)_minmax(0,0.95fr)]">
        {/* Criteria rail */}
        <nav aria-label={t('as.ws.criteria')} className="xl:sticky xl:top-20 xl:self-start">
          <h2 className="mb-2 text-xs font-semibold text-muted">{t('as.ws.criteria')}</h2>
          <ul className="flex gap-1.5 overflow-x-auto pb-1 scroll-thin xl:flex-col xl:overflow-visible">
            {criteria.map((c) => {
              const active = current?.id === c.id;
              return (
                <li key={c.id} className="shrink-0">
                  <button type="button" onClick={() => setSelected(c.id)} aria-current={active ? 'true' : undefined}
                    className={cx('flex w-full items-center gap-2.5 rounded-md border px-3 py-2 text-start transition-colors', active ? 'border-primary bg-primary-soft' : 'border-line bg-surface hover:bg-sunken')}>
                    <StatusDot status={c.result?.final_status ?? null} />
                    <CriterionCode code={c.code} />
                    <span className="ms-auto flex items-center gap-1">
                      {c.result?.teacher_status ? <span className="text-[10px] font-semibold text-primary" title={t('as.ws.teacherSet')}>✓</span> : null}
                      <BandBadge band={c.band} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {hasResults ? (
            <Card className="mt-4 hidden p-3 xl:block">
              <p className="text-xs text-muted">{t('as.ws.indicative')}</p>
              <p className="mt-1 font-display text-3xl font-semibold">{indicative ?? '—'}</p>
              <p className="mt-1 text-[11px] leading-snug text-subtle">{t('as.ws.indicativeHint')}</p>
            </Card>
          ) : null}
        </nav>

        {/* Criterion detail */}
        <div className="min-w-0">
          {current ? <CriterionDetail c={current} locked={locked} assessmentId={data.id} onShow={showEvidence} /> : null}
        </div>

        {/* Side panel */}
        <Card className="flex h-[78vh] min-h-[520px] flex-col overflow-hidden p-0 xl:sticky xl:top-20">
          <Tabs label={t('as.ws.report')} value={pane} onChange={setPane} className="px-2" tabs={[
            { id: 'report', label: t('as.ws.report'), icon: <FileText className="size-4" aria-hidden /> },
            { id: 'discussion', label: t('as.ws.discussion'), icon: <MessagesSquare className="size-4" aria-hidden /> },
            { id: 'history', label: t('as.ws.history'), icon: <Clock3 className="size-4" aria-hidden />, count: data.events.length },
          ]} />
          <div className="min-h-0 flex-1" role="tabpanel">
            {pane === 'report' && doc ? (doc.status === 'ready' ? <ReportPane documentId={doc.id} focus={focus} pageSource={doc.page_source} evidenceSegments={evidenceSegments} /> : <p className="p-4 text-sm text-muted">{t('as.reportProcessing')}</p>) : null}
            {pane === 'discussion' ? (
              <div className="flex h-full flex-col p-3">
                {discussion.isLoading ? <Skeleton className="h-40" /> : (
                  <ChatPanel
                    compact
                    endpoint={`/assessments/${id}/discussion/messages`}
                    messages={discussion.data?.messages ?? []}
                    placeholder={t('disc.placeholder')}
                    suggestions={hasResults ? [t('disc.suggest1'), t('disc.suggest2'), t('disc.suggest3')] : []}
                    intro={<div><h3 className="font-semibold">{t('disc.title')}</h3><p className="mt-1 text-sm text-muted">{t('disc.intro')}</p></div>}
                    onTurnDone={({ revisions }) => {
                      void qc.invalidateQueries({ queryKey: ['discussion', id] });
                      if (revisions.length) void qc.invalidateQueries({ queryKey: ['assessment', id] });
                    }}
                  />
                )}
              </div>
            ) : null}
            {pane === 'history' ? <div className="h-full overflow-y-auto scroll-thin"><HistoryPane events={data.events} criteria={criteria} /></div> : null}
          </div>
        </Card>
      </div>

      {data.summary || data.detections.length ? (
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          {data.summary ? <Card className="p-5"><h2 className="mb-2 text-sm font-semibold text-muted">{t('as.ws.summary')}</h2><p className="leading-relaxed">{data.summary}</p><p className="mt-3 text-xs text-subtle">{t('common.aiGenerated')}{data.ai_model ? ` · ${data.ai_model}` : ''}</p></Card> : <div />}
          {data.detections.length ? (
            <Card className="p-5">
              <h2 className="mb-2 text-sm font-semibold text-muted">{t('as.ws.detection')}</h2>
              <Link to={`/detector/${data.detections[0]!.id}`} className="font-medium hover:text-primary">{data.detections[0]!.classification ? tCode('det.class', data.detections[0]!.classification) : tCode('status', data.detections[0]!.status)}</Link>
              <p className="mt-1 text-xs text-muted">{fmtDate(data.detections[0]!.created_at)}</p>
              <p className="mt-2 flex items-start gap-1.5 text-xs text-muted"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />{t('det.warn.detector_not_proof')}</p>
            </Card>
          ) : null}
        </div>
      ) : null}

      <Dialog open={approveOpen} onClose={() => setApproveOpen(false)} title={t('as.ws.approveTitle')} footer={<><Button variant="secondary" onClick={() => setApproveOpen(false)}>{t('common.cancel')}</Button><Button onClick={() => approve.mutate()} loading={approve.isPending} disabled={!grade || unresolved > 0}>{t('as.ws.approve')}</Button></>}>
        <div className="flex flex-col gap-4">
          {unresolved > 0 ? <Alert tone="warning">{t('as.ws.unresolved')}</Alert> : null}
          <p className="text-sm text-muted">{t('as.ws.indicative')}: <span className="font-semibold text-ink">{indicative ?? '—'}</span> — {t('as.ws.indicativeHint')}</p>
          <Field label={t('as.ws.finalGrade')} htmlFor="final-grade" required>
            <Select id="final-grade" value={grade} onChange={(e) => setGrade(e.target.value)}>
              <option value="">—</option>
              {['D', 'M', 'P', 'U', 'N/S'].map((g) => <option key={g} value={g}>{g}</option>)}
            </Select>
          </Field>
          <Field label={t('as.ws.feedback')} htmlFor="feedback" hint={t('as.ws.feedbackHint')}>
            <Textarea id="feedback" value={feedback} onChange={(e) => setFeedback(e.target.value)} rows={5} maxLength={8000} />
          </Field>
          {approve.isError ? <Alert tone="danger">{errorMessage(approve.error)}</Alert> : null}
        </div>
      </Dialog>
      <Dialog open={reopenOpen} onClose={() => setReopenOpen(false)} title={t('as.ws.reopen')} size="sm" footer={<><Button variant="secondary" onClick={() => setReopenOpen(false)}>{t('common.cancel')}</Button><Button onClick={() => reopen.mutate()} loading={reopen.isPending} disabled={reason.trim().length < 3}>{t('as.ws.reopen')}</Button></>}>
        <Field label={t('as.ws.reopenReason')} htmlFor="reopen-reason" required><Textarea id="reopen-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} /></Field>
      </Dialog>
      <ConfirmDialog open={deleteOpen} title={t('common.delete')} body={t('as.ws.deleteConfirm')} confirmLabel={t('common.delete')} danger loading={remove.isPending} onConfirm={() => remove.mutate()} onCancel={() => setDeleteOpen(false)} />
    </div>
  );
}

