import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, Lock, Upload } from 'lucide-react';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { publicConfig } from '../../lib/supabase';
import { Alert, Badge, Button, Dialog, EmptyState, Field, Input, Select, Skeleton, Tabs } from '../../components/ui';
import { FileDrop, PageHeader } from '../../components/app/domain';

interface AssessmentListItem {
  id: string; status: string; final_grade: string | null; updated_at: string;
  submissions: { id: string; attempt: number; students: { display_name: string; student_ref: string | null } | null; assignments: { id: string; title: string } | null; documents: { status: string } | null };
  counts: { achieved: number; not_achieved: number; needs_review: number; total: number };
}

function NewSubmissionDialog({ open, onClose, presetAssignment }: { open: boolean; onClose: () => void; presetAssignment?: string | null }) {
  const { t, errorMessage } = useI18n();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const assignments = useQuery({ queryKey: ['assignments'], queryFn: () => api<Array<{ id: string; title: string; criteria_count: number }>>('/assignments'), enabled: open });
  const students = useQuery({ queryKey: ['students'], queryFn: () => api<Array<{ id: string; display_name: string; student_ref: string | null }>>('/students'), enabled: open });
  const [assignmentId, setAssignmentId] = useState(presetAssignment ?? '');
  const [studentId, setStudentId] = useState('');
  const [newName, setNewName] = useState('');
  const [studentRef, setStudentRef] = useState('');
  const [attempt, setAttempt] = useState('1');
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => { if (presetAssignment) setAssignmentId(presetAssignment); }, [presetAssignment]);
  const create = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.append('file', file!);
      fd.append('assignmentId', assignmentId);
      if (studentId && studentId !== '__new') fd.append('studentId', studentId);
      else { fd.append('newStudentName', newName.trim()); if (studentRef.trim()) fd.append('studentRef', studentRef.trim()); }
      fd.append('attempt', attempt);
      return api<{ assessmentId: string }>('/submissions', { form: fd, longRunning: true });
    },
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['assessments'] }); onClose(); navigate(`/assessments/${r.assessmentId}`); },
  });
  const isNew = !studentId || studentId === '__new';
  const valid = assignmentId && file && (!isNew || newName.trim());
  const submit = (e: FormEvent) => { e.preventDefault(); if (valid) create.mutate(); };
  return (
    <Dialog open={open} onClose={onClose} title={t('as.new')} size="lg" footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" form="sub-new" disabled={!valid} loading={create.isPending} icon={<Upload className="size-4" />}>{t('common.create')}</Button></>}>
      <form id="sub-new" onSubmit={submit} className="flex flex-col gap-4">
        {assignments.data && assignments.data.length === 0 ? <Alert tone="warning">{t('as.form.noAssignments')} <Link to="/assignments?new=1" className="font-medium underline">{t('asg.new')}</Link></Alert> : null}
        <Field label={t('as.form.assignment')} htmlFor="sub-asg" required>
          <Select id="sub-asg" value={assignmentId} onChange={(e) => setAssignmentId(e.target.value)} required>
            <option value="">—</option>
            {(assignments.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.title} ({t('asg.criteriaCount', { count: a.criteria_count })})</option>)}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('as.form.student')} htmlFor="sub-student">
            <Select id="sub-student" value={studentId} onChange={(e) => setStudentId(e.target.value)}>
              <option value="__new">+ {t('as.form.newStudent')}</option>
              {(students.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.display_name}{s.student_ref ? ` (${s.student_ref})` : ''}</option>)}
            </Select>
          </Field>
          <Field label={t('as.form.attempt')} htmlFor="sub-attempt">
            <Select id="sub-attempt" value={attempt} onChange={(e) => setAttempt(e.target.value)}>
              <option value="1">{t('as.form.attempt1')}</option><option value="2">{t('as.form.attempt2')}</option><option value="3">{t('as.form.attempt3')}</option>
            </Select>
          </Field>
          {isNew ? (
            <>
              <Field label={t('as.form.studentName')} htmlFor="sub-name" required><Input id="sub-name" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={200} required /></Field>
              <Field label={t('as.form.studentRef')} htmlFor="sub-ref" optionalLabel={t('common.optional')}><Input id="sub-ref" dir="ltr" value={studentRef} onChange={(e) => setStudentRef(e.target.value)} maxLength={60} /></Field>
            </>
          ) : null}
        </div>
        <FileDrop file={file} onFile={setFile} label={t('as.form.report')} maxMb={publicConfig?.maxUploadMb ?? 40} />
        <p className="flex items-center gap-1.5 text-xs text-muted"><Lock className="size-3.5" aria-hidden />{t('as.form.privacy')}</p>
        {create.isError ? <Alert tone="danger">{errorMessage(create.error)}</Alert> : null}
      </form>
    </Dialog>
  );
}

export default function AssessmentsPage() {
  const { t, tCode, fmtDate } = useI18n();
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(params.get('new') === '1');
  const [preset] = useState(params.get('assignment'));
  const [filter, setFilter] = useState<'all' | 'review' | 'approved' | 'draft'>(params.get('filter') === 'review' ? 'review' : 'all');
  useEffect(() => { if (params.get('new') || params.get('assignment')) setParams({}, { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const statusParam = filter === 'review' ? 'ready_for_review' : filter === 'approved' ? 'approved' : filter === 'draft' ? 'draft' : '';
  const list = useQuery({
    queryKey: ['assessments', statusParam],
    queryFn: () => api<AssessmentListItem[]>(`/assessments${statusParam ? `?status=${statusParam}` : ''}`),
    refetchInterval: (q) => (q.state.data?.some((a) => a.status === 'analyzing' || a.submissions.documents?.status !== 'ready') ? 4000 : false),
  });
  return (
    <div>
      <PageHeader title={t('as.title')} subtitle={t('as.subtitle')} actions={<Button icon={<Upload className="size-4" />} onClick={() => setOpen(true)}>{t('as.new')}</Button>} />
      <Tabs label={t('as.title')} value={filter} onChange={setFilter} className="mb-4" tabs={[
        { id: 'all', label: t('as.filter.all') }, { id: 'review', label: t('as.filter.review') }, { id: 'draft', label: t('as.filter.draft') }, { id: 'approved', label: t('as.filter.approved') },
      ]} />
      {list.isLoading ? <div className="flex flex-col gap-2">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-16" />)}</div> : list.data && list.data.length === 0 ? (
        <EmptyState icon={<ClipboardCheck className="size-5" />} title={t('as.empty')} body={t('as.emptyBody')} action={<Button icon={<Upload className="size-4" />} onClick={() => setOpen(true)}>{t('as.new')}</Button>} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface shadow-1 scroll-thin">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-line bg-sunken/60 text-start text-xs text-muted">
              <tr>
                <th className="px-4 py-2.5 text-start font-medium">{t('as.form.student')}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t('as.form.assignment')}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t('as.ws.criteria')}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t('kb.col.status')}</th>
                <th className="px-4 py-2.5 text-start font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(list.data ?? []).map((a) => (
                <tr key={a.id} className="hover:bg-sunken/40">
                  <td className="px-4 py-3"><Link to={`/assessments/${a.id}`} className="font-medium hover:text-primary">{a.submissions.students?.display_name}</Link>{a.submissions.attempt > 1 ? <Badge className="ms-2">{a.submissions.attempt === 2 ? t('as.form.attempt2') : t('as.form.attempt3')}</Badge> : null}</td>
                  <td className="max-w-64 truncate px-4 py-3 text-muted">{a.submissions.assignments?.title}</td>
                  <td className="px-4 py-3">
                    {a.counts.total ? (
                      <div className="flex items-center gap-2" aria-label={t('as.counts', { achieved: a.counts.achieved, notAchieved: a.counts.not_achieved, review: a.counts.needs_review })}>
                        <div className="flex h-2 w-24 overflow-hidden rounded-full bg-sunken" aria-hidden>
                          <span className="bg-success" style={{ width: `${(a.counts.achieved / a.counts.total) * 100}%` }} />
                          <span className="bg-warning" style={{ width: `${(a.counts.needs_review / a.counts.total) * 100}%` }} />
                          <span className="bg-danger" style={{ width: `${(a.counts.not_achieved / a.counts.total) * 100}%` }} />
                        </div>
                        <span className="text-xs text-muted tabular">{a.counts.achieved}/{a.counts.total}</span>
                      </div>
                    ) : <span className="text-xs text-subtle">—</span>}
                  </td>
                  <td className="px-4 py-3"><Badge tone={a.status === 'approved' ? 'success' : a.status === 'ready_for_review' ? 'warning' : a.status === 'failed' ? 'danger' : a.status === 'analyzing' ? 'info' : 'neutral'}>{tCode('as.status', a.status)}{a.final_grade ? ` · ${a.final_grade}` : ''}</Badge></td>
                  <td className="px-4 py-3 text-end text-xs text-subtle">{fmtDate(a.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <NewSubmissionDialog open={open} onClose={() => setOpen(false)} presetAssignment={preset} />
    </div>
  );
}
