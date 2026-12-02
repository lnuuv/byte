import { describe, expect, it } from 'vitest';
import { chunkSegments } from '../../src/server/documents/chunker';
import type { StoredSegment } from '../../src/server/documents/types';

const mk = (seq: number, text: string, page: number, kind: StoredSegment['kind'] = 'paragraph', heading: string | null = 'H'): StoredSegment => ({
  seq, page_number: page, page_end: null, para_in_page: 1, para_index: seq, heading, kind, text, char_count: text.length,
});

describe('chunker', () => {
  it('keeps page ranges and does not cross headings once content has accumulated', () => {
    const segs = [mk(1, 'Intro', 1, 'heading', null), ...Array.from({ length: 6 }, (_, i) => mk(i + 2, 'x'.repeat(300), 1 + Math.floor(i / 3))), mk(8, 'Next section', 3, 'heading', null), mk(9, 'y'.repeat(200), 3)];
    const chunks = chunkSegments(segs);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]!.page_start).toBe(1);
    const last = chunks[chunks.length - 1]!;
    expect(last.heading).toBe('Next section');
    expect(last.page_start).toBe(3);
  });

  it('splits oversized paragraphs by sentence', () => {
    const long = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} explains a concept in detail.`).join(' ');
    const chunks = chunkSegments([mk(1, long, 5)]);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.content.length <= 1300)).toBe(true);
    expect(chunks.every((c) => c.segment_start === 1 && c.page_start === 5)).toBe(true);
  });

  it('excludes image markers from retrieval chunks', () => {
    const chunks = chunkSegments([mk(1, '[image]', 1, 'image'), mk(2, 'Real text here', 1)]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.content).toBe('Real text here');
  });
});
