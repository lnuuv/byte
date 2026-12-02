import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, FileText, ShieldQuestion } from 'lucide-react';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { publicConfig } from '../../lib/supabase';
import type { MessageKey } from '../../i18n/en';
import { Alert, Badge, Button, Checkbox, Dialog, EmptyState, Field, Input, Select, Skeleton } from '../../components/ui';
import { FileDrop, PageHeader } from '../../components/app/domain';
import { useMeta } from '../../components/app/AppShell';
import { unitLabel } from '../knowledge/KnowledgePage';

interface AssignmentListItem {
  id: string; title: string; status: string; unit_id: string | null; created_at: string;
  units: { unit_number: number; title_en: string | null; title_ar: string | null } | null;
  criteria_count: number; criteria_unverified: number; submissions_count: number;
}

export function NewAssignmentDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, locale, errorMessage } = useI18n();
  const meta = useMeta();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [unitId, setUnitId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [authority, setAuthority] = useState('institutional');
  const [addToKb, setAddToKb] = useState(true);
  const create = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.append('title', title.trim());
      fd.append('unitId', unitId);
      fd.append('briefAuthority', authority);
      fd.append('addBriefToKnowledgeBase', String(addToKb));
      if (file) fd.append('brief', file);
      return api<{ assignment: { id: string } }>('/assignments', { form: fd, longRunning: true });
    },
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['assignments'] });
      onClose();
      navigate(`/assignments/${r.assignment.id}`);
    },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (title.trim()) create.mutate(); };
  return (
    <Dialog open={open} onClose={onClose} title={t('asg.new')} size="lg" footer={
      <>
        <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
        <Button type="submit" form="asg-new" loading={create.isPending} disabled={!title.trim()}>{t('common.create')}</Button>
      </>
    }>
      <form id="asg-new" onSubmit={submit} className="flex flex-col gap-4">
        <FileDrop file={file} onFile={(f) => { setFile(f); if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, '')); }} label={t('asg.form.brief')} maxMb={publicConfig?.maxUploadMb ?? 40} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('asg.form.title')} htmlFor="asg-title" required>
            <Input id="asg-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} required />
          </Field>
          <Field label={t('kb.form.unit')} htmlFor="asg-unit">
            <Select id="asg-unit" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
              <option value="">{t('common.none')}</option>
              {(meta.data?.units ?? []).map((u) => <option key={u.id} value={u.id}>{unitLabel(u, locale)}</option>)}
            </Select>
          </Field>
          <Field label={t('asg.form.briefAuthority')} htmlFor="asg-auth">
            <Select id="asg-auth" value={authority} onChange={(e) => setAuthority(e.target.value)}>
              {['official', 'institutional', 'teacher'].map((x) => <option key={x} value={x}>{t(`authority.${x}` as MessageKey)}</option>)}
            </Select>
          </Field>
        </div>
        <Checkbox label={t('asg.form.addToKb')} checked={addToKb} onChange={setAddToKb} />
        {create.isError ? <Alert tone="danger">{errorMessage(create.error)}</Alert> : null}
      </form>
    </Dialog>
  );
}

export default function AssignmentsPage() {
  const { t, locale, tCode, fmtDate } = useI18n();
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(params.get('new') === '1');
  useEffect(() => { if (params.get('new')) setParams({}, { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useQuery({ queryKey: ['assignments'], queryFn: () => api<AssignmentListItem[]>('/assignments'), refetchInterval: (q) => (q.state.data?.some((a) => a.status === 'analyzing') ? 4000 : false) });
  return (
    <div>
      <PageHeader title={t('asg.title')} subtitle={t('asg.subtitle')} actions={<Button icon={<FilePlus2 className="size-4" />} onClick={() => setOpen(true)}>{t('asg.new')}</Button>} />
      {list.isLoading ? (
        <div className="grid gap-3 md:grid-cols-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-32" />)}</div>
      ) : list.data && list.data.length === 0 ? (
        <EmptyState icon={<FileText className="size-5" />} title={t('asg.empty')} body={t('asg.emptyBody')} action={<Button icon={<FilePlus2 className="size-4" />} onClick={() => setOpen(true)}>{t('asg.new')}</Button>} />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {(list.data ?? []).map((a) => (
            <li key={a.id}>
              <Link to={`/assignments/${a.id}`} className="flex h-full flex-col rounded-lg border border-line bg-surface p-4 shadow-1 transition-[border-color,transform] duration-[var(--dur-small)] hover:-translate-y-0.5 hover:border-primary/40">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="font-display text-[15px] font-semibold leading-snug">{a.title}</h2>
                  <Badge tone={a.status === 'analyzed' ? 'success' : a.status === 'failed' ? 'danger' : a.status === 'analyzing' ? 'info' : 'neutral'}>{tCode('asg.status', a.status)}</Badge>
                </div>
                {a.units ? <p className="mt-1 text-xs text-muted">{unitLabel(a.units, locale)}</p> : null}
                <div className="mt-auto flex flex-wrap items-center gap-2 pt-4 text-xs text-muted">
                  <span>{t('asg.criteriaCount', { count: a.criteria_count })}</span>
                  <span aria-hidden>·</span>
                  <span>{t('asg.submissionsCount', { count: a.submissions_count })}</span>
                  {a.criteria_unverified > 0 ? <Badge tone="warning" icon={<ShieldQuestion className="size-3" aria-hidden />}>{a.criteria_unverified}</Badge> : null}
                  <span className="ms-auto">{fmtDate(a.created_at, false)}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <NewAssignmentDialog open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
