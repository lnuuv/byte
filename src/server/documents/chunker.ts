import type { StoredSegment } from './types.js';
import { estimateTokens, splitSentences, toSearchText } from './text.js';

export interface Chunk {
  seq: number;
  page_start: number | null;
  page_end: number | null;
  heading: string | null;
  segment_start: number;
  segment_end: number;
  content: string;
  search_text: string;
  token_estimate: number;
}

const TARGET = 1100; // characters
const MAX = 1800;

/**
 * Packs consecutive segments into retrieval chunks of roughly TARGET characters, never crossing
 * a heading boundary, carrying a one-segment overlap for context, and splitting oversized
 * paragraphs by sentence. Each chunk keeps the page range and section heading it came from.
 */
export function chunkSegments(segments: StoredSegment[]): Chunk[] {
  const usable = segments.filter((s) => s.kind !== 'image' && s.text.trim().length > 0);
  const chunks: Chunk[] = [];
  let buf: StoredSegment[] = [];
  let size = 0;

  const emit = (parts: StoredSegment[]) => {
    if (!parts.length) return;
    const content = parts.map((p) => (p.kind === 'heading' ? `## ${p.text}` : p.text)).join('\n');
    const pages = parts.map((p) => p.page_number).filter((p): p is number => p !== null);
    const ends = parts.map((p) => p.page_end ?? p.page_number).filter((p): p is number => p !== null);
    const heading = parts.find((p) => p.kind === 'heading')?.text ?? parts[0]!.heading ?? null;
    chunks.push({
      seq: chunks.length + 1,
      page_start: pages.length ? Math.min(...pages) : null,
      page_end: ends.length ? Math.max(...ends) : null,
      heading,
      segment_start: parts[0]!.seq,
      segment_end: parts[parts.length - 1]!.seq,
      content,
      search_text: toSearchText(`${heading ?? ''} ${content}`),
      token_estimate: estimateTokens(content),
    });
  };

  for (const seg of usable) {
    if (seg.text.length > MAX) {
      emit(buf);
      buf = [];
      size = 0;
      let piece = '';
      for (const sentence of splitSentences(seg.text)) {
        if (piece && piece.length + sentence.length > TARGET) {
          emit([{ ...seg, text: piece }]);
          piece = '';
        }
        piece = piece ? `${piece} ${sentence}` : sentence;
      }
      if (piece) emit([{ ...seg, text: piece }]);
      continue;
    }
    const headingBreak = seg.kind === 'heading' && size > 200;
    if ((size + seg.text.length > TARGET && size > 0) || headingBreak) {
      emit(buf);
      const last = buf[buf.length - 1];
      buf = !headingBreak && last && last.text.length < 400 && last.kind !== 'heading' ? [last] : [];
      size = buf.reduce((a, b) => a + b.text.length, 0);
    }
    buf.push(seg);
    size += seg.text.length;
  }
  emit(buf);
  return chunks;
}
