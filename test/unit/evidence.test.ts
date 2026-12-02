import { describe, expect, it } from 'vitest';
import { enforceEvidenceRule, quoteMatchScore, verifyEvidence } from '../../src/server/modules/assessment/evidence';
import type { SegmentRow } from '../../src/server/retrieval/search';

const seg = (seq: number, text: string, page: number | null = 3): SegmentRow => ({
  id: 100 + seq, seq, page_number: page, page_end: null, para_in_page: seq, para_index: seq, heading: null, kind: 'paragraph', text,
});

const report = [
  seg(1, 'مقدمة التقرير عن دعم تكنولوجيا المعلومات في الشركات.'),
  seg(2, 'تعتمد الشركة الأولى على فريق دعم داخلي، بينما تستعين الشركة الثانية بمزوّد خارجي، وهذا يؤثر في سرعة الاستجابة والتكلفة.'),
  seg(3, 'In conclusion, outsourcing reduces fixed costs but increases dependency on the provider.', 4),
];

describe('quote verification', () => {
  it('accepts exact quotes and tolerates Arabic spelling variants', () => {
    expect(quoteMatchScore('تستعين الشركة الثانية بمزوّد خارجي', report[1]!.text)).toBe(1);
    expect(quoteMatchScore('تستعين الشركه الثانيه بمزود خارجي', report[1]!.text)).toBe(1);
  });

  it('supports ellipses between quoted fragments', () => {
    expect(quoteMatchScore('تعتمد الشركة الأولى على فريق دعم داخلي … يؤثر في سرعة الاستجابة', report[1]!.text)).toBe(1);
  });

  it('rejects invented quotes', () => {
    expect(quoteMatchScore('قارن الطالب بين ثلاثة نماذج مختلفة للدعم الفني', report[1]!.text)).toBeLessThan(0.85);
  });

  it('relocates a correct quote cited under the wrong segment, with location from the data', () => {
    const [ev] = verifyEvidence([{ segment: 1, quote: 'outsourcing reduces fixed costs', stance: 'supports', explanation: '' }], report);
    expect(ev!.verified).toBe(true);
    expect(ev!.relocated).toBe(true);
    expect(ev!.segment).toBe(3);
    expect(ev!.page).toBe(4);
    expect(ev!.segmentId).toBe(103);
  });

  it('marks unfound quotes unverified and gives them no location', () => {
    const [ev] = verifyEvidence([{ segment: 2, quote: 'the student evaluated five emerging technologies in depth', stance: 'supports', explanation: '' }], report);
    expect(ev!.verified).toBe(false);
    expect(ev!.page).toBeNull();
    expect(ev!.segmentId).toBeNull();
  });

  it('downgrades "achieved" without a verified supporting quote to needs_review', () => {
    const unverified = verifyEvidence([{ segment: 2, quote: 'invented sentence that does not exist anywhere', stance: 'supports', explanation: '' }], report);
    expect(enforceEvidenceRule('achieved', unverified)).toEqual({ status: 'needs_review', downgraded: true });
    const verified = verifyEvidence([{ segment: 2, quote: 'تعتمد الشركة الأولى على فريق دعم داخلي', stance: 'supports', explanation: '' }], report);
    expect(enforceEvidenceRule('achieved', verified)).toEqual({ status: 'achieved', downgraded: false });
    expect(enforceEvidenceRule('not_achieved', unverified).status).toBe('not_achieved');
  });
});
