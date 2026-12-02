import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquarePlus, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import type { ChatMessage, Citation } from '../../lib/types';
import { Alert, Button, Card, ConfirmDialog, Skeleton, cx } from '../../components/ui';
import { PageHeader } from '../../components/app/domain';
import { ChatPanel } from '../../components/app/ChatPanel';

interface Conversation { id: string; title: string; assignment_id: string | null; updated_at: string }

export default function AssistantPage() {
  const { id } = useParams();
  const { t, fmtDate, errorMessage } = useI18n();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['conversations'], queryFn: () => api<Conversation[]>('/assistant/conversations') });
  const conv = useQuery({
    queryKey: ['conversation', id],
    queryFn: () => api<{ conversation: Conversation; messages: ChatMessage[] }>(`/assistant/conversations/${id}`),
    enabled: Boolean(id),
  });
  const create = useMutation({
    mutationFn: () => api<Conversation>('/assistant/conversations', { body: {} }),
    onSuccess: (c) => { void qc.invalidateQueries({ queryKey: ['conversations'] }); navigate(`/assistant/${c.id}`); },
  });
  const remove = useMutation({
    mutationFn: (cid: string) => api(`/assistant/conversations/${cid}`, { method: 'DELETE' }),
    onSuccess: (_d, cid) => { setConfirm(null); void qc.invalidateQueries({ queryKey: ['conversations'] }); if (cid === id) navigate('/assistant'); },
  });
  const openCitation = (c: Citation) => navigate(`/knowledge/${c.documentId}${c.pageStart ? `?page=${c.pageStart}` : ''}`);

  return (
    <div>
      <PageHeader title={t('ast.title')} subtitle={t('ast.subtitle')} actions={<Button icon={<MessageSquarePlus className="size-4" />} onClick={() => create.mutate()} loading={create.isPending}>{t('ast.newChat')}</Button>} />
      <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
        <aside aria-label={t('ast.conversations')}>
          <h2 className="mb-2 text-xs font-semibold text-muted">{t('ast.conversations')}</h2>
          {list.isLoading ? <Skeleton className="h-40" /> : (
            <ul className="flex max-h-[30vh] flex-col gap-1 overflow-y-auto scroll-thin lg:max-h-[65vh]">
              {(list.data ?? []).map((c) => (
                <li key={c.id} className="group flex items-center gap-1">
                  <Link to={`/assistant/${c.id}`} aria-current={c.id === id ? 'page' : undefined} className={cx('min-w-0 flex-1 rounded-md px-3 py-2 text-sm transition-colors', c.id === id ? 'bg-primary-soft font-medium text-primary' : 'hover:bg-sunken')}>
                    <span className="block truncate">{c.title || t('ast.untitled')}</span>
                    <span className="block text-[11px] text-subtle">{fmtDate(c.updated_at)}</span>
                  </Link>
                  <button type="button" onClick={() => setConfirm(c.id)} aria-label={t('common.delete')} className="rounded-sm p-1.5 text-subtle opacity-0 transition-opacity hover:text-danger focus:opacity-100 group-hover:opacity-100"><Trash2 className="size-3.5" /></button>
                </li>
              ))}
            </ul>
          )}
        </aside>
        <Card className="p-4">
          {!id ? (
            <div className="flex min-h-[420px] flex-col items-center justify-center text-center">
              <h2 className="text-lg font-semibold">{t('ast.empty')}</h2>
              <p className="mt-1 max-w-md text-sm text-muted">{t('ast.separateNote')}</p>
              <Button className="mt-5" icon={<MessageSquarePlus className="size-4" />} onClick={() => create.mutate()} loading={create.isPending}>{t('ast.newChat')}</Button>
            </div>
          ) : conv.isLoading ? <Skeleton className="h-96" /> : conv.isError ? <Alert tone="danger">{errorMessage(conv.error)}</Alert> : (
            <ChatPanel
              key={id}
              endpoint={`/assistant/conversations/${id}/messages`}
              messages={conv.data?.messages ?? []}
              placeholder={t('ast.placeholder')}
              suggestions={[t('ast.s1'), t('ast.s2'), t('ast.s3'), t('ast.s4')]}
              intro={<p className="text-sm text-muted">{t('ast.separateNote')}</p>}
              onCitation={openCitation}
              onTurnDone={() => { void qc.invalidateQueries({ queryKey: ['conversations'] }); void qc.invalidateQueries({ queryKey: ['conversation', id] }); }}
            />
          )}
        </Card>
      </div>
      <ConfirmDialog open={Boolean(confirm)} title={t('common.delete')} body={t('ast.deleteConfirm')} confirmLabel={t('common.delete')} danger loading={remove.isPending} onConfirm={() => confirm && remove.mutate(confirm)} onCancel={() => setConfirm(null)} />
    </div>
  );
}
