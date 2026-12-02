import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import type { DocumentRow, Segment } from '../../lib/types';
import type { MessageKey } from '../../i18n/en';
import { Alert, Badge, Button, Card, Checkbox, ConfirmDialog, Field, IconButton, Input, Select, Skeleton, Spinner, useToast } from '../../components/ui';
import { AuthorityBadge, DocStatusBadge, PageHeader } from '../../components/app/domain';
import { useMeta } from '../../components/app/AppShell';
import { KB_TYPES, unitLabel } from './KnowledgePage';

export function SegmentView({ seg, highlight }: { seg: Segment; highlight?: boolean }) {
  const { t } = useI18n();
  const loc = seg.page_number ? `${t('common.page')}${seg.page_number} ${t('common.paragraph')}${seg.para_in_page}` : `${t('common.paragraph')}${seg.para_index}`;
  if (seg.kind === 'image') {
    return <p id={`seg-${seg.seq}`} className="my-2 rounded-sm border border-dashed border-line-strong px-3 py-2 text-xs text-muted">🖼 {seg.text}</p>;
  }
  const Tag = seg.kind === 'heading' ? 'h3' : 'p';
  return (
    <div id={`seg-${seg.seq}`} className={`group grid grid-cols-[3.6rem_1fr] gap-2 scroll-mt-24 rounded-sm ${highlight ? 'bg-highlight' : ''}`}>
      <span className="pt-1 text-end font-mono text-[10.5px] leading-6 text-subtle tabular ltr-run" aria-label={loc}>{loc}</span>
      <Tag className={seg.kind === 'heading' ? 'pt-2 font-display text-[15px] font-semibold' : `quote-text text-[14.5px] ${seg.kind === 'list_item' ? 'ps-3' : ''} ${seg.kind === 'table_row' ? 'rounded-xs bg-sunken/70 px-2 text-[13.5px]' : ''}`}>
        {seg.text}
      </Tag>
    </div>
  );
}

export default function DocumentPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const { t, tCode, locale, errorMessage, fmtNumber, fmtDate } = useI18n();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useMeta();
  const page = params.get('page') ? Number(params.get('page')) : null;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [edit, setEdit] = useState<Partial<{ title: string; docType: string; authority: string; unitId: string; inKnowledgeBase: boolean }> | null>(null);

  const doc = useQuery({
    queryKey: ['document', id],
    queryFn: () => api<DocumentRow>(`/documents/${id}`),
    refetchInterval: (q) => (q.state.data && !['ready', 'failed'].includes(q.state.data.status) ? 2500 : false),
  });
  const ready = doc.data?.status === 'ready';
  const paged = doc.data?.page_source !== 'none' && (doc.data?.page_count ?? 0) > 0;

  const pageSegs = useQuery({
    queryKey: ['segments', id, 'page', page],
    queryFn: () => api<Segment[]>(`/documents/${id}/segments?page=${page}`),
    enabled: ready && paged && page !== null,
  });
  const allSegs = useInfiniteQuery({
    queryKey: ['segments', id, 'all'],
    queryFn: ({ pageParam }) => api<Segment[]>(`/documents/${id}/segments?from=${pageParam}&limit=200`),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.length === 200 ? last[last.length - 1]!.seq + 1 : undefined),
    enabled: ready && (!paged || page === null),
  });
  const segments = useMemo(() => (paged && page !== null ? pageSegs.data ?? [] : allSegs.data?.pages.flat() ?? []), [paged, page, pageSegs.data, allSegs.data]);

  useEffect(() => {
    if (ready && paged && page === null) setParams({ page: '1' }, { replace: true });
  }, [ready, paged, page, setParams]);

  const reprocess = useMutation({
    mutationFn: () => api(`/documents/${id}/reprocess`, { method: 'POST', longRunning: true }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['document', id] }); toast.push('info', t('kb.uploaded')); },
    onError: (e) => toast.push('danger', errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => api(`/documents/${id}`, { method: 'DELETE' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['documents'] }); navigate('/knowledge'); },
    onError: (e) => toast.push('danger', errorMessage(e)),
  });
  const save = useMutation({
    mutationFn: (patch: NonNullable<typeof edit>) => api<DocumentRow>(`/documents/${id}`, { method: 'PATCH', body: { ...patch, unitId: patch.unitId === '' ? null : patch.unitId } }),
    onSuccess: (d) => { qc.setQueryData(['document', id], d); void qc.invalidateQueries({ queryKey: ['documents'] }); setEdit(null); toast.push('success', t('set.saved')); },
    onError: (e) => toast.push('danger', errorMessage(e)),
  });
  const download = async () => {
    try {
      const { url } = await api<{ url: string }>(`/documents/${id}/download`);
      window.open(url, '_blank', 'noopener');
    } catch (e) { toast.push('danger', errorMessage(e)); }
  };

  if (doc.isLoading) return <Skeleton className="h-64" />;
  if (doc.isError || !doc.data) return <Alert tone="danger">{errorMessage(doc.error)}</Alert>;
  const d = doc.data;
  const pageCount = d.page_count ?? 0;
  const go = (p: number) => setParams({ page: String(Math.min(Math.max(p, 1), pageCount)) });

  return (
    <div>
      <PageHeader
        eyebrow={<Link to="/knowledge" className="hover:text-primary">{t('kb.title')}</Link>}
        title={d.title}
        subtitle={<span className="flex flex-wrap items-center gap-2"><span>{t(`doctype.${d.doc_type}` as MessageKey)}</span><AuthorityBadge authority={d.authority} /><DocStatusBadge status={d.status} detail={d.status_detail} /></span>}
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<Download className="size-4" />} onClick={download}>{t('common.download')}</Button>
            <Button variant="secondary" size="sm" icon={<RefreshCw className="size-4" />} onClick={() => reprocess.mutate()} loading={reprocess.isPending} disabled={!['ready', 'failed'].includes(d.status)}>{t('kb.reprocess')}</Button>
            <Button variant="ghost" size="sm" icon={<Trash2 className="size-4" />} onClick={() => setConfirmDelete(true)}>{t('common.delete')}</Button>
          </>
        }
      />

      {d.status === 'failed' ? <Alert tone="danger" className="mb-4" title={t('status.failed')}>{tCode('err', d.status_detail, d.error_message ?? '')}</Alert> : null}
      {!['ready', 'failed'].includes(d.status) ? <div className="mb-4"><Spinner label={tCode('status', d.status)} /></div> : null}

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <Card className="min-w-0 p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
            <h2 className="text-[15px] font-semibold">{t('kb.viewer.title')}</h2>
            {paged && ready ? (
              <div className="flex items-center gap-1">
                <IconButton label={t('common.back')} onClick={() => go((page ?? 1) - 1)} disabled={(page ?? 1) <= 1}><ChevronRight className="size-4 rtl:rotate-0 ltr:rotate-180" /></IconButton>
                <label className="flex items-center gap-1.5 text-sm">
                  <span className="text-muted">{t('kb.viewer.goToPage')}</span>
                  <Input type="number" min={1} max={pageCount} value={page ?? 1} onChange={(e) => go(Number(e.target.value))} className="h-8 w-20 text-center tabular" />
                  <span className="text-muted tabular">/ {pageCount}</span>
                </label>
                <IconButton label={t('common.open')} onClick={() => go((page ?? 1) + 1)} disabled={(page ?? 1) >= pageCount}><ChevronLeft className="size-4 rtl:rotate-0 ltr:rotate-180" /></IconButton>
              </div>
            ) : null}
          </div>
          <div className="max-h-[70vh] overflow-y-auto px-3 py-4 scroll-thin sm:px-5" lang={d.language === 'en' ? 'en' : 'ar'}>
            {!ready ? <p className="text-sm text-muted">{tCode('status', d.status)}</p> : (pageSegs.isLoading || allSegs.isLoading) ? <Skeleton className="h-40" /> : (
              <div className="flex flex-col gap-1.5">
                {segments.map((s) => <SegmentView key={s.id} seg={s} />)}
                {!paged && allSegs.hasNextPage ? <Button variant="secondary" size="sm" className="mt-3 self-center" onClick={() => void allSegs.fetchNextPage()} loading={allSegs.isFetchingNextPage}>{t('kb.viewer.loadMore')}</Button> : null}
              </div>
            )}
          </div>
        </Card>

        <aside className="flex flex-col gap-4">
          <Card className="p-4 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
              <dt className="text-muted">{t('kb.col.size')}</dt>
              <dd className="tabular">{d.page_count ? `${fmtNumber(d.page_count)} ${t('common.pages')} · ` : ''}{fmtNumber(d.segment_count)} ¶ · {fmtNumber(d.chunk_count)}</dd>
              <dt className="text-muted">{t('common.language')}</dt><dd>{d.language ?? '—'}</dd>
              <dt className="text-muted">{t('kb.file')}</dt><dd className="truncate ltr-run">{d.original_filename}</dd>
              <dt className="text-muted">{t('common.added')}</dt><dd>{fmtDate(d.created_at)}</dd>
            </dl>
            <p className="mt-3 text-xs text-muted">{d.page_source === 'pdf' ? t('kb.viewer.pageSourcePdf') : d.page_source === 'word_rendered' ? t('kb.viewer.pageSourceWord') : t('kb.viewer.pageSourceNone')}</p>
            <p className="mt-2"><Badge tone={d.in_knowledge_base ? 'primary' : 'neutral'}>{d.in_knowledge_base ? t('kb.inKb') : t('kb.notInKb')}</Badge></p>
          </Card>
          {d.extraction_notes?.length ? (
            <Card className="p-4">
              <h3 className="mb-2 text-sm font-semibold">{t('kb.viewer.notes')}</h3>
              <ul className="flex list-disc flex-col gap-1.5 ps-4 text-xs text-muted">
                {d.extraction_notes.map((n, i) => <li key={i}>{tCode('note', n.code, n.code).replace('{pages}', String(n.detail?.pages ?? ''))}</li>)}
              </ul>
            </Card>
          ) : null}
          <Card className="p-4">
            {edit ? (
              <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(edit); }}>
                <Field label={t('kb.form.title')} htmlFor="ed-title"><Input id="ed-title" value={edit.title ?? d.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
                <Field label={t('kb.form.type')} htmlFor="ed-type">
                  <Select id="ed-type" value={edit.docType ?? d.doc_type} onChange={(e) => setEdit({ ...edit, docType: e.target.value })}>
                    {KB_TYPES.map((x) => <option key={x} value={x}>{t(`doctype.${x}` as MessageKey)}</option>)}
                  </Select>
                </Field>
                <Field label={t('kb.form.authority')} htmlFor="ed-auth">
                  <Select id="ed-auth" value={edit.authority ?? d.authority} onChange={(e) => setEdit({ ...edit, authority: e.target.value })}>
                    {['official', 'published', 'institutional', 'teacher', 'historical'].map((x) => <option key={x} value={x}>{t(`authority.${x}` as MessageKey)}</option>)}
                  </Select>
                </Field>
                <Field label={t('kb.form.unit')} htmlFor="ed-unit">
                  <Select id="ed-unit" value={edit.unitId ?? d.unit_id ?? ''} onChange={(e) => setEdit({ ...edit, unitId: e.target.value })}>
                    <option value="">{t('kb.form.unitAny')}</option>
                    {(meta.data?.units ?? []).map((u) => <option key={u.id} value={u.id}>{unitLabel(u, locale)}</option>)}
                  </Select>
                </Field>
                <Checkbox label={t('kb.form.inKb')} checked={edit.inKnowledgeBase ?? d.in_knowledge_base} onChange={(v) => setEdit({ ...edit, inKnowledgeBase: v })} />
                <div className="flex justify-end gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setEdit(null)}>{t('common.cancel')}</Button>
                  <Button type="submit" size="sm" loading={save.isPending}>{t('common.save')}</Button>
                </div>
              </form>
            ) : (
              <Button variant="secondary" size="sm" className="w-full" onClick={() => setEdit({})}>{t('common.edit')}</Button>
            )}
          </Card>
        </aside>
      </div>
      <ConfirmDialog open={confirmDelete} title={t('common.delete')} body={t('kb.deleteConfirm', { title: d.title })} confirmLabel={t('common.delete')} danger loading={remove.isPending} onConfirm={() => remove.mutate()} onCancel={() => setConfirmDelete(false)} />
    </div>
  );
}
