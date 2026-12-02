import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { extractDocx } from '../../src/server/documents/docxExtract';

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const p = (text: string, opts: { style?: string; breakBefore?: boolean } = {}) =>
  `<w:p>${opts.style ? `<w:pPr><w:pStyle w:val="${opts.style}"/></w:pPr>` : ''}<w:r>${opts.breakBefore ? '<w:lastRenderedPageBreak/>' : ''}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

function makeDocx(body: string, pages?: number, app = 'Microsoft Office Word') {
  const files: Record<string, Uint8Array> = {
    'word/document.xml': strToU8(`<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`),
    'word/styles.xml': strToU8(`<?xml version="1.0"?><w:styles ${W}><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`),
  };
  if (pages !== undefined) files['docProps/app.xml'] = strToU8(`<Properties><Application>${app}</Application><Pages>${pages}</Pages></Properties>`);
  return zipSync(files);
}

describe('DOCX extraction', () => {
  it('keeps order, headings, tables and Word-rendered page numbers when consistent', () => {
    const body = [
      p('مقدمة', { style: 'Heading1' }),
      p('الفقرة الأولى في الصفحة الأولى.'),
      p('الفقرة الثانية تبدأ في الصفحة الثانية.', { breakBefore: true }),
      '<w:tbl><w:tr><w:tc>' + p('12/A.P1') + '</w:tc><w:tc>' + p('شرح الغرض وطبيعة ممارسات العمل الآمنة') + '</w:tc></w:tr></w:tbl>',
    ].join('');
    const r = extractDocx(makeDocx(body, 2));
    expect(r.pageSource).toBe('word_rendered');
    expect(r.pageCount).toBe(2);
    expect(r.segments.map((s) => [s.kind, s.page])).toEqual([['heading', 1], ['paragraph', 1], ['paragraph', 2], ['table_row', 2]]);
    expect(r.segments[3]!.text).toBe('12/A.P1 | شرح الغرض وطبيعة ممارسات العمل الآمنة');
    expect(r.segments[1]!.heading).toBe('مقدمة');
  });

  it('withholds page numbers when Word markers disagree with Word’s own page count', () => {
    const r = extractDocx(makeDocx(p('أ') + p('ب', { breakBefore: true }) + p('ج', { breakBefore: true }), 2));
    expect(r.pageSource).toBe('none');
    expect(r.segments.every((s) => s.page === null)).toBe(true);
    expect(r.notes.map((n) => n.code)).toContain('word_page_markers_inconsistent');
  });

  it('reports no page information for files without rendered markers (e.g. LibreOffice)', () => {
    const r = extractDocx(makeDocx(p('نص فقط'), 1, 'LibreOffice'));
    expect(r.pageSource).toBe('none');
    expect(r.notes.map((n) => n.code)).toContain('docx_no_page_information');
  });

  it('skips deleted tracked-change text and field codes', () => {
    const body = '<w:p><w:r><w:t>keep</w:t></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del><w:r><w:instrText>PAGE</w:instrText></w:r></w:p>';
    expect(extractDocx(makeDocx(body)).segments[0]!.text).toBe('keep');
  });
});
