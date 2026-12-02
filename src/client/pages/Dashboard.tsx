import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { m } from 'motion/react';
import { ArrowUpLeft, BookOpenText, CheckCircle2, ClipboardCheck, Circle, FileText, MessageCircleQuestion, ShieldQuestion, Upload } from 'lucide-react';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { Alert, Card, EmptyState, SectionTitle, Skeleton, cx } from '../components/ui';
import { useMeta } from '../components/app/AppShell';
import { DocStatusBadge, StatusBadge } from '../components/app/domain';
import type { MessageKey } from '../i18n/en';

interface DashboardData {
  stats: Record<string, number>;
  recentAssignments: Array<{ id: string; title: string; status: string; created_at: string; units: { unit_number: number } | null }>;
  recentAssessments: Array<{ id: string; status: string; final_grade: string | null; updated_at: string; submissions: { students: { display_name: string } | null; assignments: { title: string } | null } | null }>;
  recentDocuments: Array<{ id: string; title: string; status: string; doc_type: string; created_at: string }>;
  recentEvents: Array<{ id: number; assessment_id: string; actor: string; event_type: string; from_status: string | null; to_status: string | null; created_at: string }>;
  activeJobs: Array<{ id: string; kind: string; stage: string | null; progress: number }>;
}

function Stat({ label, value, hint, to, icon }: { label: string; value: string; hint?: string; to: string; icon: React.ReactNode }) {
  return (
    <Link to={to} className="group block h-full rounded-lg border border-line bg-surface p-4 shadow-1 transition-[border-color,transform] duration-[var(--dur-small)] hover:-translate-y-0.5 hover:border-primary/40">
      <div className="flex items-center justify-between text-muted">
        <span className="text-[13px]">{label}</span>
        <span aria-hidden className="text-subtle group-hover:text-primary">{icon}</span>
      </div>
      <p className="mt-2 font-display text-[28px] font-semibold tabular leading-none">{value}</p>
      {hint ? <p className="mt-2 text-xs text-muted">{hint}</p> : null}
    </Link>
  );
}

export default function Dashboard() {
  const { t, fmtNumber, fmtDate, tCode } = useI18n();
  const meta = useMeta();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<DashboardData>('/dashboard'), refetchInterval: (qq) => (qq.state.data?.activeJobs.length ? 5000 : false) });
  const s = q.data?.stats ?? {};
  const name = meta.data?.user.profile?.display_name ?? '';
  const review = (q.data?.recentAssessments ?? []).filter((a) => a.status === 'ready_for_review');
  const setupSteps = [
    { done: (s.knowledge_documents ?? 0) > 0, label: t('dash.setup.kb'), to: '/knowledge' },
    { done: (s.assignments ?? 0) > 0, label: t('dash.setup.assignment'), to: '/assignments' },
    { done: (s.submissions ?? 0) > 0, label: t('dash.setup.assess'), to: '/assessments' },
  ];
  const showSetup = q.isSuccess && setupSteps.some((x) => !x.done);

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold sm:text-[28px]">{t('dash.greeting', { name: name || '👋' })}</h1>
        <p className="text-sm text-muted">{t('dash.subtitle')}</p>
      </header>

      {meta.data && !meta.data.ai.chat.configured ? <Alert tone="warning" title={t('dash.aiStatus')}>{t('dash.aiNotConfigured')}</Alert> : null}

      {q.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28" />)}</div>
      ) : q.isError ? (
        <Alert tone="danger">{t('err.generic')}</Alert>
      ) : (
        <m.div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" initial="hidden" animate="show" variants={{ show: { transition: { staggerChildren: 0.04 } } }}>
          {[
            <Stat key="r" to="/assessments?filter=review" icon={<ClipboardCheck className="size-5" />} label={t('dash.review')} value={fmtNumber(s.assessments_review ?? 0)} hint={s.assessments_running ? `${t('dash.running')}: ${fmtNumber(s.assessments_running)}` : undefined} />,
            <Stat key="k" to="/knowledge" icon={<BookOpenText className="size-5" />} label={t('dash.knowledge')} value={fmtNumber(s.knowledge_ready ?? 0)} hint={t('dash.knowledgeDocs', { count: fmtNumber(s.knowledge_documents ?? 0), chunks: fmtNumber(s.knowledge_chunks ?? 0) })} />,
            <Stat key="a" to="/assignments" icon={<FileText className="size-5" />} label={t('dash.assignments')} value={fmtNumber(s.assignments ?? 0)} hint={t('dash.assignmentsAnalyzed', { analyzed: fmtNumber(s.assignments_analyzed ?? 0), total: fmtNumber(s.assignments ?? 0) })} />,
            <Stat key="u" to="/assignments" icon={<ShieldQuestion className="size-5" />} label={t('dash.unverified')} value={fmtNumber(s.criteria_unverified ?? 0)} hint={t('dash.unverifiedHint')} />,
          ].map((el, i) => (
            <m.div key={i} variants={{ hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: { duration: 0.25 } } }}>{el}</m.div>
          ))}
        </m.div>
      )}

      {showSetup ? (
        <Card className="p-5">
          <SectionTitle>{t('dash.setup')}</SectionTitle>
          <ol className="grid gap-3 sm:grid-cols-3">
            {setupSteps.map((step, i) => (
              <li key={i}>
                <Link to={step.to} className={cx('flex items-center gap-3 rounded-md border px-3 py-3 text-sm transition-colors', step.done ? 'border-success/30 bg-success-soft' : 'border-line hover:border-primary/40 hover:bg-primary-soft')}>
                  {step.done ? <CheckCircle2 className="size-5 shrink-0 text-success" aria-hidden /> : <Circle className="size-5 shrink-0 text-subtle" aria-hidden />}
                  <span className={step.done ? 'text-muted line-through' : 'font-medium'}>{step.label}</span>
                </Link>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Card className="p-5">
          <SectionTitle action={<Link to="/assessments" className="text-[13px] text-primary hover:underline">{t('common.viewAll')}</Link>}>{t('dash.recentAssessments')}</SectionTitle>
          {q.data && q.data.recentAssessments.length === 0 ? (
            <EmptyState icon={<ClipboardCheck className="size-5" />} title={t('as.empty')} body={t('as.emptyBody')} action={<Link to="/assessments" className="text-sm font-medium text-primary hover:underline">{t('as.new')}</Link>} />
          ) : (
            <ul className="divide-y divide-line">
              {(q.data?.recentAssessments ?? []).map((a) => (
                <li key={a.id}>
                  <Link to={`/assessments/${a.id}`} className="flex items-center justify-between gap-3 py-3 hover:text-primary">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{a.submissions?.students?.display_name ?? '—'}</p>
                      <p className="truncate text-xs text-muted">{a.submissions?.assignments?.title}</p>
                    </div>
                    <span className={cx('shrink-0 rounded-full px-2 py-0.5 text-xs', a.status === 'ready_for_review' ? 'bg-warning-soft text-warning' : a.status === 'approved' ? 'bg-success-soft text-success' : 'bg-sunken text-muted')}>
                      {tCode('as.status', a.status)}{a.final_grade ? ` · ${a.final_grade}` : ''}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {review.length === 0 && q.data?.recentAssessments.length ? <p className="mt-3 text-xs text-muted">{t('dash.reviewEmpty')}</p> : null}
        </Card>

        <div className="flex flex-col gap-6">
          <Card className="p-5">
            <SectionTitle>{t('dash.quick')}</SectionTitle>
            <div className="grid grid-cols-2 gap-2">
              {[
                { to: '/knowledge?upload=1', icon: <Upload className="size-4" />, label: t('dash.quick.upload') },
                { to: '/assignments?new=1', icon: <FileText className="size-4" />, label: t('dash.quick.assignment') },
                { to: '/assessments?new=1', icon: <ClipboardCheck className="size-4" />, label: t('dash.quick.report') },
                { to: '/assistant', icon: <MessageCircleQuestion className="size-4" />, label: t('dash.quick.ask') },
              ].map((a) => (
                <Link key={a.to} to={a.to} className="flex items-center gap-2 rounded-md border border-line px-3 py-2.5 text-[13px] font-medium transition-colors hover:border-primary/40 hover:bg-primary-soft hover:text-primary">
                  <span aria-hidden className="text-muted">{a.icon}</span>{a.label}
                </Link>
              ))}
            </div>
          </Card>
          <Card className="p-5">
            <SectionTitle action={<Link to="/knowledge" className="text-[13px] text-primary hover:underline">{t('common.viewAll')}</Link>}>{t('dash.knowledge')}</SectionTitle>
            {(q.data?.recentDocuments ?? []).length === 0 ? <p className="text-sm text-muted">{t('kb.empty')}</p> : (
              <ul className="flex flex-col gap-2">
                {q.data!.recentDocuments.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-2">
                    <Link to={`/knowledge/${d.id}`} className="truncate text-sm hover:text-primary">{d.title}</Link>
                    <DocStatusBadge status={d.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="p-5">
          <SectionTitle action={<Link to="/assignments" className="text-[13px] text-primary hover:underline">{t('common.viewAll')}</Link>}>{t('dash.recentAssignments')}</SectionTitle>
          {(q.data?.recentAssignments ?? []).length === 0 ? <p className="text-sm text-muted">{t('asg.empty')}</p> : (
            <ul className="divide-y divide-line">
              {q.data!.recentAssignments.map((a) => (
                <li key={a.id}>
                  <Link to={`/assignments/${a.id}`} className="flex items-center justify-between gap-3 py-2.5 hover:text-primary">
                    <span className="truncate text-sm font-medium">{a.title}</span>
                    <span className="shrink-0 text-xs text-muted">{a.units ? `U${a.units.unit_number} · ` : ''}{tCode('asg.status', a.status)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="p-5">
          <SectionTitle action={<Link to="/history" className="text-[13px] text-primary hover:underline">{t('common.viewAll')}</Link>}>{t('dash.recentActivity')}</SectionTitle>
          {(q.data?.recentEvents ?? []).length === 0 ? <p className="text-sm text-muted">{t('hist.empty')}</p> : (
            <ol className="flex flex-col gap-2.5">
              {q.data!.recentEvents.map((e) => (
                <li key={e.id} className="flex items-start gap-2.5 text-sm">
                  <ArrowUpLeft className="mt-0.5 size-3.5 shrink-0 text-subtle rtl:-scale-x-100" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <Link to={`/assessments/${e.assessment_id}`} className="hover:text-primary">{t(`event.${e.event_type}` as MessageKey)}</Link>
                    {e.to_status ? <span className="ms-2 inline-block align-middle"><StatusBadge status={e.to_status as 'achieved'} /></span> : null}
                    <p className="text-xs text-subtle">{fmtDate(e.created_at)}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
      {s.tokens_30d ? <p className="text-xs text-subtle">{t('dash.tokens', { tokens: fmtNumber(s.tokens_30d) })}</p> : null}
    </div>
  );
}
