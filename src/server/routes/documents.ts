import { Router } from 'express';
import { z } from 'zod';
import { authOf } from '../auth.js';
import { AppError, fromDbError } from '../http/errors.js';
import { body, formBool, formNullableUuid, param, query, upload, uploadLimiter, aiLimiter } from '../http/util.js';
import { createDocument, deleteDocument, reprocessDocument, signedDownloadUrl } from '../documents/ingest.js';
import { searchKnowledge, toCitation } from '../retrieval/search.js';

export const documentRoutes = Router();

const DOC_TYPES = ['specification', 'assessment_criteria', 'textbook', 'assignment_brief', 'teaching_material', 'assessment_example', 'assessment_template', 'guidance', 'other'] as const;
const AUTHORITIES = ['official', 'published', 'institutional', 'teacher', 'historical'] as const;

const DOC_LIST_COLUMNS = 'id, purpose, title, description, doc_type, authority, subject_id, unit_id, academic_level, language, original_filename, mime_type, file_size, page_count, page_source, segment_count, chunk_count, image_count, status, status_detail, error_message, in_knowledge_base, extraction_notes, created_at, updated_at';

documentRoutes.get('/documents', async (req, res) => {
  const { db } = authOf(req);
  const q = query(req, z.object({
    purpose: z.enum(['knowledge', 'assignment_brief', 'submission', 'detection']).default('knowledge'),
    type: z.enum(DOC_TYPES).optional(),
    unit: z.string().uuid().optional(),
    q: z.string().max(200).optional(),
  }));
  let sel = db.from('documents').select(DOC_LIST_COLUMNS).eq('purpose', q.purpose).order('created_at', { ascending: false }).limit(200);
  if (q.type) sel = sel.eq('doc_type', q.type);
  if (q.unit) sel = sel.eq('unit_id', q.unit);
  if (q.q) sel = sel.ilike('title', `%${q.q.replace(/[%_]/g, '')}%`);
  const { data, error } = await sel;
  if (error) throw fromDbError(error, 'list documents');
  res.json(data);
});

const UploadMeta = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(2000).optional().nullable(),
  docType: z.enum(DOC_TYPES),
  authority: z.enum(AUTHORITIES),
  subjectId: formNullableUuid.optional(),
  unitId: formNullableUuid.optional(),
  academicLevel: z.string().max(100).optional().nullable(),
  inKnowledgeBase: formBool.default(true),
});

documentRoutes.post('/documents', uploadLimiter, upload.single('file'), async (req, res) => {
  const auth = authOf(req);
  if (!req.file) throw new AppError(400, 'file_required', 'Choose a file to upload.');
  const meta = body(req, UploadMeta);
  // Teacher-provided material is authoritative only as declared; the brief/spec types imply official/institutional labels.
  const result = await createDocument(auth, req.file, {
    purpose: 'knowledge', title: meta.title, description: meta.description ?? null, docType: meta.docType, authority: meta.authority,
    subjectId: meta.subjectId ?? null, unitId: meta.unitId ?? null, academicLevel: meta.academicLevel ?? null,
    inKnowledgeBase: meta.inKnowledgeBase, embed: true,
  });
  res.status(202).json(result);
});

documentRoutes.get('/documents/:id', async (req, res) => {
  const { db } = authOf(req);
  const { data, error } = await db.from('documents').select(DOC_LIST_COLUMNS + ', metadata').eq('id', param(req, 'id')).single();
  if (error || !data) throw fromDbError(error, 'document');
  res.json(data);
});

documentRoutes.patch('/documents/:id', async (req, res) => {
  const { db } = authOf(req);
  const patch = body(req, z.object({
    title: z.string().trim().min(1).max(300).optional(),
    description: z.string().max(2000).nullable().optional(),
    docType: z.enum(DOC_TYPES).optional(),
    authority: z.enum(AUTHORITIES).optional(),
    unitId: z.string().uuid().nullable().optional(),
    academicLevel: z.string().max(100).nullable().optional(),
    inKnowledgeBase: z.boolean().optional(),
  }));
  const update: Record<string, unknown> = {};
  if (patch.title !== undefined) update.title = patch.title;
  if (patch.description !== undefined) update.description = patch.description;
  if (patch.docType !== undefined) update.doc_type = patch.docType;
  if (patch.authority !== undefined) update.authority = patch.authority;
  if (patch.unitId !== undefined) update.unit_id = patch.unitId;
  if (patch.academicLevel !== undefined) update.academic_level = patch.academicLevel;
  if (patch.inKnowledgeBase !== undefined) update.in_knowledge_base = patch.inKnowledgeBase;
  const { data, error } = await db.from('documents').update(update).eq('id', param(req, 'id')).select(DOC_LIST_COLUMNS).single();
  if (error || !data) throw fromDbError(error, 'update document');
  res.json(data);
});

documentRoutes.delete('/documents/:id', async (req, res) => {
  const auth = authOf(req);
  await deleteDocument(auth, param(req, 'id'));
  res.status(204).end();
});

documentRoutes.post('/documents/:id/reprocess', uploadLimiter, async (req, res) => {
  const auth = authOf(req);
  const jobId = await reprocessDocument(auth, param(req, 'id'));
  res.status(202).json({ jobId });
});

documentRoutes.get('/documents/:id/download', async (req, res) => {
  const url = await signedDownloadUrl(authOf(req), param(req, 'id'));
  res.json({ url });
});

documentRoutes.get('/documents/:id/segments', async (req, res) => {
  const { db } = authOf(req);
  const q = query(req, z.object({
    page: z.coerce.number().int().positive().optional(),
    from: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(500).default(200),
  }));
  let sel = db.from('document_segments')
    .select('id, seq, page_number, page_end, para_in_page, para_index, heading, kind, text')
    .eq('document_id', param(req, 'id'))
    .order('seq');
  if (q.page) sel = sel.eq('page_number', q.page);
  else sel = sel.gte('seq', q.from).limit(q.limit);
  const { data, error } = await sel;
  if (error) throw fromDbError(error, 'segments');
  res.json(data);
});

documentRoutes.post('/knowledge/search', aiLimiter, async (req, res) => {
  const { db, userId } = authOf(req);
  const b = body(req, z.object({
    query: z.string().trim().min(2).max(1000),
    documentIds: z.array(z.string().uuid()).max(50).optional(),
    docTypes: z.array(z.enum(DOC_TYPES)).optional(),
    unitId: z.string().uuid().nullable().optional(),
    limit: z.number().int().min(1).max(20).default(8),
  }));
  const { passages, mode } = await searchKnowledge(db, userId, b.query, {
    documentIds: b.documentIds, docTypes: b.docTypes, unitId: b.unitId ?? null, limit: b.limit, knowledgeOnly: true,
  });
  res.json({
    mode,
    results: passages.map((p) => ({ ...toCitation(p), content: p.content, score: p.score, similarity: p.similarity })),
  });
});
