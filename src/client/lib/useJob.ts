import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { Job } from './types';

const DONE = new Set(['succeeded', 'failed', 'cancelled', 'interrupted']);

/** Polls a background job until it finishes; calls onDone once with the final job. */
export function useJob(jobId: string | null | undefined, onDone?: (job: Job) => void) {
  const fired = useRef<string | null>(null);
  const q = useQuery({
    queryKey: ['job', jobId],
    queryFn: () => api<Job>(`/jobs/${jobId}`),
    enabled: Boolean(jobId),
    refetchInterval: (query) => (query.state.data && DONE.has(query.state.data.status) ? false : 1500),
    staleTime: 0,
  });
  useEffect(() => {
    const job = q.data;
    if (job && DONE.has(job.status) && fired.current !== job.id) {
      fired.current = job.id;
      onDone?.(job);
    }
  }, [q.data, onDone]);
  return q.data ?? null;
}

/** Latest job for a target (e.g. the analysis job of an assignment), to resume progress after reload. */
export function useLatestJob(targetId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ['jobs', 'target', targetId],
    queryFn: () => api<Job[]>(`/jobs?target=${targetId}`),
    enabled: Boolean(targetId) && enabled,
    select: (jobs) => jobs[0] ?? null,
  });
}
