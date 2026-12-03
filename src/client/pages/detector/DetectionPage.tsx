import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Download, Printer, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import type { MessageKey } from '../../i18n/en';
import { Alert, Badge, Button, Card, ConfirmDialog, Skeleton, Spinner, Tabs, cx } from '../../components/ui';
import { PageHeader } from '../../components/app/domain';
import { classTone } from './DetectorPage';

interface Normalized {
  classification: string;
  scores: { ai: number | null; human: number | null; mixed: number | null };
  scoreSemantics: 'class_probability' | 'share_of_words' | 'ai_score';
  aiShare?: number | null;
  confidence: string | null;
  providerMessage: string | null;
  providerVersion: string | null;
  subclass: { kind: string; label: string; message: string | null } | null;
  paragraphs: Array<{ index: number; text: string; sentenceStart: number; sentenceCount: number; providerLabel: string | null; meanSentenceProbability: number | null; highlightedSentences: number }>;
  sentences: Array<{ index: number; paragraphIndex: number; text: string; aiProbability: number | null; providerScore: number | null; highlighted: boolean; masked: boolean }>;
  derivedFields: string[];
}
interface Detection {
  id: string; title: string; source: string; submission_id: string | null; language: string | null; word_count: number; char_count: number;
  provider: string; provider_model: string | null; status: string; error: string | null; classification: string | null;
  result: Normalized | null; raw_response: unknown; warnings: string[]; created_at: string; completed_at: string | null;
  explanation: { overview: string; observations: string[]; limitations: string[]; suggested_next_steps: string[] } | null; explanation_model: string | null;
}

function ScoreBar({ label, value, tone }: { label: string; value: number | null; tone: string }) {
  const { fmtNumber } = useI18n();
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm"><span>{label}</span><span className="tabular font-medium">{value === null ? '—' : fmtNumber(value, { style: 'percent', maximumFractionDigits: 1 })}</span></div>
      <div className="h-2 overflow-hidden rounded-full bg-sunken" aria-hidden><div className={cx('h-full rounded-full', tone)} style={{ width: `${Math.round((value ?? 0) * 100)}%` }} /></div>
    </div>
  );
}

function sentenceClass(s: Normalized['sentences'][number]) {
  if (s.masked) return 'text-subtle';
  if (s.highlighted) return 'bg-danger-soft underline decoration-danger/50 decoration-2 underline-offset-4';
  if (s.aiProbability !== null && s.aiProbability >= 0.5) return 'bg-warning-soft';
  return '';
}

export default function DetectionPage() {
  const { id } = useParams();
  const { t, tCode, fmtDate, fmtNumber, errorMessage } = useI18n();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [view, setView] = useState<'sentences' | 'paragraphs'>('sentences');
  const [confirm, setConfirm] = useState(false);
  const q = useQuery({
    queryKey: ['detection', id],
    queryFn: () => api<Detection>(`/detections/${id}`),
    refetchInterval: (qq) => (qq.state.data && ['queued', 'running'].includes(qq.state.data.status) ? 2000 : false),
  });
  const explain = useMutation({
    mutationFn: () => api(`/detections/${id}/explain`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['detection', id] }),
  });
  const del = useMutation({ mutationFn: () => api(`/detections/${id}`, { method: 'DELETE' }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['detections'] }); navigate('/detector'); } });

  if (q.isLoading) return <Skeleton className="h-80" />;
  if (q.isError || !q.data) return <Alert tone="danger">{errorMessage(q.error)}</Alert>;
  const d = q.data;
  const n = d.result;
  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ id: d.id, title: d.title, created_at: d.created_at, provider: d.provider, provider_version: d.provider_model, language: d.language, word_count: d.word_count, warnings: d.warnings, result: d.result, explanation: d.explanation, raw_response: d.raw_response }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `detection-${d.id.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const semantic = n?.scoreSemantics === 'share_of_words';

  return (
    <div className="print-full">
      <PageHeader
        eyebrow={<Link to="/detector" className="hover:text-primary no-print">{t('det.title')}</Link>}
        title={d.title}
        subtitle={<span className="text-xs">{fmtDate(d.created_at)} · {t('det.provider', { provider: d.provider })}{d.provider_model ? ` (${d.provider_model})` : ''} · {t('det.words', { count: fmtNumber(d.word_count) })}{d.language ? ` · ${d.language}` : ''}</span>}
        actions={<div className="no-print flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" icon={<Printer className="size-4" />} onClick={() => window.print()} disabled={d.status !== 'completed'}>{t('common.print')}</Button>
          <Button variant="secondary" size="sm" icon={<Download className="size-4" />} onClick={exportJson} disabled={d.status !== 'completed'}>{t('common.exportJson')}</Button>
          <Button variant="ghost" size="sm" icon={<Trash2 className="size-4" />} onClick={() => setConfirm(true)}>{t('common.delete')}</Button>
        </div>}
      />
      {['queued', 'running'].includes(d.status) ? <Spinner label={t('det.analyzing')} /> : null}
      {d.status === 'failed' ? <Alert tone="danger" title={t('det.failed')}>{tCode('err', d.error?.split(':')[0], d.error ?? '')}</Alert> : null}

      {n ? (
        <div className="flex flex-col gap-5">
          <Alert tone="warning"><span className="font-medium">{t('det.warn.detector_not_proof')}</span> {t('det.disclaimer')}</Alert>
          <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
            <Card className="p-5">
              <Badge tone={classTone(n.classification) as 'neutral'} className="text-sm">{tCode('det.class', n.classification)}</Badge>
              {n.providerMessage ? <p className="mt-3 leading-relaxed">{n.providerMessage}</p> : null}
              {n.subclass?.message ? <p className="mt-1 text-sm text-muted">{n.subclass.message}</p> : null}
              {n.confidence ? <p className="mt-3 text-sm text-muted">{t('det.confidence', { level: n.confidence })}</p> : null}
              {n.scoreSemantics === 'ai_score' ? (
                <div className="mt-5 flex flex-col gap-3">
                  <ScoreBar label={t('det.score.aiDocument')} value={n.scores.ai} tone="bg-danger" />
                  <ScoreBar label={t('det.score.aiShare')} value={n.aiShare ?? null} tone="bg-warning" />
                </div>
              ) : (
                <div className="mt-5 flex flex-col gap-3">
                  <ScoreBar label={t('det.score.ai')} value={n.scores.ai} tone="bg-danger" />
                  <ScoreBar label={semantic ? t('det.score.uncertain') : t('det.score.mixed')} value={n.scores.mixed} tone="bg-warning" />
                  <ScoreBar label={t('det.score.human')} value={n.scores.human} tone="bg-success" />
                </div>
              )}
              <p className="mt-3 text-xs text-subtle">{t(`det.semantics.${n.scoreSemantics}` as MessageKey)}</p>
            </Card>
            <Card className="p-5">
              <h2 className="mb-2 text-sm font-semibold">{t('det.limitations')}</h2>
              <ul className="flex flex-col gap-2 text-sm">
                {d.warnings.map((w) => <li key={w} className="flex gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />{tCode('det.warn', w)}</li>)}
              </ul>
              <div className="mt-5 border-t border-line pt-4 no-print">
                {d.explanation ? null : <Button variant="subtle" icon={<Sparkles className="size-4" />} onClick={() => explain.mutate()} loading={explain.isPending}>{t('det.explain')}</Button>}
                {explain.isError ? <Alert tone="danger" className="mt-2">{errorMessage(explain.error)}</Alert> : null}
              </div>
            </Card>
          </div>

          {d.explanation ? (
            <Card className="p-5">
              <h2 className="text-base font-semibold">{t('det.explanation')}</h2>
              <p className="mt-2 leading-relaxed">{d.explanation.overview}</p>
              <div className="mt-4 grid gap-5 md:grid-cols-3">
                {([['det.observations', d.explanation.observations], ['det.limitations', d.explanation.limitations], ['det.nextSteps', d.explanation.suggested_next_steps]] as const).map(([k, items]) => (
                  <div key={k}><h3 className="mb-1.5 text-sm font-semibold text-muted">{t(k)}</h3><ul className="flex list-disc flex-col gap-1 ps-5 text-sm leading-relaxed">{items.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
                ))}
              </div>
              <p className="mt-4 text-xs text-subtle">{t('common.aiGenerated')}{d.explanation_model ? ` · ${d.explanation_model}` : ''}</p>
            </Card>
          ) : null}

          <Card className="p-5">
            <Tabs label={t('det.sentences')} value={view} onChange={setView} className="mb-4" tabs={[{ id: 'sentences', label: t('det.sentences') }, { id: 'paragraphs', label: t('det.paragraphs') }]} />
            {view === 'sentences' ? (
              <>
                <div className="mb-3 flex flex-wrap items-center gap-3 text-xs text-muted">
                  <span className="font-medium">{t('det.legend')}:</span>
                  <span className="rounded-xs bg-danger-soft px-1.5 underline decoration-danger/50 decoration-2">{t('det.highlighted')}</span>
                  {!semantic ? <span className="rounded-xs bg-warning-soft px-1.5">≥ 50% AI</span> : null}
                </div>
                <div className="quote-text flex flex-col gap-3 text-[15px]" dir="auto">
                  {n.paragraphs.map((p) => (
                    <p key={p.index}>
                      {n.sentences.filter((s) => s.paragraphIndex === p.index).map((s) => (
                        <span key={s.index} className={cx('rounded-xs px-0.5', sentenceClass(s))} title={s.aiProbability !== null ? `AI ${fmtNumber(s.aiProbability, { style: 'percent', maximumFractionDigits: 0 })}` : s.providerScore !== null ? `score ${s.providerScore.toFixed(2)}` : undefined}>
                          {s.text}{' '}
                        </span>
                      ))}
                    </p>
                  ))}
                </div>
              </>
            ) : (
              <div className="overflow-x-auto scroll-thin">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="border-b border-line text-xs text-muted">
                    <tr><th className="py-2 text-start font-medium">#</th><th className="py-2 text-start font-medium">{t('mat.summary')}</th><th className="py-2 text-start font-medium">{t('det.highlighted')}</th><th className="py-2 text-start font-medium">{semantic ? 'Label' : t('det.meanProb')}</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {n.paragraphs.map((p) => (
                      <tr key={p.index} className="align-top">
                        <td className="py-2 pe-2 tabular text-muted">{p.index + 1}</td>
                        <td className="py-2 pe-3"><p className="line-clamp-2" dir="auto">{p.text}</p></td>
                        <td className="py-2 tabular">{p.highlightedSentences}/{p.sentenceCount}</td>
                        <td className="py-2 tabular">{p.providerLabel ?? (p.meanSentenceProbability === null ? '—' : fmtNumber(p.meanSentenceProbability, { style: 'percent', maximumFractionDigits: 0 }))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {n.derivedFields.length ? <p className="mt-2 text-xs text-subtle">{n.derivedFields.includes('paragraphs') ? t('det.derivedParagraphs') : t('det.meanProb')}</p> : null}
              </div>
            )}
          </Card>

          <details className="no-print rounded-lg border border-line bg-surface p-4">
            <summary className="cursor-pointer text-sm font-medium text-muted">{t('det.raw')}</summary>
            <pre className="ltr-run mt-3 max-h-96 overflow-auto rounded-md bg-sunken p-3 text-[11px] scroll-thin">{JSON.stringify(d.raw_response, null, 2)}</pre>
          </details>
        </div>
      ) : null}
      <ConfirmDialog open={confirm} title={t('common.delete')} body={t('det.deleteConfirm')} confirmLabel={t('common.delete')} danger loading={del.isPending} onConfirm={() => del.mutate()} onCancel={() => setConfirm(false)} />
    </div>
  );
}
