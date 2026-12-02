import { Router } from 'express';
import { z } from 'zod';
import { authOf } from '../auth.js';
import { AppError, fromDbError } from '../http/errors.js';
import { aiLimiter, body, formBool, formNullableUuid, languagePref, param, upload, uploadLimiter } from '../http/util.js';
import { createDocument } from '../documents/ingest.js';
import { startJob } from '../jobs.js';
import { runAssignmentAnalysis } from '../modules/assignments/analysis.js';
import { MATERIAL_KINDS, runMaterialGeneration } from '../modules/assignments/materials.js';
import { parseCriterionCode, sortCriteria } from '../modules/assignments/criteria.js';

export const assignmentRoutes = Router();

assignmentRoutes.get('/assignments', async (req, res) => {
  const { db } = authOf(req);
  const { data, error } = await db
    .from('assignments')
    .select('id, title, status, unit_id, academic_level, analyzed_at, created_at, updated_at, brief_document_id, units(unit_number, title_en, title_ar), assessment_criteria(id, verification), submissions(id)')
    .order('created_at', { ascending: false });
  if (error) throw fromDbError(error, 'list assignments');
  res.json((data ?? []).map((a) => {
    const crit = (a.assessment_criteria as unknown as Array<{ verification: string }>) ?? [];
    return {
      ...a,
      assessment_criteria: undefined,
      submissions: undefined,
      criteria_count: crit.length,
      criteria_unverified: crit.filter((c) => c.verification === 'unverified').length,
      submissions_count: ((a.submissions as unknown as unknown[]) ?? []).length,
    };
  }));
});

const CreateMeta = z.object({
  title: z.string().trim().min(1).max(300),
  unitId: formNullableUuid.optional(),
  subjectId: formNullableUuid.optional(),
  academicLevel: z.string().max(100).optional().nullable(),
  briefAuthority: z.enum(['official', 'institutional', 'teacher']).default('institutional'),
  addBriefToKnowledgeBase: formBool.default(true),
});

assignmentRoutes.post('/assignments', uploadLimiter, upload.single('brief'), async (req, res) => {
  const auth = authOf(req);
  const meta = body(req, CreateMeta);
  let briefId: string | null = null;
  let jobId: string | null = null;
  if (req.file) {
    const created = await createDocument(auth, req.file, {
      purpose: 'assignment_brief', title: `${meta.title} — brief`, docType: 'assignment_brief', authority: meta.briefAuthority,
      subjectId: meta.subjectId ?? null, unitId: meta.unitId ?? null, academicLevel: meta.academicLevel ?? null,
      inKnowledgeBase: meta.addBriefToKnowledgeBase, embed: true,
    });
    briefId = created.document.id;
    jobId = created.jobId;
  }
  const { data, error } = await auth.db.from('assignments').insert({
    owner_id: auth.userId, title: meta.title, unit_id: meta.unitId ?? null, subject_id: meta.subjectId ?? null,
    academic_level: meta.academicLevel ?? null, brief_document_id: briefId,
  }).select().single();
  if (error || !data) throw fromDbError(error, 'create assignment');
  res.status(201).json({ assignment: data, briefJobId: jobId });
});

assignmentRoutes.get('/assignments/:id', async (req, res) => {
  const { db } = authOf(req);
  const id = param(req, 'id');
  const [a, criteria, materials, subs] = await Promise.all([
    db.from('assignments').select('*, units(unit_number, title_en, title_ar), documents!assignments_brief_fk(id, title, status, status_detail, error_message, page_count, page_source, segment_count, original_filename, extraction_notes)').eq('id', id).single(),
    db.from('assessment_criteria').select('*').eq('assignment_id', id),
    db.from('teaching_materials').select('id, kind, title, language, criterion_id, created_at, model').eq('assignment_id', id).order('created_at', { ascending: false }),
    db.from('submissions').select('id, attempt, created_at, students(id, display_name), assessments(id, status, final_grade)').eq('assignment_id', id).order('created_at', { ascending: false }),
  ]);
  if (a.error || !a.data) throw fromDbError(a.error, 'assignment');
  res.json({
    ...a.data,
    brief: a.data.documents ?? null,
    documents: undefined,
    criteria: sortCriteria(criteria.data ?? []),
    materials: materials.data ?? [],
    submissions: subs.data ?? [],
  });
});

assignmentRoutes.patch('/assignments/:id', async (req, res) => {
  const { db } = authOf(req);
  const b = body(req, z.object({ title: z.string().trim().min(1).max(300).optional(), unitId: z.string().uuid().nullable().optional(), academicLevel: z.string().max(100).nullable().optional() }));
  const update: Record<string, unknown> = {};
  if (b.title !== undefined) update.title = b.title;
  if (b.unitId !== undefined) update.unit_id = b.unitId;
  if (b.academicLevel !== undefined) update.academic_level = b.academicLevel;
  const { data, error } = await db.from('assignments').update(update).eq('id', param(req, 'id')).select().single();
  if (error || !data) throw fromDbError(error, 'update assignment');
  res.json(data);
});

assignmentRoutes.delete('/assignments/:id', async (req, res) => {
  const { db } = authOf(req);
  const { error } = await db.from('assignments').delete().eq('id', param(req, 'id'));
  if (error) throw fromDbError(error, 'delete assignment');
  res.status(204).end();
});

assignmentRoutes.post('/assignments/:id/analyze', aiLimiter, async (req, res) => {
  const auth = authOf(req);
  const id = param(req, 'id');
  const lang = await languagePref(req);
  const { data: a, error } = await auth.db.from('assignments').select('id, status, brief_document_id').eq('id', id).single();
  if (error || !a) throw fromDbError(error, 'assignment');
  if (!a.brief_document_id) throw new AppError(400, 'brief_missing', 'Upload an assignment brief first.');
  const jobId = await startJob({
    db: auth.db, userId: auth.userId, tokenExpiresAt: auth.expiresAt, kind: 'assignment_analysis', targetId: id,
    run: (ctx) => runAssignmentAnalysis(ctx, id, lang),
    onFailure: async (_e, ctx) => { await ctx.db.from('assignments').update({ status: 'failed' }).eq('id', id); },
  });
  res.status(202).json({ jobId });
});

// ---- Criteria (configurable; provenance and verification are always explicit) ----
const CriterionBody = z.object({
  code: z.string().trim().min(2).max(40),
  description: z.string().trim().min(3).max(4000),
  band: z.enum(['pass', 'merit', 'distinction']).optional(),
  learningAim: z.string().max(20).nullable().optional(),
});

assignmentRoutes.post('/assignments/:id/criteria', async (req, res) => {
  const { db, userId } = authOf(req);
  const b = body(req, CriterionBody);
  const parsed = parseCriterionCode(b.code);
  const band = b.band ?? parsed?.band;
  if (!band) throw new AppError(400, 'band_required', 'Could not infer the grade band from the code; choose Pass, Merit or Distinction.');
  const { data, error } = await db.from('assessment_criteria').insert({
    owner_id: userId, assignment_id: param(req, 'id'), code: parsed?.code ?? b.code.replace(/\s+/g, ''), band,
    learning_aim: b.learningAim ?? parsed?.aim ?? null, description: b.description, origin: 'teacher_entered', verification: 'teacher_confirmed',
  }).select().single();
  if (error || !data) throw fromDbError(error, 'add criterion');
  res.status(201).json(data);
});

assignmentRoutes.patch('/criteria/:id', async (req, res) => {
  const { db } = authOf(req);
  const b = body(req, CriterionBody.partial().extend({ verification: z.enum(['unverified', 'teacher_confirmed', 'official_verified']).optional() }));
  const update: Record<string, unknown> = {};
  if (b.description !== undefined) update.description = b.description;
  if (b.band !== undefined) update.band = b.band;
  if (b.learningAim !== undefined) update.learning_aim = b.learningAim;
  if (b.code !== undefined) update.code = parseCriterionCode(b.code)?.code ?? b.code.replace(/\s+/g, '');
  if (b.verification !== undefined) update.verification = b.verification;
  // Editing wording of an extracted criterion makes it teacher-entered: provenance must stay truthful.
  if (b.description !== undefined || b.code !== undefined) update.origin = 'teacher_entered';
  const { data, error } = await db.from('assessment_criteria').update(update).eq('id', param(req, 'id')).select().single();
  if (error || !data) throw fromDbError(error, 'update criterion');
  res.json(data);
});

assignmentRoutes.delete('/criteria/:id', async (req, res) => {
  const { db } = authOf(req);
  const { error } = await db.from('assessment_criteria').delete().eq('id', param(req, 'id'));
  if (error) throw fromDbError(error, 'delete criterion');
  res.status(204).end();
});

// ---- Teaching materials ----
assignmentRoutes.post('/assignments/:id/materials', aiLimiter, async (req, res) => {
  const auth = authOf(req);
  const id = param(req, 'id');
  const b = body(req, z.object({
    kind: z.enum(MATERIAL_KINDS),
    criterionId: z.string().uuid().nullable().optional(),
    instructions: z.string().max(2000).nullable().optional(),
  }));
  const lang = await languagePref(req);
  const jobId = await startJob({
    db: auth.db, userId: auth.userId, tokenExpiresAt: auth.expiresAt, kind: 'teaching_material', targetId: id,
    run: (ctx) => runMaterialGeneration(ctx, { assignmentId: id, kind: b.kind, criterionId: b.criterionId ?? null, instructions: b.instructions ?? null, language: lang }),
  });
  res.status(202).json({ jobId });
});

assignmentRoutes.get('/materials/:id', async (req, res) => {
  const { db } = authOf(req);
  const { data, error } = await db.from('teaching_materials').select('*, assessment_criteria(code)').eq('id', param(req, 'id')).single();
  if (error || !data) throw fromDbError(error, 'material');
  res.json(data);
});

assignmentRoutes.delete('/materials/:id', async (req, res) => {
  const { db } = authOf(req);
  const { error } = await db.from('teaching_materials').delete().eq('id', param(req, 'id'));
  if (error) throw fromDbError(error, 'delete material');
  res.status(204).end();
});
