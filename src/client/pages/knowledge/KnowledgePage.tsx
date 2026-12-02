import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpenText, FileText, Search, Upload } from 'lucide-react';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { publicConfig } from '../../lib/supabase';
import type { Citation, DocumentRow } from '../../lib/types';
import type { MessageKey } from '../../i18n/en';
import { Alert, Badge, Button, Card, Checkbox, Dialog, EmptyState, Field, Input, Select, Skeleton, Textarea, useToast } from '../../components/ui';
import { AuthorityBadge, DocStatusBadge, FileDrop, PageHeader } from '../../components/app/domain';
import { useMeta } from '../../components/app/AppShell';

export const KB_TYPES = ['specification', 'assessment_criteria', 'textbook', 'assignment_brief', 'teaching_material', 'assessment_example', 'assessment_template', 'guidance', 'other'] as const;
const AUTHORITIES = ['official', 'published', 'institutional', 'teacher', 'historical'] as const;
const DEFAULT_AUTHORITY: Record<string, (typeof AUTHORITIES)[number]> = {
  specification: 'official', assessment_criteria: 'official', textbook: 'published', assignment_brief: 'institutional',
  teaching_material: 'teacher', assessment_example: 'historical', assessment_template: 'institutional', guidance: 'institutional', other: 'teacher',
};

export function unitLabel(u: { unit_number: number; title_ar: string | null; title_en: string | null }, locale: string) {
  return `${locale === 'ar' ? 'الوحدة' : 'Unit'} ${u.unit_number}: ${(locale === 'ar' ? u.title_ar : u.title_en) ?? u.title_en ?? u.title_ar ?? ''}`;
}

function UploadDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, locale, errorMessage } = useI18n();
  const meta = useMeta();
  const qc = useQueryClient();
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [docType, setDocType] = useState<string>('textbook');
  const [authority, setAuthority] = useState<string>('published');
  const [unitId, setUnitId] = useState('');
  const [inKb, setInKb] = useState(true);
  const mutation = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.append('file', file!);
      fd.append('title', title.trim() || file!.name.replace(/\.[^.]+$/, ''));
      if (description.trim()) fd.append('description', description.trim());
      fd.append('docType', docType);
      fd.append('authority', authority);
      fd.append('unitId', unitId);
      fd.append('inKnowledgeBase', String(inKb));
      return api<{ jobId: string }>('/documents', { form: fd, longRunning: true });
    },
    onSuccess: () => {
      toast.push('success', t('kb.uploaded'));
      void qc.invalidateQueries({ queryKey: ['documents'] });
      setFile(null); setTitle(''); setDescription('');
      onClose();
    },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (file) mutation.mutate(); };
  return (
    <Dialog open={open} onClose={onClose} title={t('kb.upload')} size="lg" footer={
      <>
        <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
        <Button type="submit" form="kb-upload" disabled={!file} loading={mutation.isPending} icon={<Upload className="size-4" />}>{t('kb.upload')}</Button>
      </>
    }>
      <form id="kb-upload" onSubmit={submit} className="flex flex-col gap-4">
        <FileDrop file={file} onFile={(f) => { setFile(f); if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, '')); }} label={t('kb.form.file', { mb: publicConfig?.maxUploadMb ?? 40 })} maxMb={publicConfig?.maxUploadMb ?? 40} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('kb.form.title')} htmlFor="kb-title" required>
            <Input id="kb-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} required />
          </Field>
          <Field label={t('kb.form.type')} htmlFor="kb-type">
            <Select id="kb-type" value={docType} onChange={(e) => { setDocType(e.target.value); setAuthority(DEFAULT_AUTHORITY[e.target.value] ?? 'teacher'); }}>
              {KB_TYPES.map((x) => <option key={x} value={x}>{t(`doctype.${x}` as MessageKey)}</option>)}
            </Select>
          </Field>
          <Field label={t('kb.form.authority')} htmlFor="kb-auth" hint={t('kb.form.authorityHint')}>
            <Select id="kb-auth" value={authority} onChange={(e) => setAuthority(e.target.value)}>
              {AUTHORITIES.map((x) => <option key={x} value={x}>{t(`authority.${x}` as MessageKey)}</option>)}
            </Select>
          </Field>
          <Field label={t('kb.form.unit')} htmlFor="kb-unit">
            <Select id="kb-unit" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
              <option value="">{t('kb.form.unitAny')}</option>
              {(meta.data?.units ?? []).map((u) => <option key={u.id} value={u.id}>{unitLabel(u, locale)}</option>)}
            </Select>
          </Field>
        </div>
        <Field label={t('kb.form.description')} htmlFor="kb-desc" optionalLabel={t('common.optional')}>
          <Textarea id="kb-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={2} />
        </Field>
        <Checkbox label={t('kb.form.inKb')} checked={inKb} onChange={setInKb} />
        {mutation.isError ? <Alert tone="danger">{errorMessage(mutation.error)}</Alert> : null}
      </form>
    </Dialog>
  );
}

function SearchPanel() {
  const { t, errorMessage } = useI18n();
  const [query, setQuery] = useState('');
  const search = useMutation({
    mutationFn: (q: string) => api<{ mode: 'hybrid' | 'keyword'; results: Array<Citation & { content: string; score: number }> }>('/knowledge/search', { body: { query: q, limit: 8 } }),
  });
  return (
    <Card className="p-5">
      <h2 className="mb-3 text-[15px] font-semibold">{t('kb.searchTitle')}</h2>
      <form onSubmit={(e) => { e.preventDefault(); if (query.trim().length >= 2) search.mutate(query.trim()); }} className="flex gap-2">
        <label htmlFor="kb-search" className="sr-only">{t('kb.searchTitle')}</label>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
          <Input id="kb-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('kb.searchPlaceholder')} className="ps-9" />
        </div>
        <Button type="submit" loading={search.isPending} disabled={query.trim().length < 2}>{t('common.search')}</Button>
      </form>
      {search.isError ? <Alert tone="danger" className="mt-3">{errorMessage(search.error)}</Alert> : null}
      {search.data ? (
        <div className="mt-4">
          <p className="mb-2 text-xs text-muted">{search.data.mode === 'hybrid' ? t('kb.searchMode.hybrid') : t('kb.searchMode.keyword')}</p>
          {search.data.results.length === 0 ? <p className="text-sm text-muted">{t('kb.noResults')}</p> : (
            <ol className="flex flex-col gap-3">
              {search.data.results.map((r) => (
                <li key={r.ref} className="rounded-md border border-line p-3">
                  <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs">
                    <Link to={`/knowledge/${r.documentId}${r.pageStart ? `?page=${r.pageStart}` : ''}`} className="font-medium text-ink hover:text-primary">{r.documentTitle}</Link>
                    {r.pageStart ? <Badge>{t('common.page')} <span className="tabular">{r.pageStart}{r.pageEnd && r.pageEnd !== r.pageStart ? `–${r.pageEnd}` : ''}</span></Badge> : null}
                    <AuthorityBadge authority={r.authority} />
                  </div>
                  {r.heading ? <p className="mb-1 text-xs font-medium text-muted">{r.heading}</p> : null}
                  <p className="quote-text line-clamp-4 text-sm text-ink">{r.content.replace(/^##\s*/gm, '')}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      ) : null}
    </Card>
  );
}

export default function KnowledgePage() {
  const { t, locale, fmtNumber } = useI18n();
  const [params, setParams] = useSearchParams();
  const [uploadOpen, setUploadOpen] = useState(params.get('upload') === '1');
  const [type, setType] = useState('');
  const meta = useMeta();
  useEffect(() => { if (params.get('upload')) setParams({}, { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const docs = useQuery({
    queryKey: ['documents', 'knowledge', type],
    queryFn: () => api<DocumentRow[]>(`/documents?purpose=knowledge${type ? `&type=${type}` : ''}`),
    refetchInterval: (q) => (q.state.data?.some((d) => !['ready', 'failed'].includes(d.status)) ? 3000 : false),
  });
  const hasOfficial = docs.data?.some((d) => d.authority === 'official' && d.status === 'ready');
  const units = new Map((meta.data?.units ?? []).map((u) => [u.id, u]));

  return (
    <div>
      <PageHeader title={t('kb.title')} subtitle={t('kb.subtitle')} actions={<Button icon={<Upload className="size-4" />} onClick={() => setUploadOpen(true)}>{t('kb.upload')}</Button>} />
      {docs.data && docs.data.length > 0 && !hasOfficial && !type ? <Alert tone="info" className="mb-5">{t('kb.missingOfficial')}</Alert> : null}
      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <section aria-labelledby="kb-docs">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="kb-docs" className="sr-only">{t('kb.title')}</h2>
            <Select aria-label={t('kb.filterType')} value={type} onChange={(e) => setType(e.target.value)} className="h-9 max-w-56">
              <option value="">{t('common.all')}</option>
              {KB_TYPES.map((x) => <option key={x} value={x}>{t(`doctype.${x}` as MessageKey)}</option>)}
            </Select>
          </div>
          {docs.isLoading ? (
            <div className="flex flex-col gap-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-16" />)}</div>
          ) : docs.data && docs.data.length === 0 ? (
            <EmptyState icon={<BookOpenText className="size-5" />} title={t('kb.empty')} body={t('kb.emptyBody')} action={<Button icon={<Upload className="size-4" />} onClick={() => setUploadOpen(true)}>{t('kb.upload')}</Button>} />
          ) : (
            <ul className="flex flex-col gap-2">
              {(docs.data ?? []).map((d) => (
                <li key={d.id}>
                  <Link to={`/knowledge/${d.id}`} className="flex items-center gap-3 rounded-lg border border-line bg-surface p-3.5 shadow-1 transition-colors hover:border-primary/40">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-sunken text-muted" aria-hidden><FileText className="size-5" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{d.title}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                        <span>{t(`doctype.${d.doc_type}` as MessageKey)}</span>
                        <span aria-hidden>·</span>
                        <AuthorityBadge authority={d.authority} />
                        {d.unit_id && units.get(d.unit_id) ? <span className="truncate">· {unitLabel(units.get(d.unit_id)!, locale)}</span> : null}
                        {d.status === 'ready' ? <span className="tabular">· {d.page_count ? `${fmtNumber(d.page_count)} ${t('common.pages')} · ` : ''}{fmtNumber(d.chunk_count)}</span> : null}
                        {!d.in_knowledge_base ? <Badge>{t('kb.notInKb')}</Badge> : null}
                      </div>
                    </div>
                    <DocStatusBadge status={d.status} detail={d.status_detail} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        <SearchPanel />
      </div>
      <UploadDialog open={uploadOpen} onClose={() => setUploadOpen(false)} />
    </div>
  );
}
