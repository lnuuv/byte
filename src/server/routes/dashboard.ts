import { Router } from 'express';
import { z } from 'zod';
import { authOf } from '../auth.js';
import { fromDbError } from '../http/errors.js';
import { body } from '../http/util.js';

export const dashboardRoutes = Router();

dashboardRoutes.get('/dashboard', async (req, res) => {
  const { db } = authOf(req);
  const [stats, assignments, assessments, documents, events, jobs] = await Promise.all([
    db.rpc('dashboard_stats'),
    db.from('assignments').select('id, title, status, created_at, units(unit_number)').order('updated_at', { ascending: false }).limit(5),
    db.from('assessments').select('id, status, final_grade, updated_at, submissions(students(display_name), assignments(title))').order('updated_at', { ascending: false }).limit(6),
    db.from('documents').select('id, title, status, doc_type, purpose, created_at').eq('purpose', 'knowledge').order('created_at', { ascending: false }).limit(5),
    db.from('assessment_events').select('id, assessment_id, actor, event_type, from_status, to_status, created_at').order('created_at', { ascending: false }).limit(8),
    db.from('ai_jobs').select('id, kind, status, stage, progress, target_id, created_at, heartbeat_at').in('status', ['queued', 'running']).order('created_at', { ascending: false }).limit(10),
  ]);
  if (stats.error) throw fromDbError(stats.error, 'dashboard stats');
  res.json({
    stats: stats.data,
    recentAssignments: assignments.data ?? [],
    recentAssessments: assessments.data ?? [],
    recentDocuments: documents.data ?? [],
    recentEvents: events.data ?? [],
    activeJobs: jobs.data ?? [],
  });
});

dashboardRoutes.get('/history', async (req, res) => {
  const { db } = authOf(req);
  const [events, materials, detections, usage] = await Promise.all([
    db.from('assessment_events').select('id, assessment_id, actor, event_type, from_status, to_status, rationale, created_at, criterion_results(assessment_criteria(code)), assessments(submissions(students(display_name), assignments(title)))').order('created_at', { ascending: false }).limit(150),
    db.from('teaching_materials').select('id, kind, title, assignment_id, created_at, assignments(title)').order('created_at', { ascending: false }).limit(50),
    db.from('detection_analyses').select('id, title, status, classification, provider, created_at').order('created_at', { ascending: false }).limit(50),
    db.from('ai_usage').select('feature, provider, model, total_tokens, success, created_at').gte('created_at', new Date(Date.now() - 30 * 864e5).toISOString()).order('created_at', { ascending: false }).limit(1000),
  ]);
  const byFeature = new Map<string, { calls: number; tokens: number; failures: number }>();
  for (const u of usage.data ?? []) {
    const f = byFeature.get(u.feature) ?? { calls: 0, tokens: 0, failures: 0 };
    f.calls++;
    f.tokens += u.total_tokens ?? 0;
    if (!u.success) f.failures++;
    byFeature.set(u.feature, f);
  }
  res.json({
    events: events.data ?? [],
    materials: materials.data ?? [],
    detections: detections.data ?? [],
    usage: [...byFeature.entries()].map(([feature, v]) => ({ feature, ...v })).sort((a, b) => b.tokens - a.tokens),
  });
});

dashboardRoutes.get('/profile', async (req, res) => {
  const { db, userId, email } = authOf(req);
  const { data, error } = await db.from('profiles').select('*').eq('id', userId).single();
  if (error || !data) throw fromDbError(error, 'profile');
  res.json({ ...data, email });
});

dashboardRoutes.patch('/profile', async (req, res) => {
  const { db, userId } = authOf(req);
  const b = body(req, z.object({
    displayName: z.string().trim().max(120).nullable().optional(),
    institution: z.string().trim().max(200).nullable().optional(),
    uiLanguage: z.enum(['ar', 'en']).optional(),
    aiLanguage: z.enum(['auto', 'ar', 'en']).optional(),
  }));
  const update: Record<string, unknown> = {};
  if (b.displayName !== undefined) update.display_name = b.displayName;
  if (b.institution !== undefined) update.institution = b.institution;
  if (b.uiLanguage !== undefined) update.ui_language = b.uiLanguage;
  if (b.aiLanguage !== undefined) update.ai_language = b.aiLanguage;
  const { data, error } = await db.from('profiles').update(update).eq('id', userId).select().single();
  if (error || !data) throw fromDbError(error, 'update profile');
  res.json(data);
});
