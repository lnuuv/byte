import { useCallback, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, ClipboardCheck, GraduationCap, Plus, ShieldCheck, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useJob, useLatestJob } from '../../lib/useJob';
import type { Citation, Criterion, Job } from '../../lib/types';
import type { MessageKey } from '../../i18n/en';
import { Alert, Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, Field, Input, Select, Skeleton, Tabs, Textarea, useToast, cx } from '../../components/ui';
import { BandBadge, CitationList, CriterionCode, DocStatusBadge, JobProgress, PageHeader, VerificationBadge } from '../../components/app/domain';
import { unitLabel } from '../knowledge/KnowledgePage';

interface Analysis {
  title: string; unit: string; scenario_overview: string; main_purpose: string;
  learning_aims: Array<{ code: string; description: string }>;
  tasks: Array<{ title: string; summary: string; criteria: string[] }>;
  pass_requirements: string; merit_requirements: string; distinction_requirements: string;
  important_concepts: Array<{ concept: string; explanation: string; refs: string[] }>;
  required_evidence: string[]; common_misunderstandings: string[];
  dependencies: Array<{ from: string; to: string; explanation: string }>;
  teaching_difficulties: string[]; information_gaps: string[]; retrieval_mode?: string;
}
interface AssignmentDetail {
  id: string; title: string; status: 'draft' | 'analyzing' | 'analyzed' | 'failed'; unit_id: string | null;
  units: { unit_number: number; title_en: string | null; title_ar: string | null } | null;
  brief: { id: string; title: string; status: string; status_detail: string | null; original_filename: string } | null;
  analysis: Analysis | null; analysis_model: string | null; analysis_sources: Citation[]; analyzed_at: string | null;
  criteria: Criterion[];
  materials: Array<{ id: string; kind: string; title: string; created_at: string; criterion_id: string | null }>;
  submissions: Array<{ id: string; attempt: number; created_at: string; students: { display_name: string } | null; assessments: Array<{ id: string; status: string; final_grade: string | null }> | { id: string; status: string; final_grade: string | null } | null }>;
}

const MATERIAL_KINDS = ['lesson_plan', 'explanation', 'practical_examples', 'mind_map', 'classroom_activity', 'discussion_questions', 'quiz', 'revision', 'presentation_outline', 'criterion_guidance'] as const;

function List({ items }: { items: string[] }) {
  if (!items?.length) return <p className="text-sm text-muted">—</p>;
  return <ul className="flex list-disc flex-col gap-1 ps-5 text-sm leading-relaxed">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>;
}
function Block({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <Card className={cx('p-5', className)}>
      <h3 className="mb-2.5 text-sm font-semibold text-muted">{title}</h3>
      {children}
    </Card>
  );
}

function Overview({ a }: { a: AssignmentDetail }) {
  const { t, fmtDate } = useI18n();
  const an = a.analysis!;
  return (
    <div className="flex flex-col gap-5">
      <Card className="p-5">
        <h3 className="mb-2 text-sm font-semibold text-muted">{t('asg.scenario')}</h3>
        <p className="leading-relaxed">{an.scenario_overview}</p>
        <h3 className="mb-1.5 mt-4 text-sm font-semibold text-muted">{t('asg.purpose')}</h3>
        <p className="leading-relaxed">{an.main_purpose}</p>
        <p className="mt-4 text-xs text-subtle">{t('common.aiGenerated')} · {a.analysis_model} · {fmtDate(a.analyzed_at)}</p>
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        {(['pass', 'merit', 'distinction'] as const).map((b) => (
          <Card key={b} className="p-5">
            <div className="mb-2 flex items-center gap-2"><BandBadge band={b} /><h3 className="text-sm font-semibold">{t(`asg.bandReq.${b}` as MessageKey)}</h3></div>
            <p className="text-sm leading-relaxed">{an[`${b}_requirements` as const]}</p>
          </Card>
        ))}
      </div>
      <Block title={t('asg.tasks')}>
        <ol className="flex flex-col gap-3">
          {an.tasks.map((task, i) => (
            <li key={i} className="rounded-md bg-sunken/60 p-3">
              <p className="font-medium">{task.title}</p>
              <p className="mt-1 text-sm leading-relaxed text-muted">{task.summary}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">{task.criteria.map((c) => <Badge key={c}><CriterionCode code={c} className="text-[11px]" /></Badge>)}</div>
            </li>
          ))}
        </ol>
      </Block>
      <div className="grid gap-4 lg:grid-cols-2">
        <Block title={t('asg.concepts')}>
          <dl className="flex flex-col gap-3 text-sm">
            {an.important_concepts.map((c, i) => (
              <div key={i}>
                <dt className="font-medium">{c.concept} {c.refs.map((r) => <span key={r} className="ms-1 rounded-xs bg-highlight px-1 font-mono text-[11px] ltr-run">{r}</span>)}</dt>
                <dd className="mt-0.5 leading-relaxed text-muted">{c.explanation}</dd>
              </div>
            ))}
          </dl>
        </Block>
        <Block title={t('asg.evidence')}><List items={an.required_evidence} /></Block>
        <Block title={t('asg.misunderstandings')}><List items={an.common_misunderstandings} /></Block>
        <Block title={t('asg.difficulties')}><List items={an.teaching_difficulties} /></Block>
        <Block title={t('asg.dependencies')}>
          <ul className="flex flex-col gap-2 text-sm">
            {an.dependencies.map((d, i) => <li key={i}><CriterionCode code={d.from} /> → <CriterionCode code={d.to} /><span className="block text-muted">{d.explanation}</span></li>)}
          </ul>
        </Block>
        <Block title={t('asg.gaps')}><List items={an.information_gaps} /></Block>
      </div>
      <Block title={t('asg.sources')}>
        {an.retrieval_mode === 'keyword' ? <p className="mb-2 text-xs text-warning">{t('asg.retrievalKeyword')}</p> : null}
        {a.analysis_sources.length ? <CitationList citations={a.analysis_sources} /> : <p className="text-sm text-muted">{t('asg.noSources')}</p>}
      </Block>
    </div>
  );
}

function CriterionCard({ c, assignmentId }: { c: Criterion; assignmentId: string }) {
  const { t, tCode, errorMessage } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => api(`/criteria/${c.id}`, { method: 'PATCH', body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['assignment', assignmentId] }),
    onError: (e) => toast.push('danger', errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: () => api(`/criteria/${c.id}`, { method: 'DELETE' }),
    onSuccess: () => { setConfirm(false); void qc.invalidateQueries({ queryKey: ['assignment', assignmentId] }); },
  });
  const e = c.explanation;
  return (
    <Card as="article" className="p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <CriterionCode code={c.code} className="text-[15px]" />
          <BandBadge band={c.band} showLabel />
          <VerificationBadge verification={c.verification} />
          <Badge>{tCode('crit.origin', c.origin)}</Badge>
        </div>
        <div className="flex items-center gap-1.5">
          {c.verification !== 'official_verified' ? (
            <Button size="sm" variant="subtle" icon={<ShieldCheck className="size-3.5" />} loading={patch.isPending} onClick={() => patch.mutate({ verification: 'official_verified' })}>{t('asg.crit.markVerified')}</Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => patch.mutate({ verification: 'unverified' })}>{t('crit.verification.unverified')}</Button>
          )}
          <Button size="sm" variant="ghost" aria-label={t('common.delete')} onClick={() => setConfirm(true)}><Trash2 className="size-3.5" /></Button>
        </div>
      </header>
      <p className="quote-text mt-3 text-[15px]">{c.description}</p>
      {c.source_location ? <p className="mt-1 text-xs text-subtle">{t('asg.crit.source', { location: c.source_location })}</p> : null}
      {e ? (
        <div className="mt-4 grid gap-4 border-t border-line pt-4 lg:grid-cols-2">
          <div className="lg:col-span-2">
            <h4 className="text-xs font-semibold text-muted">{t('asg.crit.verb')}: <span className="text-ink">{e.command_verb}</span></h4>
            <p className="mt-1 text-sm leading-relaxed text-muted">{e.command_verb_meaning}</p>
          </div>
          <div className="lg:col-span-2 rounded-md bg-primary-soft/60 p-3">
            <h4 className="text-xs font-semibold text-primary">{t('asg.crit.requires')}</h4>
            <p className="mt-1 text-sm leading-relaxed">{e.what_it_requires}</p>
          </div>
          <div><h4 className="mb-1.5 text-xs font-semibold text-muted">{t('asg.crit.demonstrate')}</h4><List items={e.what_student_must_demonstrate} /></div>
          <div><h4 className="mb-1.5 text-xs font-semibold text-muted">{t('asg.crit.evidence')}</h4><List items={e.satisfying_evidence} /></div>
          <div className="lg:col-span-2"><h4 className="mb-1.5 text-xs font-semibold text-muted">{t('asg.crit.band')}</h4><p className="text-sm leading-relaxed">{e.band_difference}</p></div>
          <div><h4 className="mb-1.5 text-xs font-semibold text-muted">{t('asg.crit.focus')}</h4><List items={e.teaching_focus} /></div>
          <div><h4 className="mb-1.5 text-xs font-semibold text-muted">{t('asg.crit.mistakes')}</h4><List items={e.common_mistakes} /></div>
          {e.related_knowledge?.length ? (
            <div className="lg:col-span-2"><h4 className="mb-1.5 text-xs font-semibold text-muted">{t('asg.crit.related')}</h4>
              <ul className="flex flex-col gap-1 text-sm">{e.related_knowledge.map((r, i) => <li key={i}><span className="me-1.5 rounded-xs bg-highlight px-1 font-mono text-[11px] ltr-run">{r.ref}</span>{r.why}</li>)}</ul>
            </div>
          ) : null}
        </div>
      ) : <p className="mt-3 text-sm text-muted">{t('asg.crit.noExplanation')}</p>}
      <ConfirmDialog open={confirm} title={t('common.delete')} body={t('asg.crit.deleteConfirm', { code: c.code })} confirmLabel={t('common.delete')} danger loading={del.isPending} onConfirm={() => del.mutate()} onCancel={() => setConfirm(false)} />
    </Card>
  );
}

function AddCriterionDialog({ open, onClose, assignmentId }: { open: boolean; onClose: () => void; assignmentId: string }) {
  const { t, errorMessage } = useI18n();
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [band, setBand] = useState('');
  const add = useMutation({
    mutationFn: () => api(`/assignments/${assignmentId}/criteria`, { body: { code, description, ...(band ? { band } : {}) } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['assignment', assignmentId] }); setCode(''); setDescription(''); onClose(); },
  });
  return (
    <Dialog open={open} onClose={onClose} title={t('asg.crit.add')} footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" form="crit-add" loading={add.isPending}>{t('common.add')}</Button></>}>
      <form id="crit-add" className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('asg.crit.code')} htmlFor="crit-code" required><Input id="crit-code" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} required maxLength={40} /></Field>
          <Field label={t('asg.crit.band.label')} htmlFor="crit-band">
            <Select id="crit-band" value={band} onChange={(e) => setBand(e.target.value)}>
              <option value="">—</option>
              {(['pass', 'merit', 'distinction'] as const).map((b) => <option key={b} value={b}>{t(`band.${b}`)}</option>)}
            </Select>
          </Field>
        </div>
        <Field label={t('asg.crit.description')} htmlFor="crit-desc" required><Textarea id="crit-desc" value={description} onChange={(e) => setDescription(e.target.value)} required maxLength={4000} /></Field>
        {add.isError ? <Alert tone="danger">{errorMessage(add.error)}</Alert> : null}
      </form>
    </Dialog>
  );
}

function Teaching({ a }: { a: AssignmentDetail }) {
  const { t, fmtDate, errorMessage } = useI18n();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [kind, setKind] = useState<(typeof MATERIAL_KINDS)[number]>('lesson_plan');
  const [criterionId, setCriterionId] = useState('');
  const [instructions, setInstructions] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const onDone = useCallback((job: Job) => {
    void qc.invalidateQueries({ queryKey: ['assignment', a.id] });
    const id = (job.result as { materialId?: string } | null)?.materialId;
    if (job.status === 'succeeded' && id) navigate(`/materials/${id}`);
  }, [a.id, navigate, qc]);
  const job = useJob(jobId, onDone);
  const generate = useMutation({
    mutationFn: () => api<{ jobId: string }>(`/assignments/${a.id}/materials`, { body: { kind, criterionId: criterionId || null, instructions: instructions || null }, longRunning: true }),
    onSuccess: (r) => setJobId(r.jobId),
  });
  const running = job && !['succeeded', 'failed', 'interrupted'].includes(job.status);
  return (
    <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
      <Card className="h-fit p-5">
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); generate.mutate(); }}>
          <Field label={t('asg.mat.kind')} htmlFor="mat-kind">
            <Select id="mat-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              {MATERIAL_KINDS.map((k) => <option key={k} value={k}>{t(`mat.${k}` as MessageKey)}</option>)}
            </Select>
          </Field>
          <Field label={t('asg.mat.criterion')} htmlFor="mat-crit" required={kind === 'criterion_guidance'}>
            <Select id="mat-crit" value={criterionId} onChange={(e) => setCriterionId(e.target.value)}>
              {kind !== 'criterion_guidance' ? <option value="">{t('asg.mat.criterionAny')}</option> : <option value="">—</option>}
              {a.criteria.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}
            </Select>
          </Field>
          <Field label={t('asg.mat.instructions')} htmlFor="mat-ins" optionalLabel={t('common.optional')} hint={t('asg.mat.instructionsHint')}>
            <Textarea id="mat-ins" value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={2000} rows={3} />
          </Field>
          <Button type="submit" icon={<Wand2 className="size-4" />} loading={generate.isPending || Boolean(running)} disabled={kind === 'criterion_guidance' && !criterionId}>{t('asg.mat.generate')}</Button>
          {generate.isError ? <Alert tone="danger">{errorMessage(generate.error)}</Alert> : null}
          <JobProgress job={job} />
        </form>
      </Card>
      <div>
        {a.materials.length === 0 ? <EmptyState icon={<GraduationCap className="size-5" />} title={t('asg.mat.empty')} /> : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {a.materials.map((m) => (
              <li key={m.id}>
                <Link to={`/materials/${m.id}`} className="flex h-full flex-col rounded-lg border border-line bg-surface p-4 shadow-1 transition-colors hover:border-primary/40">
                  <Badge tone="primary" className="w-fit">{t(`mat.${m.kind}` as MessageKey)}</Badge>
                  <p className="mt-2 font-medium leading-snug">{m.title}</p>
                  <p className="mt-auto pt-3 text-xs text-subtle">{fmtDate(m.created_at)}</p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function AssignmentPage() {
  const { id } = useParams();
  const { t, tCode, locale, errorMessage } = useI18n();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [tab, setTab] = useState<'overview' | 'criteria' | 'teaching' | 'reports'>('overview');
  const [addOpen, setAddOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ['assignment', id],
    queryFn: () => api<AssignmentDetail>(`/assignments/${id}`),
    refetchInterval: (qq) => (qq.state.data && (qq.state.data.status === 'analyzing' || (qq.state.data.brief && !['ready', 'failed'].includes(qq.state.data.brief.status))) ? 3000 : false),
  });
  const latest = useLatestJob(id, q.data?.status === 'analyzing' && !jobId);
  const effectiveJobId = jobId ?? (q.data?.status === 'analyzing' && latest.data?.kind === 'assignment_analysis' ? latest.data.id : null);
  const onDone = useCallback((job: Job) => {
    void qc.invalidateQueries({ queryKey: ['assignment', id] });
    void qc.invalidateQueries({ queryKey: ['assignments'] });
    if (job.status === 'succeeded') toast.push('success', t('job.done'));
  }, [id, qc, t, toast]);
  const job = useJob(effectiveJobId, onDone);
  const analyze = useMutation({
    mutationFn: () => api<{ jobId: string }>(`/assignments/${id}/analyze`, { method: 'POST', longRunning: true }),
    onSuccess: (r) => { setJobId(r.jobId); void qc.invalidateQueries({ queryKey: ['assignment', id] }); },
    onError: (e) => toast.push('danger', errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => api(`/assignments/${id}`, { method: 'DELETE' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['assignments'] }); navigate('/assignments'); },
  });

  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.isError || !q.data) return <Alert tone="danger">{errorMessage(q.error)}</Alert>;
  const a = q.data;
  const briefReady = a.brief?.status === 'ready';
  const running = a.status === 'analyzing' || (job && ['queued', 'running'].includes(job.status));
  const unverified = a.criteria.filter((c) => c.verification === 'unverified').length;

  return (
    <div>
      <PageHeader
        eyebrow={<Link to="/assignments" className="hover:text-primary">{t('asg.title')}</Link>}
        title={a.title}
        subtitle={a.units ? unitLabel(a.units, locale) : undefined}
        actions={
          <>
            <Badge tone={a.status === 'analyzed' ? 'success' : a.status === 'failed' ? 'danger' : a.status === 'analyzing' ? 'info' : 'neutral'}>{tCode('asg.status', a.status)}</Badge>
            {a.brief ? (
              <Button icon={<Sparkles className="size-4" />} onClick={() => analyze.mutate()} loading={analyze.isPending || Boolean(running)} disabled={!briefReady}>
                {a.status === 'analyzed' ? t('asg.reanalyze') : t('asg.analyze')}
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" icon={<Trash2 className="size-4" />} onClick={() => setConfirmDelete(true)}>{t('common.delete')}</Button>
          </>
        }
      />
      {a.brief ? (
        <div className="mb-5 flex flex-wrap items-center gap-2 text-sm text-muted">
          <BookOpen className="size-4" aria-hidden />
          <Link to={`/knowledge/${a.brief.id}`} className="hover:text-primary ltr-run">{a.brief.original_filename}</Link>
          <DocStatusBadge status={a.brief.status} detail={a.brief.status_detail} />
        </div>
      ) : <Alert tone="warning" className="mb-5">{t('asg.noBrief')}</Alert>}
      {a.brief && !briefReady && a.brief.status !== 'failed' ? <Alert tone="info" className="mb-5">{t('asg.briefProcessing')}</Alert> : null}
      {running || (job && job.status !== 'succeeded') ? <Card className="mb-5 p-4"><JobProgress job={job} /></Card> : null}

      <Tabs
        label={a.title}
        value={tab}
        onChange={setTab}
        className="mb-5"
        tabs={[
          { id: 'overview', label: t('asg.tab.overview') },
          { id: 'criteria', label: t('asg.tab.criteria'), count: a.criteria.length },
          { id: 'teaching', label: t('asg.tab.teaching'), count: a.materials.length },
          { id: 'reports', label: t('asg.tab.reports'), count: a.submissions.length },
        ]}
      />
      <div role="tabpanel">
        {tab === 'overview' ? (
          a.analysis ? <Overview a={a} /> : (
            <EmptyState icon={<Sparkles className="size-5" />} title={t('asg.notAnalyzed')} body={t('asg.notAnalyzedBody')} action={a.brief ? <Button icon={<Sparkles className="size-4" />} onClick={() => analyze.mutate()} loading={analyze.isPending || Boolean(running)} disabled={!briefReady}>{t('asg.analyze')}</Button> : null} />
          )
        ) : null}
        {tab === 'criteria' ? (
          <div className="flex flex-col gap-4">
            {unverified > 0 ? <Alert tone="warning">{t('asg.crit.unverifiedBanner')}</Alert> : null}
            <div className="flex justify-end"><Button variant="secondary" size="sm" icon={<Plus className="size-4" />} onClick={() => setAddOpen(true)}>{t('asg.crit.add')}</Button></div>
            {a.criteria.length === 0 ? <EmptyState icon={<ClipboardCheck className="size-5" />} title={t('as.noCriteria')} /> : a.criteria.map((c) => <CriterionCard key={c.id} c={c} assignmentId={a.id} />)}
          </div>
        ) : null}
        {tab === 'teaching' ? <Teaching a={a} /> : null}
        {tab === 'reports' ? (
          <div className="flex flex-col gap-3">
            <div className="flex justify-end"><Link to={`/assessments?new=1&assignment=${a.id}`} className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3.5 text-sm font-medium text-on-primary hover:bg-primary-hover"><ClipboardCheck className="size-4" aria-hidden />{t('as.new')}</Link></div>
            {a.submissions.length === 0 ? <EmptyState icon={<ClipboardCheck className="size-5" />} title={t('as.empty')} body={t('as.emptyBody')} /> : (
              <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
                {a.submissions.map((s) => {
                  const as = Array.isArray(s.assessments) ? s.assessments[0] : s.assessments;
                  return (
                    <li key={s.id}>
                      <Link to={as ? `/assessments/${as.id}` : '#'} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-sunken/50">
                        <span className="font-medium">{s.students?.display_name}</span>
                        <span className="text-xs text-muted">{as ? tCode('as.status', as.status) : ''}{as?.final_grade ? ` · ${as.final_grade}` : ''}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : null}
      </div>
      <AddCriterionDialog open={addOpen} onClose={() => setAddOpen(false)} assignmentId={a.id} />
      <ConfirmDialog open={confirmDelete} title={t('common.delete')} body={t('asg.deleteConfirm', { title: a.title })} confirmLabel={t('common.delete')} danger loading={remove.isPending} onConfirm={() => remove.mutate()} onCancel={() => setConfirmDelete(false)} />
    </div>
  );
}
