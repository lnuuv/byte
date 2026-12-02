import { Router } from 'express';
import { z } from 'zod';
import { authOf } from '../auth.js';
import { jobView } from '../jobs.js';
import { fromDbError } from '../http/errors.js';
import { param, query, uuid } from '../http/util.js';

export const jobRoutes = Router();

jobRoutes.get('/jobs/:id', async (req, res) => {
  const { db } = authOf(req);
  const { data, error } = await db.from('ai_jobs').select('*').eq('id', param(req, 'id')).single();
  if (error || !data) throw fromDbError(error, 'job');
  res.json(jobView(data));
});

jobRoutes.get('/jobs', async (req, res) => {
  const { db } = authOf(req);
  const q = query(req, z.object({ target: uuid.optional(), active: z.enum(['true', 'false']).optional() }));
  let sel = db.from('ai_jobs').select('*').order('created_at', { ascending: false }).limit(q.target ? 5 : 30);
  if (q.target) sel = sel.eq('target_id', q.target);
  if (q.active === 'true') sel = sel.in('status', ['queued', 'running']);
  const { data, error } = await sel;
  if (error) throw fromDbError(error, 'jobs');
  res.json((data ?? []).map(jobView));
});
