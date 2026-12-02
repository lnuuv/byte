import { createHash, randomUUID } from 'node:crypto';
import type { AuthContext } from '../auth.js';
import type { Db } from '../db.js';
import { AppError, fromDbError } from '../http/errors.js';
import { logger } from '../logger.js';
import { startJob, type JobContext } from '../jobs.js';
import { embedTexts } from '../ai/service.js';
import { chunkSegments, type Chunk } from './chunker.js';
import { detectFileKind, extractDocument, SUPPORTED_MIME, toStoredSegments, type FileKind } from './extract.js';
import { detectLanguage } from './text.js';
import type { ExtractionNote, StoredSegment } from './types.js';

export const BUCKET = 'documents';

export type DocPurpose = 'knowledge' | 'assignment_brief' | 'submission' | 'detection';
export type DocType =
  | 'specification' | 'assessment_criteria' | 'textbook' | 'assignment_brief' | 'teaching_material'
  | 'assessment_example' | 'assessment_template' | 'guidance' | 'student_report' | 'other';
export type DocAuthority = 'official' | 'published' | 'institutional' | 'teacher' | 'historical' | 'student';

export interface NewDocumentMeta {
  purpose: DocPurpose;
  title: string;
  description?: string | null;
  docType: DocType;
  authority: DocAuthority;
  subjectId?: string | null;
  unitId?: string | null;
  academicLevel?: string | null;
  inKnowledgeBase: boolean;
  /** Whether to compute embeddings (semantic search). Keyword search always works. */
  embed: boolean;
}

function safeFileName(name: string): string {
  const base = name.normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/_+/g, '_').slice(-120);
  return base || 'document';
}

async function insertInBatches(db: Db, table: string, rows: Record<string, unknown>[], size: number, ctx?: JobContext, stage?: string, from = 0, to = 100) {
  for (let i = 0; i < rows.length; i += size) {
    ctx?.assertSessionValid();
    const { error } = await db.from(table).insert(rows.slice(i, i + size));
    if (error) throw fromDbError(error, `insert ${table}`);
    if (ctx && stage) await ctx.progress(stage, from + ((to - from) * Math.min(rows.length, i + size)) / rows.length);
  }
}

/** Embeds chunks; returns null vectors (keyword-only) if the embedding provider is unavailable. */
async function embedChunks(ctx: JobContext, title: string, chunks: Chunk[]): Promise<{ vectors: (number[] | null)[]; model: string | null; error: string | null }> {
  if (!chunks.length) return { vectors: [], model: null, error: null };
  try {
    const out: number[][] = [];
    let model = '';
    const BATCH = 100;
    for (let i = 0; i < chunks.length; i += BATCH) {
      ctx.assertSessionValid();
      const slice = chunks.slice(i, i + BATCH);
      const r = await embedTexts(
        { db: ctx.db, userId: ctx.userId, feature: 'document_embedding' },
        slice.map((c) => `${c.heading ? c.heading + '\n' : ''}${c.content}`),
        'document',
        slice.map(() => title),
      );
      out.push(...r.vectors);
      model = r.model;
      await ctx.progress('embedding', 45 + (45 * Math.min(chunks.length, i + BATCH)) / chunks.length);
    }
    return { vectors: out, model, error: null };
  } catch (err) {
    const code = err instanceof AppError ? err.code : 'embedding_failed';
    logger.warn({ err, jobId: ctx.jobId }, 'embedding unavailable; storing chunks for keyword search only');
    return { vectors: chunks.map(() => null), model: null, error: code };
  }
}

async function storeChunks(ctx: JobContext, documentId: string, title: string, chunks: Chunk[], embed: boolean) {
  await ctx.db.from('document_chunks').delete().eq('document_id', documentId);
  const emb = embed ? await embedChunks(ctx, title, chunks) : { vectors: chunks.map(() => null), model: null, error: 'embedding_skipped' };
  const rows = chunks.map((c, i) => ({
    document_id: documentId,
    owner_id: ctx.userId,
    seq: c.seq,
    page_start: c.page_start,
    page_end: c.page_end,
    heading: c.heading,
    segment_start: c.segment_start,
    segment_end: c.segment_end,
    content: c.content,
    search_text: c.search_text,
    token_estimate: c.token_estimate,
    embedding: emb.vectors[i] ? JSON.stringify(emb.vectors[i]) : null,
    embedding_model: emb.vectors[i] ? emb.model : null,
  }));
  await insertInBatches(ctx.db, 'document_chunks', rows, 80, ctx, 'storing_chunks', 90, 98);
  return emb.error;
}

/** Full ingestion: extract → segments → chunks → embeddings. Runs as a background job. */
async function ingest(ctx: JobContext, documentId: string, bytes: Uint8Array, kind: FileKind, title: string, embed: boolean) {
  const db = ctx.db;
  const setDoc = async (patch: Record<string, unknown>) => {
    const { error } = await db.from('documents').update(patch).eq('id', documentId);
    if (error) throw fromDbError(error, 'update document');
  };
  await setDoc({ status: 'extracting', status_detail: null, error_message: null });
  await ctx.progress('extracting', 5);
  const extraction = await extractDocument(bytes, kind);
  const segments: StoredSegment[] = toStoredSegments(extraction.segments);
  await ctx.progress('extracted', 20);

  await db.from('document_segments').delete().eq('document_id', documentId);
  await insertInBatches(
    db, 'document_segments',
    segments.map((s) => ({ ...s, document_id: documentId, owner_id: ctx.userId })),
    500, ctx, 'storing_segments', 20, 40,
  );

  const chunks = chunkSegments(segments);
  await setDoc({ status: 'embedding' });
  await ctx.progress('embedding', 45);
  const embeddingError = await storeChunks(ctx, documentId, title, chunks, embed);

  const notes: ExtractionNote[] = [...extraction.notes];
  if (embeddingError && embed) notes.push({ code: 'embeddings_unavailable', detail: { reason: embeddingError } });
  const language = detectLanguage(segments.slice(0, 400).map((s) => s.text).join(' '));
  await setDoc({
    status: 'ready',
    status_detail: embeddingError && embed ? 'keyword_only' : null,
    page_count: extraction.pageCount,
    page_source: extraction.pageSource,
    segment_count: segments.length,
    chunk_count: chunks.length,
    image_count: extraction.imageCount,
    language,
    extraction_notes: notes,
  });
  return { segments: segments.length, chunks: chunks.length, pages: extraction.pageCount, keywordOnly: Boolean(embeddingError && embed) };
}

function launchIngest(auth: AuthContext, documentId: string, bytes: Uint8Array, kind: FileKind, title: string, embed: boolean) {
  return startJob({
    db: auth.db,
    userId: auth.userId,
    tokenExpiresAt: auth.expiresAt,
    kind: 'document_ingest',
    targetId: documentId,
    run: (ctx) => ingest(ctx, documentId, bytes, kind, title, embed),
    onFailure: async (err, ctx) => {
      const message = err instanceof AppError ? err.message : 'Processing failed.';
      const code = err instanceof AppError ? err.code : 'processing_failed';
      await ctx.db.from('documents').update({ status: 'failed', status_detail: code, error_message: message }).eq('id', documentId);
    },
  });
}

/**
 * Validates an uploaded file, stores the original privately (owner-scoped path, RLS-protected),
 * records the document, and starts background processing.
 */
export async function createDocument(auth: AuthContext, file: { buffer: Buffer; originalname: string; size: number }, meta: NewDocumentMeta) {
  if (!file.size) throw new AppError(400, 'empty_file', 'The uploaded file is empty.');
  const bytes = new Uint8Array(file.buffer);
  const kind = detectFileKind(bytes, file.originalname);
  const id = randomUUID();
  const path = `${auth.userId}/${id}/${safeFileName(file.originalname)}`;
  const sha256 = createHash('sha256').update(file.buffer).digest('hex');

  const { error: upErr } = await auth.db.storage.from(BUCKET).upload(path, file.buffer, {
    contentType: SUPPORTED_MIME[kind], upsert: false, cacheControl: 'private, max-age=0',
  });
  if (upErr) {
    logger.error({ err: upErr.message }, 'storage upload failed');
    throw new AppError(502, 'storage_upload_failed', 'The file could not be stored. Please try again.');
  }

  const { data, error } = await auth.db.from('documents').insert({
    id,
    owner_id: auth.userId,
    purpose: meta.purpose,
    title: meta.title.slice(0, 300),
    description: meta.description ?? null,
    doc_type: meta.docType,
    authority: meta.authority,
    subject_id: meta.subjectId ?? null,
    unit_id: meta.unitId ?? null,
    academic_level: meta.academicLevel ?? null,
    original_filename: file.originalname.slice(0, 255),
    storage_path: path,
    mime_type: SUPPORTED_MIME[kind],
    file_size: file.size,
    sha256,
    in_knowledge_base: meta.inKnowledgeBase,
    status: 'pending',
    metadata: { embed: meta.embed, file_kind: kind },
  }).select().single();
  if (error || !data) {
    await auth.db.storage.from(BUCKET).remove([path]);
    throw fromDbError(error, 'insert document');
  }
  const jobId = await launchIngest(auth, id, bytes, kind, meta.title, meta.embed);
  return { document: data, jobId };
}

/** Re-runs processing from the stored original (retry after failure, or to add embeddings). */
export async function reprocessDocument(auth: AuthContext, documentId: string) {
  const { data: doc, error } = await auth.db.from('documents').select('id, storage_path, original_filename, title, metadata, status').eq('id', documentId).single();
  if (error || !doc) throw fromDbError(error, 'load document');
  if (['extracting', 'embedding'].includes(doc.status)) {
    const { data: running } = await auth.db.from('ai_jobs').select('id, heartbeat_at, status').eq('target_id', documentId).in('status', ['queued', 'running']).order('created_at', { ascending: false }).limit(1);
    const beat = running?.[0]?.heartbeat_at ? Date.parse(running[0].heartbeat_at) : 0;
    if (running?.length && Date.now() - beat < 120_000) throw new AppError(409, 'already_processing', 'This document is already being processed.');
  }
  const { data: blob, error: dlErr } = await auth.db.storage.from(BUCKET).download(doc.storage_path);
  if (dlErr || !blob) throw new AppError(502, 'storage_download_failed', 'The original file could not be read from storage.');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const kind = detectFileKind(bytes, doc.original_filename);
  await auth.db.from('documents').update({ status: 'pending', error_message: null, status_detail: null }).eq('id', documentId);
  const embed = (doc.metadata as { embed?: boolean } | null)?.embed !== false;
  return launchIngest(auth, documentId, bytes, kind, doc.title, embed);
}

export async function deleteDocument(auth: AuthContext, documentId: string) {
  const { data: doc, error } = await auth.db.from('documents').select('id, storage_path').eq('id', documentId).single();
  if (error || !doc) throw fromDbError(error, 'load document');
  const { error: delErr } = await auth.db.from('documents').delete().eq('id', documentId);
  if (delErr) throw fromDbError(delErr, 'delete document');
  const { error: rmErr } = await auth.db.storage.from(BUCKET).remove([doc.storage_path]);
  if (rmErr) logger.warn({ err: rmErr.message, documentId }, 'storage object removal failed');
}

/** Short-lived signed URL so the teacher can open the original file. */
export async function signedDownloadUrl(auth: AuthContext, documentId: string) {
  const { data: doc, error } = await auth.db.from('documents').select('storage_path, original_filename').eq('id', documentId).single();
  if (error || !doc) throw fromDbError(error, 'load document');
  const { data, error: sErr } = await auth.db.storage.from(BUCKET).createSignedUrl(doc.storage_path, 300, { download: doc.original_filename });
  if (sErr || !data) throw new AppError(502, 'signed_url_failed', 'Could not create a download link.');
  return data.signedUrl;
}
