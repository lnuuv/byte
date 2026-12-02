import type { Db } from './db.js';
import { logger } from './logger.js';
import { config } from './config.js';
import { AppError } from './http/errors.js';

export type JobKind = 'document_ingest' | 'assignment_analysis' | 'teaching_material' | 'assessment' | 'detection';

export interface JobContext {
  jobId: string;
  db: Db;
  userId: string;
  /** Report progress (0-100) and a short machine-readable stage key the UI translates. */
  progress(stage: string, pct?: number): Promise<void>;
  /** Throws if the teacher's session will expire before the job can safely continue. */
  assertSessionValid(): void;
  signal: AbortSignal;
}

interface StartOptions {
  db: Db;
  userId: string;
  tokenExpiresAt: number;
  kind: JobKind;
  targetId: string;
  run: (ctx: JobContext) => Promise<unknown>;
  onFailure?: (err: unknown, ctx: JobContext) => Promise<void>;
}

/**
 * In-process job runner. Jobs run on behalf of the signed-in teacher (their token, RLS applies),
 * persist status/progress/heartbeat in `ai_jobs`, and are limited in concurrency to protect memory
 * on small instances. If the process restarts, a job's heartbeat goes stale and the API reports it
 * as interrupted so the teacher can retry — nothing silently pretends to have finished.
 */
let running = 0;
const waiting: Array<() => void> = [];
const controllers = new Map<string, AbortController>();

async function acquire() {
  if (running < config.JOB_CONCURRENCY) {
    running++;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
}
function release() {
  running--;
  const next = waiting.shift();
  if (next) next();
}

export const HEARTBEAT_MS = 15_000;
export const STALE_AFTER_MS = 120_000;

export async function startJob(opts: StartOptions): Promise<string> {
  const { data, error } = await opts.db
    .from('ai_jobs')
    .insert({ owner_id: opts.userId, kind: opts.kind, target_id: opts.targetId, status: 'queued', stage: 'queued' })
    .select('id')
    .single();
  if (error || !data) throw new AppError(500, 'job_create_failed', 'Could not start the background task.');
  const jobId = data.id as string;
  const controller = new AbortController();
  controllers.set(jobId, controller);

  const update = async (patch: Record<string, unknown>) => {
    const { error: e } = await opts.db.from('ai_jobs').update(patch).eq('id', jobId);
    if (e) logger.warn({ jobId, err: e.message }, 'job status update failed');
  };

  const ctx: JobContext = {
    jobId,
    db: opts.db,
    userId: opts.userId,
    signal: controller.signal,
    async progress(stage, pct) {
      await update({ stage, ...(pct !== undefined ? { progress: Math.max(0, Math.min(100, Math.round(pct))) } : {}), heartbeat_at: new Date().toISOString() });
    },
    assertSessionValid() {
      if (opts.tokenExpiresAt * 1000 - Date.now() < 30_000) {
        throw new AppError(401, 'session_expired_during_job', 'Your session expired while the task was running. Sign in again and retry.');
      }
    },
  };

  void (async () => {
    await acquire();
    const heartbeat = setInterval(() => void update({ heartbeat_at: new Date().toISOString() }), HEARTBEAT_MS);
    const t0 = Date.now();
    try {
      await update({ status: 'running', stage: 'started', started_at: new Date().toISOString(), heartbeat_at: new Date().toISOString() });
      const result = await opts.run(ctx);
      await update({
        status: 'succeeded', stage: 'done', progress: 100, finished_at: new Date().toISOString(),
        result: result === undefined ? null : result,
      });
      logger.info({ jobId, kind: opts.kind, ms: Date.now() - t0 }, 'job succeeded');
    } catch (err) {
      const message = err instanceof AppError ? err.message : 'The task failed unexpectedly.';
      const code = err instanceof AppError ? err.code : 'job_failed';
      logger.error({ jobId, kind: opts.kind, err }, 'job failed');
      try {
        if (opts.onFailure) await opts.onFailure(err, ctx);
      } catch (cleanupErr) {
        logger.error({ jobId, err: cleanupErr }, 'job failure handler failed');
      }
      await update({ status: 'failed', stage: 'failed', error: `${code}: ${message}`, finished_at: new Date().toISOString() });
    } finally {
      clearInterval(heartbeat);
      controllers.delete(jobId);
      release();
    }
  })();

  return jobId;
}

export function jobView(row: {
  id: string; kind: string; status: string; stage: string | null; progress: number; error: string | null;
  heartbeat_at: string | null; created_at: string; finished_at: string | null; result: unknown; target_id: string;
}) {
  const activeLike = row.status === 'running' || row.status === 'queued';
  const lastBeat = row.heartbeat_at ? Date.parse(row.heartbeat_at) : Date.parse(row.created_at);
  const interrupted = activeLike && Date.now() - lastBeat > STALE_AFTER_MS && !controllers.has(row.id);
  const [errorCode, ...rest] = (row.error ?? '').split(': ');
  return {
    id: row.id,
    kind: row.kind,
    targetId: row.target_id,
    status: interrupted ? 'interrupted' : row.status,
    stage: row.stage,
    progress: row.progress,
    error: row.error ? { code: errorCode, message: rest.join(': ') } : null,
    result: row.result,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

export function activeJobCount() {
  return { running, waiting: waiting.length };
}
