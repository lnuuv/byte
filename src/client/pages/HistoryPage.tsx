import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import type { MessageKey } from '../i18n/en';
import type { CriterionStatus } from '../lib/types';
import { Alert, Badge, Card, SectionTitle, Skeleton } from '../components/ui';
import { CriterionCode, PageHeader, StatusBadge } from '../components/app/domain';
import { classTone } from './detector/DetectorPage';

interface HistoryData {
  events: Array<{
    id: number; assessment_id: string; actor: string; event_type: string; from_status: CriterionStatus | null; to_status: CriterionStatus | null; rationale: string | null; created_at: string;
    criterion_results: { assessment_criteria: { code: string } | null } | null;
    assessments: { submissions: { students: { display_name: string } | null; assignments: { title: string } | null } | null } | null;
  }>;
  materials: Array<{ id: string; kind: string; title: string; created_at: string; assignments: { title: string } | null }>;
  detections: Array<{ id: string; title: string; status: string; classification: string | null; provider: string; created_at: string }>;
  usage: Array<{ feature: string; calls: number; tokens: number; failures: number }>;
}

export default function HistoryPage() {
  const { t, tCode, fmtDate, fmtNumber, errorMessage } = useI18n();
  const q = useQuery({ queryKey: ['history'], queryFn: () => api<HistoryData>('/history') });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (q.isError || !q.data) return <Alert tone="danger">{errorMessage(q.error)}</Alert>;
  const h = q.data;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('hist.title')} subtitle={t('hist.subtitle')} />
      <Card className="p-5">
        <SectionTitle>{t('hist.decisions')}</SectionTitle>
        {h.events.length === 0 ? <p className="text-sm text-muted">{t('hist.empty')}</p> : (
          <div className="overflow-x-auto scroll-thin">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b border-line text-xs text-muted"><tr>
                <th className="py-2 text-start font-medium">{t('common.date')}</th><th className="py-2 text-start font-medium">{t('as.form.student')}</th><th className="py-2 text-start font-medium">{t('as.ws.criteria')}</th><th className="py-2 text-start font-medium">{t('kb.col.status')}</th><th className="py-2 text-start font-medium">{t('as.ws.reasoning')}</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {h.events.map((e) => (
                  <tr key={e.id} className="align-top">
                    <td className="whitespace-nowrap py-2.5 pe-3 text-xs text-muted">{fmtDate(e.created_at)}</td>
                    <td className="py-2.5 pe-3"><Link to={`/assessments/${e.assessment_id}`} className="font-medium hover:text-primary">{e.assessments?.submissions?.students?.display_name ?? '—'}</Link><span className="block text-xs text-muted">{e.assessments?.submissions?.assignments?.title}</span></td>
                    <td className="py-2.5 pe-3">{e.criterion_results?.assessment_criteria?.code ? <CriterionCode code={e.criterion_results.assessment_criteria.code} /> : '—'}<span className="block text-xs text-muted">{t(`actor.${e.actor}` as MessageKey)} · {t(`event.${e.event_type}` as MessageKey)}</span></td>
                    <td className="py-2.5 pe-3">{e.to_status ? <StatusBadge status={e.to_status} /> : '—'}</td>
                    <td className="max-w-md py-2.5 text-xs leading-relaxed text-muted">{e.rationale ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <SectionTitle>{t('hist.materials')}</SectionTitle>
          {h.materials.length === 0 ? <p className="text-sm text-muted">{t('hist.empty')}</p> : (
            <ul className="divide-y divide-line">{h.materials.map((m) => <li key={m.id}><Link to={`/materials/${m.id}`} className="flex items-center justify-between gap-3 py-2.5 hover:text-primary"><span className="min-w-0"><span className="block truncate text-sm font-medium">{m.title}</span><span className="block truncate text-xs text-muted">{m.assignments?.title}</span></span><Badge tone="primary">{t(`mat.${m.kind}` as MessageKey)}</Badge></Link></li>)}</ul>
          )}
        </Card>
        <Card className="p-5">
          <SectionTitle>{t('hist.detections')}</SectionTitle>
          {h.detections.length === 0 ? <p className="text-sm text-muted">{t('hist.empty')}</p> : (
            <ul className="divide-y divide-line">{h.detections.map((d) => <li key={d.id}><Link to={`/detector/${d.id}`} className="flex items-center justify-between gap-3 py-2.5 hover:text-primary"><span className="min-w-0 truncate text-sm">{d.title}</span>{d.classification ? <Badge tone={classTone(d.classification) as 'neutral'}>{tCode('det.class', d.classification)}</Badge> : <Badge>{d.status}</Badge>}</Link></li>)}</ul>
          )}
        </Card>
      </div>
      <Card className="p-5">
        <SectionTitle>{t('hist.usage')}</SectionTitle>
        {h.usage.length === 0 ? <p className="text-sm text-muted">{t('hist.empty')}</p> : (
          <table className="w-full text-sm">
            <thead className="border-b border-line text-xs text-muted"><tr><th className="py-2 text-start font-medium">{t('hist.usage.feature')}</th><th className="py-2 text-end font-medium">{t('hist.usage.calls')}</th><th className="py-2 text-end font-medium">{t('hist.usage.tokens')}</th><th className="py-2 text-end font-medium">{t('hist.usage.failures')}</th></tr></thead>
            <tbody className="divide-y divide-line">{h.usage.map((u) => <tr key={u.feature}><td className="py-2 font-mono text-xs">{u.feature}</td><td className="py-2 text-end tabular">{fmtNumber(u.calls)}</td><td className="py-2 text-end tabular">{fmtNumber(u.tokens)}</td><td className="py-2 text-end tabular">{fmtNumber(u.failures)}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
