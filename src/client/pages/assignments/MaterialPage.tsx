import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Printer, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import type { Citation } from '../../lib/types';
import type { MessageKey } from '../../i18n/en';
import { Alert, Badge, Button, Card, ConfirmDialog, Skeleton } from '../../components/ui';
import { CitationList, CriterionCode, PageHeader } from '../../components/app/domain';
import { MindMap, Quiz, type MindMapData, type QuizItem } from '../../components/app/rich';

type Any = Record<string, unknown>;
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const str = (v: unknown) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="break-inside-avoid">
      <h2 className="mb-2 text-sm font-semibold text-muted">{title}</h2>
      {children}
    </section>
  );
}
function Bullets({ items }: { items: unknown[] }) {
  return items.length ? <ul className="flex list-disc flex-col gap-1 ps-5 leading-relaxed">{items.map((x, i) => <li key={i}>{str(x)}</li>)}</ul> : <p className="text-muted">—</p>;
}
function Terms({ items }: { items: unknown[] }) {
  return (
    <dl className="grid gap-2 sm:grid-cols-2">
      {items.map((x, i) => { const o = x as Any; return <div key={i} className="rounded-md bg-sunken/60 p-2.5"><dt className="font-semibold">{str(o.term)}</dt><dd className="text-sm text-muted">{str(o.definition)}</dd></div>; })}
    </dl>
  );
}

function MaterialBody({ kind, c }: { kind: string; c: Any }) {
  const { t } = useI18n();
  switch (kind) {
    case 'lesson_plan':
      return (
        <div className="flex flex-col gap-6">
          <p className="text-sm text-muted">{t('mat.duration', { minutes: str(c.duration_minutes) })}</p>
          <div className="grid gap-6 md:grid-cols-2">
            <Section title={t('mat.objectives')}><Bullets items={arr(c.objectives)} /></Section>
            <Section title={t('mat.criteriaCovered')}><div className="flex flex-wrap gap-1.5">{arr(c.criteria_covered).map((x, i) => <Badge key={i}><CriterionCode code={str(x)} className="text-[11px]" /></Badge>)}</div></Section>
            <Section title={t('mat.prior')}><Bullets items={arr(c.prior_knowledge)} /></Section>
            <Section title={t('mat.resources')}><Bullets items={arr(c.resources)} /></Section>
          </div>
          <Section title={t('mat.stages')}>
            <ol className="relative flex flex-col gap-3 border-s-2 border-line ps-5">
              {arr(c.stages).map((s, i) => {
                const o = s as Any;
                return (
                  <li key={i} className="relative break-inside-avoid">
                    <span className="absolute -start-[27px] top-1 size-3 rounded-full border-2 border-surface bg-primary" aria-hidden />
                    <p className="font-semibold">{str(o.name)} <span className="text-xs font-normal text-muted tabular">· {str(o.minutes)} {t('common.minutes')}</span></p>
                    <div className="mt-1 grid gap-2 text-sm sm:grid-cols-2">
                      <p><span className="font-medium">{t('mat.teacher')}: </span>{str(o.teacher_activity)}</p>
                      <p><span className="font-medium">{t('mat.students')}: </span>{str(o.student_activity)}</p>
                    </div>
                    <p className="mt-1 text-sm text-muted"><span className="font-medium">{t('mat.check')}: </span>{str(o.check_for_understanding)}</p>
                  </li>
                );
              })}
            </ol>
          </Section>
          <div className="grid gap-6 md:grid-cols-2">
            <Section title={t('mat.support')}><Bullets items={arr((c.differentiation as Any)?.support)} /></Section>
            <Section title={t('mat.stretch')}><Bullets items={arr((c.differentiation as Any)?.stretch)} /></Section>
            <Section title={t('mat.afl')}><Bullets items={arr(c.assessment_for_learning)} /></Section>
            <Section title={t('mat.homework')}><p className="leading-relaxed">{str(c.homework)}</p></Section>
          </div>
        </div>
      );
    case 'explanation':
      return (
        <div className="flex flex-col gap-6">
          {c.audience_note ? <p className="text-sm text-muted">{str(c.audience_note)}</p> : null}
          {arr(c.sections).map((s, i) => { const o = s as Any; return <Section key={i} title={str(o.heading)}><p className="whitespace-pre-line leading-relaxed">{str(o.body)}</p></Section>; })}
          <Section title={t('mat.keyTerms')}><Terms items={arr(c.key_terms)} /></Section>
          <Section title={t('mat.examples')}><Bullets items={arr(c.examples)} /></Section>
        </div>
      );
    case 'practical_examples':
      return (
        <div className="grid gap-4 md:grid-cols-2">
          {arr(c.examples).map((e, i) => { const o = e as Any; return (
            <Card key={i} className="break-inside-avoid p-4">
              <h3 className="font-semibold">{str(o.title)}</h3>
              <p className="mt-1 text-xs text-muted">{str(o.context)}</p>
              <p className="mt-2 text-sm leading-relaxed">{str(o.description)}</p>
              <p className="mt-2 text-xs text-primary">{str(o.link_to_criteria)}</p>
            </Card>
          ); })}
        </div>
      );
    case 'mind_map':
      return <MindMap data={{ central: str(c.central), branches: arr(c.branches) as MindMapData['branches'] }} />;
    case 'classroom_activity':
      return (
        <div className="grid gap-6 md:grid-cols-2">
          <p className="text-sm text-muted md:col-span-2">{str(c.activity_type)} · {t('mat.duration', { minutes: str(c.duration_minutes) })} · {t('mat.grouping')}: {str(c.grouping)}</p>
          <Section title={t('mat.objectives')}><Bullets items={arr(c.objectives)} /></Section>
          <Section title={t('mat.materials')}><Bullets items={arr(c.materials)} /></Section>
          <div className="md:col-span-2"><Section title={t('mat.steps')}><ol className="flex list-decimal flex-col gap-1.5 ps-5 leading-relaxed">{arr(c.steps).map((s, i) => <li key={i}>{str(s)}</li>)}</ol></Section></div>
          <Section title={t('mat.successCriteria')}><Bullets items={arr(c.success_criteria)} /></Section>
          <Section title={t('mat.differentiation')}><p className="leading-relaxed">{str(c.differentiation)}</p></Section>
        </div>
      );
    case 'discussion_questions':
      return (
        <ol className="flex flex-col gap-3">
          {arr(c.questions).map((q, i) => { const o = q as Any; return (
            <li key={i} className="break-inside-avoid rounded-md border border-line p-3.5">
              <p className="font-medium"><span className="me-1.5 text-muted tabular">{i + 1}.</span>{str(o.question)}</p>
              <p className="mt-1 text-xs text-muted">{t('mat.purpose')}: {str(o.purpose)}</p>
              <div className="mt-2 text-sm"><span className="font-medium">{t('mat.expected')}:</span><Bullets items={arr(o.expected_points)} /></div>
            </li>
          ); })}
        </ol>
      );
    case 'quiz':
      return <Quiz items={arr(c.questions) as QuizItem[]} />;
    case 'revision':
      return (
        <div className="grid gap-6 md:grid-cols-2">
          <div className="md:col-span-2"><Section title={t('mat.summary')}><Bullets items={arr(c.summary_points)} /></Section></div>
          <div className="md:col-span-2"><Section title={t('mat.keyTerms')}><Terms items={arr(c.key_terms)} /></Section></div>
          <Section title={t('mat.checklist')}><ul className="flex flex-col gap-1">{arr(c.checklist).map((x, i) => <li key={i} className="flex gap-2"><span aria-hidden>☐</span>{str(x)}</li>)}</ul></Section>
          <Section title={t('mat.practice')}><ol className="flex list-decimal flex-col gap-1 ps-5">{arr(c.practice_questions).map((x, i) => <li key={i}>{str(x)}</li>)}</ol></Section>
        </div>
      );
    case 'presentation_outline':
      return (
        <ol className="grid gap-4 md:grid-cols-2">
          {arr(c.slides).map((s, i) => { const o = s as Any; return (
            <li key={i} className="break-inside-avoid overflow-hidden rounded-lg border border-line bg-surface">
              <div className="flex items-center gap-2 border-b border-line bg-sunken/70 px-3 py-2"><span className="font-mono text-xs text-muted">{String(i + 1).padStart(2, '0')}</span><h3 className="font-semibold">{str(o.title)}</h3></div>
              <div className="p-3 text-sm"><Bullets items={arr(o.bullets)} /><p className="mt-2 text-xs text-muted"><span className="font-medium">{t('mat.notes')}: </span>{str(o.speaker_notes)}</p><p className="mt-1 text-xs text-muted"><span className="font-medium">{t('mat.visual')}: </span>{str(o.visual_suggestion)}</p></div>
            </li>
          ); })}
        </ol>
      );
    case 'criterion_guidance':
      return (
        <div className="grid gap-6 md:grid-cols-2">
          <div className="md:col-span-2"><Section title={t('mat.meaning')}><p className="leading-relaxed"><CriterionCode code={str(c.criterion)} /> — {str(c.meaning)}</p></Section></div>
          <Section title={t('mat.goodEvidence')}><Bullets items={arr(c.what_good_evidence_looks_like)} /></Section>
          <Section title={t('mat.bands')}><p className="leading-relaxed">{str(c.band_comparison)}</p></Section>
          <Section title={t('mat.teachingSteps')}><ol className="flex list-decimal flex-col gap-1 ps-5">{arr(c.teaching_steps).map((x, i) => <li key={i}>{str(x)}</li>)}</ol></Section>
          <Section title={t('asg.crit.mistakes')}><Bullets items={arr(c.common_mistakes)} /></Section>
          <div className="md:col-span-2"><Section title={t('mat.feedback')}><Bullets items={arr(c.feedback_phrases)} /></Section></div>
        </div>
      );
    default:
      return <pre className="text-xs">{JSON.stringify(c, null, 2)}</pre>;
  }
}

export default function MaterialPage() {
  const { id } = useParams();
  const { t, fmtDate, errorMessage } = useI18n();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const q = useQuery({ queryKey: ['material', id], queryFn: () => api<{ id: string; kind: string; title: string; language: string; content: Any; sources: Citation[]; model: string; created_at: string; assignment_id: string }>(`/materials/${id}`) });
  const del = useMutation({ mutationFn: () => api(`/materials/${id}`, { method: 'DELETE' }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['assignment', q.data?.assignment_id] }); navigate(`/assignments/${q.data?.assignment_id}`); } });
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.isError || !q.data) return <Alert tone="danger">{errorMessage(q.error)}</Alert>;
  const mtl = q.data;
  const exportJson = () => {
    const blob = new Blob([JSON.stringify(mtl.content, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${mtl.kind}-${mtl.id.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="print-full" lang={mtl.language}>
      <PageHeader
        eyebrow={<Link to={`/assignments/${mtl.assignment_id}`} className="hover:text-primary no-print">{t('asg.tab.teaching')}</Link>}
        title={mtl.title}
        subtitle={<span className="flex flex-wrap items-center gap-2"><Badge tone="primary">{t(`mat.${mtl.kind}` as MessageKey)}</Badge><span className="text-xs">{t('common.aiGenerated')} · {mtl.model} · {fmtDate(mtl.created_at)}</span></span>}
        actions={<div className="no-print flex gap-2"><Button variant="secondary" size="sm" icon={<Printer className="size-4" />} onClick={() => window.print()}>{t('common.print')}</Button><Button variant="secondary" size="sm" icon={<Download className="size-4" />} onClick={exportJson}>{t('common.exportJson')}</Button><Button variant="ghost" size="sm" icon={<Trash2 className="size-4" />} onClick={() => setConfirm(true)}>{t('common.delete')}</Button></div>}
      />
      <Card className="p-5 sm:p-7"><MaterialBody kind={mtl.kind} c={mtl.content} /></Card>
      {mtl.sources?.length ? <Card className="mt-5 p-5"><h2 className="text-sm font-semibold">{t('mat.sources')}</h2><CitationList citations={mtl.sources} /></Card> : null}
      <ConfirmDialog open={confirm} title={t('common.delete')} body={t('asg.mat.deleteConfirm')} confirmLabel={t('common.delete')} danger loading={del.isPending} onConfirm={() => del.mutate()} onCancel={() => setConfirm(false)} />
    </div>
  );
}
