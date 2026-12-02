import { extractPdf } from './pdfExtract.js';
import { extractDocx } from './docxExtract.js';
import { cleanExtracted, detectReversedLigatureCorruption, repairReversedLigatureText } from './text.js';
import type { ExtractionResult, ExtractedSegment, StoredSegment } from './types.js';
import { AppError } from '../http/errors.js';

export const SUPPORTED_MIME = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
} as const;
export type FileKind = keyof typeof SUPPORTED_MIME;

/**
 * Determines the real file type from its bytes (never trusting the client's MIME type or name),
 * and rejects anything else. Legacy .doc files are rejected with a helpful message.
 */
export function detectFileKind(bytes: Uint8Array, filename: string): FileKind {
  const head = Buffer.from(bytes.subarray(0, 8));
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  if (head.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (head[0] === 0x50 && head[1] === 0x4b && (head[2] === 0x03 || head[2] === 0x05)) {
    if (ext === 'docx') return 'docx';
    const asText = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 4096))).toString('latin1');
    if (asText.includes('word/')) return 'docx';
    throw new AppError(400, 'unsupported_file_type', 'Only PDF, Word (.docx), plain text and Markdown files are supported.');
  }
  if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) {
    throw new AppError(400, 'legacy_doc_unsupported', 'Old Word (.doc) files are not supported. Save the file as .docx or PDF and upload again.');
  }
  if (ext === 'txt' || ext === 'md' || ext === 'markdown') {
    const sample = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 65536)));
    if (sample.includes(0)) throw new AppError(400, 'unsupported_file_type', 'The text file appears to be binary.');
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(sample);
    if ((decoded.match(/�/g)?.length ?? 0) > 20) {
      throw new AppError(400, 'text_encoding_unsupported', 'Text files must be UTF-8 encoded.');
    }
    return ext === 'txt' ? 'txt' : 'md';
  }
  throw new AppError(400, 'unsupported_file_type', 'Only PDF, Word (.docx), plain text and Markdown files are supported.');
}

function extractPlainText(bytes: Uint8Array, markdown: boolean): ExtractionResult {
  const text = new TextDecoder('utf-8').decode(bytes).replace(/\r\n?/g, '\n');
  const segments: ExtractedSegment[] = [];
  let heading: string | null = null;
  for (const block of text.split(/\n\s*\n/)) {
    const raw = block.trim();
    if (!raw) continue;
    const h = markdown ? /^(#{1,6})\s+(.+)$/.exec(raw) : null;
    if (h && !raw.includes('\n')) {
      heading = cleanExtracted(h[2]!);
      segments.push({ kind: 'heading', text: heading, page: null, pageEnd: null, heading: null });
      continue;
    }
    const isList = /^\s*([-*•]|\d+[.)])\s+/.test(raw);
    segments.push({ kind: isList ? 'list_item' : 'paragraph', text: cleanExtracted(raw.replace(/\n/g, ' ')), page: null, pageEnd: null, heading });
  }
  if (!segments.length) throw new AppError(422, 'no_extractable_text', 'The file contains no text.');
  return { segments, pageCount: null, pageSource: 'none', imageCount: 0, notes: [] };
}

async function extractByKind(bytes: Uint8Array, kind: FileKind): Promise<ExtractionResult> {
  switch (kind) {
    case 'pdf':
      return extractPdf(bytes);
    case 'docx':
      return extractDocx(bytes);
    case 'txt':
      return extractPlainText(bytes, false);
    case 'md':
      return extractPlainText(bytes, true);
  }
}

export async function extractDocument(bytes: Uint8Array, kind: FileKind): Promise<ExtractionResult> {
  const result = await extractByKind(bytes, kind);
  const allText = result.segments.map((s) => s.text).join('\n');
  if (detectReversedLigatureCorruption(allText)) {
    for (const s of result.segments) {
      s.text = repairReversedLigatureText(s.text);
      if (s.heading) s.heading = repairReversedLigatureText(s.heading);
    }
    result.notes.push({ code: 'source_text_ligatures_partially_repaired' });
  }
  return result;
}

/** Assigns sequence numbers, global paragraph numbers and per-page paragraph numbers. */
export function toStoredSegments(segments: ExtractedSegment[]): StoredSegment[] {
  const perPage = new Map<number, number>();
  let para = 0;
  return segments.map((s, i) => {
    para++;
    let inPage: number | null = null;
    if (s.page !== null) {
      inPage = (perPage.get(s.page) ?? 0) + 1;
      perPage.set(s.page, inPage);
    }
    return {
      seq: i + 1,
      page_number: s.page,
      page_end: s.pageEnd,
      para_in_page: inPage,
      para_index: para,
      heading: s.heading,
      kind: s.kind,
      text: s.text.slice(0, 20000),
      char_count: s.text.length,
    };
  });
}
