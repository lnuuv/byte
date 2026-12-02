import { Router } from 'express';
import { z } from 'zod';
import { authOf } from '../auth.js';
import { AppError, fromDbError } from '../http/errors.js';
import { aiLimiter, body, formNullableUuid, languagePref, param, query, upload, uploadLimiter } from '../http/util.js';
import { createDocument } from '../documents/ingest.js';
import { startJob } from '../jobs.js';
import { runAssessment } from '../modules/assessment/engine.js';
import { sortCriteria } from '../modules/assignments/criteria.js';

export const assessmentRoutes = Router();

const SubmissionMeta = z.object({
  assignmentId: z.string().uuid(),
  studentId: formNullableUuid.optional(),
  newStudentName: z.string().trim().max(200).optional().nullable(),
  studentRef: z.string().trim().max(60).optional().nullable(),
  attempt: z.coerce.number().int().min(1).max(3).default(1),
  submittedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
});

/** Upload a student report: stores it privately (never in the knowledge base) and creates a draft assessment. */
assessmentRoutes.post('/submissions', uploadLimiter, upload.single('file'), async (req, res) => {
  const auth = authOf(req);
  if (!req.file) throw new AppError(400, 'file_required', 'Choose the student\'s report file.');
  const m = body(req, SubmissionMeta);
  let studentId = m.studentId ?? null;
  if (!studentId) {
    if (!m.newStudentName) throw new AppError(400, 'student_required', 'Choose a student or enter a new student name.');
    const { data: st, error } = await auth.db.from('students').insert({ owner_id: auth.userId, display_name: m.newStudentName, student_ref: m.studentRef || null }).select('id').single();
    if (error || !st) throw fromDbError(error, 'create student');
    studentId = st.id;
  }
  const { data: assignment, error: aErr } = await auth.db.from('assignments').select('id, title, unit_id, subject_id').eq('id', m.assignmentId).single();
  if (aErr || !assignment) throw fromDbError(aErr, 'assignment');
  const { data: student } = await auth.db.from('students').select('display_name').eq('id', studentId).single();
  const created = await createDocument(auth, req.file, {
    purpose: 'submission', title: `${student?.display_name ?? 'Student'} — ${assignment.title}`.slice(0, 300), docType: 'student_report',
    authority: 'student', unitId: assignment.unit_id, subjectId: assignment.subject_id, inKnowledgeBase: false, embed: true,
  });
  const { data: sub, error: sErr } = await auth.db.from('submissions').insert({
    owner_id: auth.userId, assignment_id: assignment.id, student_id: studentId, document_id: created.document.id,
    attempt: m.attempt, submitted_on: m.submittedOn ?? null,
  }).select('id').single();
  if (sErr || !sub) throw fromDbError(sErr, 'create submission');
  const { data: assessment, error: asErr } = await auth.db.from('assessments').insert({ owner_id: auth.userId, submission_id: sub.id, status: 'draft' }).select('id').single();
  if (asErr || !assessment) throw fromDbError(asErr, 'create assessment');
  res.status(201).json({ submissionId: sub.id, assessmentId: assessment.id, documentId: created.document.id, jobId: created.jobId });
});

assessmentRoutes.delete('/submissions/:id', async (req, res) => {
  const { db } = authOf(req);
  const id = param(req, 'id');
  const { data: sub } = await db.from('submissions').select('document_id').eq('id', id).single();
  if (!sub) throw new AppError(404, 'not_found', 'Submission not found.');
  const { data: doc } = await db.from('documents').select('storage_path').eq('id', sub.document_id).single();
  const { error } = await db.from('documents').delete().eq('id', sub.document_id); // cascades submission → assessment
  if (error) throw fromDbError(error, 'delete submission');
  if (doc?.storage_path) await db.storage.from('documents').remove([doc.storage_path]);
  res.status(204).end();
});

assessmentRoutes.get('/assessments', async (req, res) => {
  const { db } = authOf(req);
  const q = query(req, z.object({ status: z.enum(['draft', 'analyzing', 'ready_for_review', 'approved', 'failed']).optional(), assignment: z.string().uuid().optional() }));
  let sel = db.from('assessments')
    .select('id, status, final_grade, approved_at, updated_at, created_at, submission_id, submissions!inner(id, attempt, assignment_id, created_at, students(id, display_name, student_ref), assignments(id, title), documents(id, status, title)), criterion_results(final_status)')
    .order('updated_at', { ascending: false })
    .limit(200);
  if (q.status) sel = sel.eq('status', q.status);
  if (q.assignment) sel = sel.eq('submissions.assignment_id', q.assignment);
  const { data, error } = await sel;
  if (error) throw fromDbError(error, 'assessments');
  res.json((data ?? []).map((a) => {
    const results = (a.criterion_results as unknown as Array<{ final_status: string }>) ?? [];
    return {
      ...a,
      criterion_results: undefined,
      counts: {
        achieved: results.filter((r) => r.final_status === 'achieved').length,
        not_achieved: results.filter((r) => r.final_status === 'not_achieved').length,
        needs_review: results.filter((r) => r.final_status === 'needs_review').length,
        total: results.length,
      },
    };
  }));
});

assessmentRoutes.get('/assessments/:id', async (req, res) => {
  const { db } = authOf(req);
  const id = param(req, 'id');
  const { data: a, error } = await db.from('assessments')
    .select('*, submissions(id, attempt, submitted_on, created_at, assignment_id, students(id, display_name, student_ref, class_group), documents(id, title, status, status_detail, error_message, page_count, page_source, image_count, segment_count, original_filename, extraction_notes, language))')
    .eq('id', id).single();
  if (error || !a) throw fromDbError(error, 'assessment');
  const sub = a.submissions as unknown as { assignment_id: string };
  const [assignment, criteria, results, events, detections] = await Promise.all([
    db.from('assignments').select('id, title, status, unit_id, units(unit_number, title_en, title_ar)').eq('id', sub.assignment_id).single(),
    db.from('assessment_criteria').select('id, code, band, learning_aim, description, verification, origin, source_location, explanation').eq('assignment_id', sub.assignment_id),
    db.from('criterion_results').select('*, evidence_items(*)').eq('assessment_id', id),
    db.from('assessment_events').select('id, criterion_result_id, actor, event_type, from_status, to_status, rationale, message_id, created_at').eq('assessment_id', id).order('created_at', { ascending: false }).limit(200),
    db.from('detection_analyses').select('id, status, classification, ai_score, human_score, mixed_score, confidence_label, provider, created_at').eq('submission_id', (a.submissions as unknown as { id: string }).id).order('created_at', { ascending: false }).limit(5),
  ]);
  const resultByCriterion = new Map((results.data ?? []).map((r) => [r.criterion_id, r]));
  res.json({
    ...a,
    assignment: assignment.data,
    criteria: sortCriteria(criteria.data ?? []).map((c) => {
      const r = resultByCriterion.get(c.id);
      return {
        ...c,
        result: r ? { ...r, evidence_items: undefined, evidence: ((r.evidence_items as Array<{ active: boolean; created_at: string }>) ?? []).filter((e) => e.active).sort((x, y) => x.created_at.localeCompare(y.created_at)) } : null,
      };
    }),
    events: events.data ?? [],
    detections: detections.data ?? [],
  });
});

assessmentRoutes.post('/assessments/:id/run', aiLimiter, async (req, res) => {
  const auth = authOf(req);
  const id = param(req, 'id');
  const { data: a, error } = await auth.db.from('assessments').select('id, status').eq('id', id).single();
  if (error || !a) throw fromDbError(error, 'assessment');
  if (a.status === 'approved') throw new AppError(409, 'assessment_locked', 'This assessment is approved. Reopen it before re-running.');
  if (a.status === 'analyzing') {
    const { data: running } = await auth.db.from('ai_jobs').select('id, heartbeat_at').eq('target_id', id).in('status', ['queued', 'running']).order('created_at', { ascending: false }).limit(1);
    const beat = running?.[0]?.heartbeat_at ? Date.parse(running[0].heartbeat_at) : 0;
    if (running?.length && Date.now() - beat < 120_000) throw new AppError(409, 'already_running', 'The assessment is already running.');
  }
  const lang = await languagePref(req);
  const jobId = await startJob({
    db: auth.db, userId: auth.userId, tokenExpiresAt: auth.expiresAt, kind: 'assessment', targetId: id,
    run: (ctx) => runAssessment(ctx, id, lang),
    onFailure: async (_e, ctx) => {
      const { data: hasResults } = await ctx.db.from('criterion_results').select('id').eq('assessment_id', id).limit(1);
      await ctx.db.from('assessments').update({ status: hasResults?.length ? 'ready_for_review' : 'failed' }).eq('id', id);
    },
  });
  res.status(202).json({ jobId });
});

/** Teacher decision on a criterion: override (or clear override) and/or note. Always audited. */
assessmentRoutes.patch('/assessments/:id/results/:resultId', async (req, res) => {
  const { db, userId } = authOf(req);
  const id = param(req, 'id');
  const resultId = param(req, 'resultId');
  const b = body(req, z.object({
    teacherStatus: z.enum(['achieved', 'not_achieved', 'needs_review']).nullable().optional(),
    teacherNote: z.string().max(4000).nullable().optional(),
  }));
  const { data: current, error } = await db.from('criterion_results').select('id, ai_status, teacher_status, final_status, assessment_id').eq('id', resultId).eq('assessment_id', id).single();
  if (error || !current) throw fromDbError(error, 'criterion result');
  const update: Record<string, unknown> = {};
  if (b.teacherStatus !== undefined) { update.teacher_status = b.teacherStatus; update.last_changed_by = 'teacher'; }
  if (b.teacherNote !== undefined) update.teacher_note = b.teacherNote;
  const { data: updated, error: uErr } = await db.from('criterion_results').update(update).eq('id', resultId).select().single();
  if (uErr || !updated) throw fromDbError(uErr, 'update criterion result');
  if (b.teacherStatus !== undefined && b.teacherStatus !== current.teacher_status) {
    await db.from('assessment_events').insert({
      owner_id: userId, assessment_id: id, criterion_result_id: resultId, actor: 'teacher',
      event_type: b.teacherStatus === null ? 'teacher_cleared_override' : 'teacher_override',
      from_status: current.final_status, to_status: updated.final_status, rationale: b.teacherNote ?? null,
    });
  } else if (b.teacherNote !== undefined) {
    await db.from('assessment_events').insert({ owner_id: userId, assessment_id: id, criterion_result_id: resultId, actor: 'teacher', event_type: 'teacher_note', rationale: b.teacherNote });
  }
  res.json(updated);
});

assessmentRoutes.post('/assessments/:id/approve', async (req, res) => {
  const { db, userId } = authOf(req);
  const id = param(req, 'id');
  const b = body(req, z.object({ finalGrade: z.enum(['U', 'P', 'M', 'D', 'N/S']), teacherFeedback: z.string().max(8000).nullable().optional() }));
  const { data: a } = await db.from('assessments').select('status').eq('id', id).single();
  if (!a) throw new AppError(404, 'not_found', 'Assessment not found.');
  if (a.status !== 'ready_for_review') throw new AppError(409, 'not_reviewable', 'Only assessments that are ready for review can be approved.');
  const { data: results } = await db.from('criterion_results').select('final_status').eq('assessment_id', id);
  if (!results?.length) throw new AppError(409, 'no_results', 'There are no criterion results to approve.');
  if (results.some((r) => r.final_status === 'needs_review')) {
    throw new AppError(409, 'unresolved_criteria', 'Resolve every criterion marked "Needs teacher review" (set your decision) before approving.');
  }
  const { data, error } = await db.from('assessments').update({
    status: 'approved', final_grade: b.finalGrade, teacher_feedback: b.teacherFeedback ?? null, approved_at: new Date().toISOString(),
  }).eq('id', id).select().single();
  if (error || !data) throw fromDbError(error, 'approve');
  await db.from('assessment_events').insert({ owner_id: userId, assessment_id: id, actor: 'teacher', event_type: 'approved', rationale: `Final grade ${b.finalGrade}` });
  res.json(data);
});

assessmentRoutes.post('/assessments/:id/reopen', async (req, res) => {
  const { db, userId } = authOf(req);
  const id = param(req, 'id');
  const b = body(req, z.object({ reason: z.string().trim().min(3).max(2000) }));
  const { data, error } = await db.from('assessments').update({ status: 'ready_for_review', approved_at: null }).eq('id', id).eq('status', 'approved').select().single();
  if (error || !data) throw new AppError(409, 'not_approved', 'Only approved assessments can be reopened.');
  await db.from('assessment_events').insert({ owner_id: userId, assessment_id: id, actor: 'teacher', event_type: 'reopened', rationale: b.reason });
  res.json(data);
});
