import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import type { Criterion, CriterionResult } from '../../lib/types';
import type { MessageKey } from '../../i18n/en';
import { Alert, Button, Skeleton } from '../../components/ui';
import { CriterionCode, Logo, locationLabel } from '../../components/app/domain';
import { indicativeGrade } from '../../lib/grading';

interface PrintData {
  status: string; final_grade: string | null; teacher_feedback: string | null; approved_at: string | null; summary: string | null;
  submissions: { attempt: number; students: { display_name: string; student_ref: string | null } | null; documents: { title: string; original_filename: string } | null };
  assignment: { title: string; units: { unit_number: number; title_ar: string | null; title_en: string | null } | null } | null;
  criteria: Array<Criterion & { result: CriterionResult | null }>;
}

/** Printable assessment record: one row per criterion with the decision and assessor comment. */
export default function AssessmentPrint() {
  const { id } = useParams();
  const { t, fmtDate, errorMessage, locale } = useI18n();
  const q = useQuery({ queryKey: ['assessment', id], queryFn: () => api<PrintData>(`/assessments/${id}`) });
  if (q.isLoading) return <Skeleton className="m-8 h-96" />;
  if (q.isError || !q.data) return <Alert tone="danger">{errorMessage(q.error)}</Alert>;
  const d = q.data;
  const unit = d.assignment?.units;
  const indicative = indicativeGrade(d.criteria);
  return (
    <div className="mx-auto max-w-4xl bg-surface px-8 py-8 text-[13px] print:max-w-none print:px-0">
      <div className="no-print mb-6 flex justify-end"><Button icon={<Printer className="size-4" />} onClick={() => window.print()}>{t('common.print')}</Button></div>
      <header className="mb-6 flex items-start justify-between gap-6 border-b border-line pb-4">
        <div>
          <h1 className="text-xl font-semibold">{t('as.ws.printReport')}</h1>
          <p className="mt-1 text-muted">{d.assignment?.title}</p>
          {unit ? <p className="text-muted">{locale === 'ar' ? 'الوحدة' : 'Unit'} {unit.unit_number}: {locale === 'ar' ? unit.title_ar : unit.title_en}</p> : null}
        </div>
        <Logo />
      </header>
      <dl className="mb-6 grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-4">
        <dt className="text-muted">{t('as.form.student')}</dt><dd className="font-medium">{d.submissions.students?.display_name}</dd>
        <dt className="text-muted">{t('as.form.studentRef')}</dt><dd className="ltr-run">{d.submissions.students?.student_ref ?? '—'}</dd>
        <dt className="text-muted">{t('as.form.attempt')}</dt><dd>{d.submissions.attempt === 1 ? t('as.form.attempt1') : d.submissions.attempt === 2 ? t('as.form.attempt2') : t('as.form.attempt3')}</dd>
        <dt className="text-muted">{t('kb.col.status')}</dt><dd>{t(`as.status.${d.status}` as MessageKey)}{d.approved_at ? ` · ${fmtDate(d.approved_at, false)}` : ''}</dd>
      </dl>
      <table className="w-full border-collapse text-start">
        <thead>
          <tr className="border-b-2 border-ink text-start">
            <th className="w-24 py-2 text-start">{t('asg.crit.code')}</th>
            <th className="py-2 text-start">{t('asg.crit.description')}</th>
            <th className="w-28 py-2 text-start">{t('as.ws.final')}</th>
            <th className="w-[38%] py-2 text-start">{t('as.ws.note')}</th>
          </tr>
        </thead>
        <tbody>
          {d.criteria.map((c) => (
            <tr key={c.id} className="break-inside-avoid border-b border-line align-top">
              <td className="py-2.5"><CriterionCode code={c.code} /></td>
              <td className="py-2.5 pe-3">{c.description}</td>
              <td className="py-2.5 font-medium">{c.result ? t(`crit.${c.result.final_status}` as MessageKey) : '—'}{c.result?.teacher_status ? <span className="block text-[11px] font-normal text-muted">({t('as.ws.teacherSet')})</span> : null}</td>
              <td className="py-2.5">
                {c.result?.teacher_note ?? ''}
                {c.result?.evidence.filter((e) => e.verified).slice(0, 2).map((e) => (
                  <p key={e.id} className="mt-1 text-[11px] text-muted">“{e.quote.slice(0, 140)}{e.quote.length > 140 ? '…' : ''}” — {locationLabel(t, e)}</p>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-6 grid gap-4 sm:grid-cols-[180px_1fr]">
        <div className="rounded-md border border-line p-3">
          <p className="text-muted">{t('as.ws.finalGrade')}</p>
          <p className="mt-1 font-display text-3xl font-semibold">{d.final_grade ?? '—'}</p>
          {!d.final_grade ? <p className="mt-1 text-[11px] text-muted">{t('as.ws.indicative')}: {indicative ?? '—'}</p> : null}
        </div>
        <div className="rounded-md border border-line p-3">
          <p className="text-muted">{t('as.ws.feedback')}</p>
          <p className="mt-1 whitespace-pre-line leading-relaxed">{d.teacher_feedback ?? '—'}</p>
        </div>
      </div>
      <div className="mt-10 grid grid-cols-2 gap-10 text-muted">
        <p className="border-t border-ink pt-1">{locale === 'ar' ? 'توقيع المقيّم والتاريخ' : 'Assessor signature & date'}</p>
        <p className="border-t border-ink pt-1">{locale === 'ar' ? 'توقيع الطالب والتاريخ' : 'Learner signature & date'}</p>
      </div>
      <p className="mt-8 text-[10.5px] text-subtle">{t('common.aiGenerated')}. {t('landing.principle')}</p>
    </div>
  );
}
