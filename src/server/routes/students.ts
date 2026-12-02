import { Router } from 'express';
import { z } from 'zod';
import { authOf } from '../auth.js';
import { fromDbError } from '../http/errors.js';
import { body, param } from '../http/util.js';

export const studentRoutes = Router();
const StudentBody = z.object({
  displayName: z.string().trim().min(1).max(200),
  studentRef: z.string().trim().max(60).nullable().optional(),
  classGroup: z.string().trim().max(60).nullable().optional(),
});

studentRoutes.get('/students', async (req, res) => {
  const { db } = authOf(req);
  const { data, error } = await db.from('students').select('id, display_name, student_ref, class_group, created_at, submissions(id)').order('display_name');
  if (error) throw fromDbError(error, 'students');
  res.json((data ?? []).map((s) => ({ ...s, submissions: undefined, submissions_count: ((s.submissions as unknown[]) ?? []).length })));
});

studentRoutes.post('/students', async (req, res) => {
  const { db, userId } = authOf(req);
  const b = body(req, StudentBody);
  const { data, error } = await db.from('students').insert({ owner_id: userId, display_name: b.displayName, student_ref: b.studentRef || null, class_group: b.classGroup || null }).select().single();
  if (error || !data) throw fromDbError(error, 'create student');
  res.status(201).json(data);
});

studentRoutes.patch('/students/:id', async (req, res) => {
  const { db } = authOf(req);
  const b = body(req, StudentBody.partial());
  const update: Record<string, unknown> = {};
  if (b.displayName !== undefined) update.display_name = b.displayName;
  if (b.studentRef !== undefined) update.student_ref = b.studentRef || null;
  if (b.classGroup !== undefined) update.class_group = b.classGroup || null;
  const { data, error } = await db.from('students').update(update).eq('id', param(req, 'id')).select().single();
  if (error || !data) throw fromDbError(error, 'update student');
  res.json(data);
});

studentRoutes.delete('/students/:id', async (req, res) => {
  const { db } = authOf(req);
  const { error } = await db.from('students').delete().eq('id', param(req, 'id'));
  if (error) throw fromDbError(error, 'delete student');
  res.status(204).end();
});
