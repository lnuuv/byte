import type { Db } from '../db.js';
import { fromDbError } from '../http/errors.js';
import { embedTexts } from '../ai/service.js';
import { untrusted } from '../ai/persona.js';
import { normalizeForMatch, searchTokens, toKeywordQuery } from '../documents/text.js';
import { logger } from '../logger.js';

export interface RetrievedPassage {
  ref: string;
  chunkId: number;
  documentId: string;
  documentTitle: string;
  docType: string;
  authority: string;
  pageStart: number | null;
  pageEnd: number | null;
  heading: string | null;
  content: string;
  score: number;
  similarity: number | null;
}

export interface SearchOptions {
  documentIds?: string[];
  knowledgeOnly?: boolean;
  docTypes?: string[];
  unitId?: string | null;
  limit?: number;
  refPrefix?: string;
}

/**
 * Hybrid retrieval (semantic + keyword, fused in SQL). If embeddings are unavailable the search
 * degrades to keyword-only rather than failing — and reports which mode it used.
 */
export async function searchKnowledge(db: Db, userId: string, query: string, opts: SearchOptions = {}) {
  let embedding: number[] | null = null;
  let mode: 'hybrid' | 'keyword' = 'hybrid';
  try {
    const r = await embedTexts({ db, userId, feature: 'retrieval_query' }, [query.slice(0, 4000)], 'query');
    embedding = r.vectors[0] ?? null;
  } catch (err) {
    mode = 'keyword';
    logger.debug({ err }, 'query embedding unavailable; keyword search only');
  }
  const { data, error } = await db.rpc('match_chunks', {
    query_embedding: embedding ? JSON.stringify(embedding) : null,
    query_text: toKeywordQuery(query),
    match_count: opts.limit ?? 8,
    filter_document_ids: opts.documentIds ?? null,
    knowledge_only: opts.knowledgeOnly ?? true,
    filter_doc_types: opts.docTypes ?? null,
    filter_unit_id: opts.unitId ?? null,
  });
  if (error) throw fromDbError(error, 'match_chunks');
  const prefix = opts.refPrefix ?? 'K';
  const passages: RetrievedPassage[] = (data as Array<Record<string, unknown>>).map((r, i) => ({
    ref: `${prefix}${i + 1}`,
    chunkId: Number(r.chunk_id),
    documentId: String(r.document_id),
    documentTitle: String(r.document_title),
    docType: String(r.doc_type),
    authority: String(r.authority),
    pageStart: (r.page_start as number | null) ?? null,
    pageEnd: (r.page_end as number | null) ?? null,
    heading: (r.heading as string | null) ?? null,
    content: String(r.content),
    score: Number(r.score),
    similarity: r.similarity === null ? null : Number(r.similarity),
  }));
  return { passages, mode };
}

export function pagesLabel(start: number | null, end: number | null): string | null {
  if (start === null) return null;
  return end !== null && end !== start ? `${start}–${end}` : String(start);
}

/** Formats passages for a prompt: citation ref + provenance header + untrusted body. */
export function passagesForPrompt(passages: RetrievedPassage[]): string {
  if (!passages.length) return 'No relevant passages were found in the knowledge base.';
  return passages
    .map((p) => {
      const pages = pagesLabel(p.pageStart, p.pageEnd);
      return `[${p.ref}] authority=${p.authority}; type=${p.docType}; document="${p.documentTitle}"${pages ? `; pages ${pages}` : ''}${p.heading ? `; section="${p.heading}"` : ''}\n${untrusted('knowledge_base', p.content, { ref: p.ref })}`;
    })
    .join('\n\n');
}

/** Public citation shape returned to the client (no raw chunk text beyond a short excerpt). */
export function toCitation(p: RetrievedPassage) {
  return {
    ref: p.ref,
    documentId: p.documentId,
    documentTitle: p.documentTitle,
    authority: p.authority,
    docType: p.docType,
    pageStart: p.pageStart,
    pageEnd: p.pageEnd,
    heading: p.heading,
    excerpt: p.content.slice(0, 400),
  };
}

export interface SegmentRow {
  id: number;
  seq: number;
  page_number: number | null;
  page_end: number | null;
  para_in_page: number | null;
  para_index: number;
  heading: string | null;
  kind: string;
  text: string;
}

export async function loadSegments(db: Db, documentId: string): Promise<SegmentRow[]> {
  const all: SegmentRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('document_segments')
      .select('id, seq, page_number, page_end, para_in_page, para_index, heading, kind, text')
      .eq('document_id', documentId)
      .order('seq')
      .range(from, from + 999);
    if (error) throw fromDbError(error, 'load segments');
    all.push(...(data as SegmentRow[]));
    if (!data || data.length < 1000) break;
  }
  return all;
}

export function segmentLocation(s: Pick<SegmentRow, 'page_number' | 'page_end' | 'para_in_page' | 'para_index'>): string {
  if (s.page_number !== null) {
    const pages = s.page_end && s.page_end !== s.page_number ? `p.${s.page_number}–${s.page_end}` : `p.${s.page_number}`;
    return `${pages} ¶${s.para_in_page ?? '?'} (#${s.para_index})`;
  }
  return `¶${s.para_index}`;
}

/** Keyword search inside one report's segments (exact-phrase boost + token overlap). */
export function searchSegments(segments: SegmentRow[], query: string, limit = 8): SegmentRow[] {
  const q = normalizeForMatch(query);
  const qTokens = new Set(searchTokens(query).filter((t) => t.length > 2));
  if (!q) return [];
  const scored = segments
    .filter((s) => s.kind !== 'image')
    .map((s) => {
      const norm = normalizeForMatch(s.text);
      let score = norm.includes(q) ? 10 : 0;
      const toks = new Set(searchTokens(s.text));
      let overlap = 0;
      for (const t of qTokens) if (toks.has(t)) overlap++;
      score += qTokens.size ? (overlap / qTokens.size) * 5 : 0;
      return { s, score };
    })
    .filter((x) => x.score > 0.9)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.s);
}
