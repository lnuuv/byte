import { Router } from 'express';
import { z } from 'zod';
import { authOf } from '../auth.js';
import { AppError, fromDbError } from '../http/errors.js';
import { aiLimiter, body, languagePref, param, upload, uploadLimiter } from '../http/util.js';
import { detectFileKind, extractDocument } from '../documents/extract.js';
import { detectionStatus, explainDetection, startDetection, submissionText } from '../modules/detection/service.js';

export const detectionRoutes = Router();

detectionRoutes.get('/detection/status', (_req, res) => {
  res.json(detectionStatus());
});

/** Extracts text from an uploaded file for preview in the detector editor (no storage). */
detectionRoutes.post('/detection/extract', uploadLimiter, upload.single('file'), async (req, res) => {
  if (!req.file) throw new AppError(400, 'file_required', 'Choose a file.');
  const bytes = new Uint8Array(req.file.buffer);
  const result = await extractDocument(bytes, detectFileKind(bytes, req.file.originalname));
  const text = result.segments.filter((s) => s.kind !== 'image').map((s) => s.text).join('\n\n');
  res.json({ text, filename: req.file.originalname, pages: result.pageCount, notes: result.notes });
});

detectionRoutes.post('/detections', aiLimiter, async (req, res) => {
  const auth = authOf(req);
  const b = body(req, z.union([
    z.object({ kind: z.literal('text'), title: z.string().trim().min(1).max(300), text: z.string().min(1).max(200_000), language: z.enum(['ar', 'en']).nullable().optional() }),
    z.object({ kind: z.literal('submission'), submissionId: z.string().uuid(), language: z.enum(['ar', 'en']).nullable().optional() }),
  ]));
  if (b.kind === 'text') {
    res.status(202).json(await startDetection(auth, { title: b.title, source: 'text', text: b.text, language: b.language ?? null }));
    return;
  }
  const t = await submissionText(auth.db, b.submissionId);
  res.status(202).json(await startDetection(auth, { title: t.title, source: 'submission', text: t.text, submissionId: b.submissionId, documentId: t.documentId, language: b.language ?? null }));
});

detectionRoutes.get('/detections', async (req, res) => {
  const { db } = authOf(req);
  const { data, error } = await db.from('detection_analyses')
    .select('id, title, source, submission_id, language, word_count, provider, status, classification, ai_score, human_score, mixed_score, confidence_label, error, created_at, completed_at')
    .order('created_at', { ascending: false }).limit(200);
  if (error) throw fromDbError(error, 'detections');
  res.json(data);
});

detectionRoutes.get('/detections/:id', async (req, res) => {
  const { db } = authOf(req);
  const { data, error } = await db.from('detection_analyses').select('*').eq('id', param(req, 'id')).single();
  if (error || !data) throw fromDbError(error, 'detection');
  res.json({ ...data, explanation: data.explanation ? JSON.parse(data.explanation) : null });
});

detectionRoutes.post('/detections/:id/explain', aiLimiter, async (req, res) => {
  const auth = authOf(req);
  res.json(await explainDetection(auth, param(req, 'id'), await languagePref(req)));
});

detectionRoutes.delete('/detections/:id', async (req, res) => {
  const { db } = authOf(req);
  const { error } = await db.from('detection_analyses').delete().eq('id', param(req, 'id'));
  if (error) throw fromDbError(error, 'delete detection');
  res.status(204).end();
});
