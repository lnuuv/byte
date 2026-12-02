import { describe, expect, it } from 'vitest';
import { extractCriteriaFromSegments, parseCriterionCode } from '../../src/server/modules/assignments/criteria';
import type { SegmentRow } from '../../src/server/retrieval/search';

let n = 0;
const s = (text: string, kind: SegmentRow['kind'] = 'paragraph'): SegmentRow => {
  n++;
  return { id: n, seq: n, page_number: null, page_end: null, para_in_page: null, para_index: n, heading: null, kind, text };
};

describe('criterion codes', () => {
  it('parses unit-prefixed, multi-aim and bare codes', () => {
    expect(parseCriterionCode('12/A.P1')).toMatchObject({ code: '12/A.P1', aim: 'A', band: 'pass' });
    expect(parseCriterionCode('7/BC.D3')).toMatchObject({ code: '7/BC.D3', aim: 'BC', band: 'distinction' });
    expect(parseCriterionCode('B.M2')).toMatchObject({ code: 'B.M2', band: 'merit' });
    expect(parseCriterionCode('الوحدة 12')).toBeNull();
  });
});

describe('deterministic criteria extraction', () => {
  it('reads "code | description" table rows (Word briefs)', () => {
    const c = extractCriteriaFromSegments([
      s('مرجع الوحدة/المعايير | لتحقيق المعايير، يجب عليك إثبات قدرتك على ما يأتي:', 'table_row'),
      s('12/A.D1 | تقييم احتياجات وخصائص الدعم لأنظمة تكنولوجيا المعلومات المختلفة.', 'table_row'),
      s('12/A.P1 | شرح الغرض وطبيعة ممارسات العمل الآمنة المطلوبة.', 'table_row'),
    ]);
    expect(c.map((x) => x.code)).toEqual(['12/A.P1', '12/A.D1']); // sorted P → M → D
    expect(c[0]!.description).toContain('ممارسات العمل الآمنة');
  });

  it('reads "code description" paragraphs (Pearson PDFs)', () => {
    const c = extractCriteriaFromSegments([s('A.P1 المقارنة بين مبادئ تصميم المواقع الإلكترونية المستخدمة في موقعين.'), s('A.M1 تحليل كيفية استخدام مبادئ تصميم المواقع الإلكترونية.')]);
    expect(c.map((x) => x.code)).toEqual(['A.P1', 'A.M1']);
  });

  it('reads alternating code / description paragraphs', () => {
    const c = extractCriteriaFromSegments([s('A.P1'), s('المقارنة بين مبادئ تصميم المواقع الإلكترونية'), s('B.P2'), s('إنتاج تصميمات لموقع إلكتروني يلبي متطلبات العميل')]);
    expect(c.map((x) => x.code)).toEqual(['A.P1', 'B.P2']);
  });

  it('ignores code lists and isolated references (no invented pairings)', () => {
    const c = extractCriteriaFromSegments([
      s('A.P1, A.M1, A.D1'),
      s('النشاط 2 - الوقت المقترح 4 ساعات يرغب مالكو الشركة في رؤية بعض التصميمات الأولية للموقع.'),
      s('C.P6'),
      s('معايير التقييم', 'heading'),
    ]);
    expect(c).toEqual([]);
  });
});
