import { unzipSync, strFromU8 } from 'fflate';
import { XMLParser } from 'fast-xml-parser';
import { cleanExtracted } from './text.js';
import type { ExtractedSegment, ExtractionNote, ExtractionResult, SegmentKind } from './types.js';
import { AppError } from '../http/errors.js';

/**
 * DOCX extraction that keeps document order (paragraphs, tables, text boxes, images) and derives
 * page numbers ONLY from Word's own layout markers (<w:lastRenderedPageBreak/>). Those markers
 * reflect Word's last pagination, so they are validated against the page count Word stored in
 * docProps/app.xml; if they disagree, page numbers are withheld rather than guessed.
 */

type XNode = Record<string, unknown>;

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
  htmlEntities: true,
});

const tagOf = (n: XNode) => Object.keys(n).find((k) => k !== ':@') ?? '';
const kids = (n: XNode): XNode[] => {
  const v = n[tagOf(n)];
  return Array.isArray(v) ? (v as XNode[]) : [];
};
const attrs = (n: XNode) => (n[':@'] as Record<string, string> | undefined) ?? {};
const textOf = (n: XNode): string => {
  if ('#text' in n) return String(n['#text'] ?? '');
  return kids(n).map(textOf).join('');
};

interface StyleInfo { headingLevel: number | null; isList: boolean }

function parseStyles(xml: string | null): Map<string, StyleInfo> {
  const map = new Map<string, StyleInfo>();
  if (!xml) return map;
  const doc = parser.parse(xml) as XNode[];
  const stylesNode = doc.find((n) => tagOf(n) === 'w:styles');
  for (const s of stylesNode ? kids(stylesNode) : []) {
    if (tagOf(s) !== 'w:style' || attrs(s)['w:type'] !== 'paragraph') continue;
    const id = attrs(s)['w:styleId'];
    if (!id) continue;
    let name = '';
    let outline: number | null = null;
    let isList = false;
    for (const c of kids(s)) {
      if (tagOf(c) === 'w:name') name = (attrs(c)['w:val'] ?? '').toLowerCase();
      if (tagOf(c) === 'w:pPr') {
        for (const p of kids(c)) {
          if (tagOf(p) === 'w:outlineLvl') outline = Number(attrs(p)['w:val']);
          if (tagOf(p) === 'w:numPr') isList = true;
        }
      }
    }
    const m = /^heading\s*(\d)/.exec(name);
    const level = m ? Number(m[1]) : name === 'title' ? 0 : name === 'subtitle' ? 1 : outline !== null && outline < 9 ? outline + 1 : null;
    map.set(id, { headingLevel: level, isList: isList || /list/.test(name) });
  }
  return map;
}

interface ParaResult {
  text: string;
  kind: SegmentKind;
  /** Character offsets (in `text`) at which a rendered page break occurs. */
  breaks: number[];
  images: string[];
  floating: string[];
}

function collectParagraph(p: XNode, styles: Map<string, StyleInfo>): ParaResult {
  let text = '';
  const breaks: number[] = [];
  const images: string[] = [];
  const floating: string[] = [];
  let kind: SegmentKind = 'paragraph';

  const visit = (n: XNode) => {
    const tag = tagOf(n);
    switch (tag) {
      case '#text':
        return;
      case 'w:pPr': {
        for (const c of kids(n)) {
          const t = tagOf(c);
          if (t === 'w:pStyle') {
            const st = styles.get(attrs(c)['w:val'] ?? '');
            if (st?.headingLevel !== null && st?.headingLevel !== undefined) kind = 'heading';
            else if (st?.isList) kind = 'list_item';
          }
          if (t === 'w:numPr' && kind !== 'heading') kind = 'list_item';
          if (t === 'w:outlineLvl' && Number(attrs(c)['w:val']) < 9) kind = 'heading';
        }
        return;
      }
      case 'w:t':
      case 'm:t':
        text += textOf(n);
        return;
      case 'w:tab':
      case 'w:cr':
        text += ' ';
        return;
      case 'w:br':
        if (attrs(n)['w:type'] !== 'page' && attrs(n)['w:type'] !== 'column') text += ' ';
        return;
      case 'w:noBreakHyphen':
        text += '-';
        return;
      case 'w:lastRenderedPageBreak':
        breaks.push(text.length);
        return;
      case 'w:drawing':
      case 'w:pict':
      case 'w:object': {
        let alt = '';
        const scan = (d: XNode) => {
          const t = tagOf(d);
          if (t === 'wp:docPr') alt = (attrs(d)['descr'] || attrs(d)['title'] || '').trim();
          if (t === 'w:txbxContent') {
            for (const tp of kids(d)) if (tagOf(tp) === 'w:p') {
              const inner = collectParagraph(tp, styles);
              if (inner.text.trim()) floating.push(inner.text);
            }
            return;
          }
          if (t === 'mc:Fallback') return;
          kids(d).forEach(scan);
        };
        scan(n);
        const hasPicture = JSON.stringify(n).includes('pic:pic') || tag !== 'w:drawing';
        if (hasPicture || floating.length === 0) images.push(alt);
        return;
      }
      case 'mc:AlternateContent': {
        const choice = kids(n).find((c) => tagOf(c) === 'mc:Choice');
        if (choice) kids(choice).forEach(visit);
        return;
      }
      case 'w:rPr':
      case 'w:delText':
      case 'w:instrText':
      case 'w:fldChar':
      case 'w:del':
      case 'w:moveFrom':
      case 'w:footnoteReference':
      case 'w:endnoteReference':
      case 'w:commentReference':
      case 'w:proofErr':
      case 'w:bookmarkStart':
      case 'w:bookmarkEnd':
        return;
      default:
        kids(n).forEach(visit);
    }
  };
  kids(p).forEach(visit);
  return { text, kind, breaks, images, floating };
}

export function extractDocx(bytes: Uint8Array): ExtractionResult {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => ['word/document.xml', 'word/styles.xml', 'docProps/app.xml'].includes(f.name),
    });
  } catch {
    throw new AppError(400, 'docx_unreadable', 'This Word document could not be opened. It may be damaged.');
  }
  const docXml = files['word/document.xml'];
  if (!docXml) throw new AppError(400, 'docx_unreadable', 'This file is not a valid Word (.docx) document.');
  const styles = parseStyles(files['word/styles.xml'] ? strFromU8(files['word/styles.xml']) : null);
  const appXml = files['docProps/app.xml'] ? strFromU8(files['docProps/app.xml']) : '';
  const wordPages = Number(/<Pages>(\d+)<\/Pages>/.exec(appXml)?.[1] ?? NaN);
  const savedByWord = /<Application>Microsoft/i.test(appXml);

  const parsed = parser.parse(strFromU8(docXml)) as XNode[];
  const documentNode = parsed.find((n) => tagOf(n) === 'w:document');
  const body = documentNode ? kids(documentNode).find((n) => tagOf(n) === 'w:body') : undefined;
  if (!body) throw new AppError(400, 'docx_unreadable', 'The Word document has no body content.');

  const hasRenderedBreaks = strFromU8(docXml).includes('lastRenderedPageBreak');
  const raw: Array<ExtractedSegment> = [];
  let page = 1;
  let heading: string | null = null;
  let imageCount = 0;

  const pushPara = (r: ParaResult, headingOverride?: string | null) => {
    const startPage = page + (r.breaks.length && r.breaks[0] === 0 ? 1 : 0);
    page += r.breaks.length;
    const text = cleanExtracted(r.text);
    if (text) {
      if (r.kind === 'heading') heading = text.slice(0, 200);
      raw.push({
        kind: r.kind,
        text,
        page: startPage,
        pageEnd: page !== startPage ? page : null,
        heading: r.kind === 'heading' ? null : headingOverride ?? heading,
      });
    }
    for (const f of r.floating) {
      const ft = cleanExtracted(f);
      if (ft) raw.push({ kind: 'paragraph', text: ft, page, pageEnd: null, heading });
    }
    for (const alt of r.images) {
      imageCount++;
      raw.push({ kind: 'image', text: alt ? `[image: ${cleanExtracted(alt).slice(0, 300)}]` : '[image]', page, pageEnd: null, heading });
    }
  };

  const flattenCell = (tc: XNode): ParaResult[] => {
    const out: ParaResult[] = [];
    for (const c of kids(tc)) {
      const t = tagOf(c);
      if (t === 'w:p') {
        out.push(collectParagraph(c, styles));
      } else if (t === 'w:tbl') {
        for (const tr of kids(c)) {
          if (tagOf(tr) !== 'w:tr') continue;
          for (const inner of kids(tr)) if (tagOf(inner) === 'w:tc') out.push(...flattenCell(inner));
        }
      } else if (t === 'w:sdt') {
        for (const s of kids(c)) if (tagOf(s) === 'w:sdtContent') out.push(...flattenCell(s));
      }
    }
    return out;
  };

  const handleTable = (tbl: XNode) => {
    for (const tr of kids(tbl)) {
      if (tagOf(tr) !== 'w:tr') continue;
      const cells = kids(tr).filter((c) => tagOf(c) === 'w:tc').map(flattenCell);
      // A row that breaks across pages may carry a marker in several cells: count it once.
      const rowHasBreak = cells.some((ps) => ps.some((p) => p.breaks.length > 0));
      const startsOnNewPage = cells.some((ps) => ps[0]?.breaks[0] === 0);
      for (const ps of cells) for (const p of ps) p.breaks = [];
      if (rowHasBreak && startsOnNewPage) page++;
      const cellTexts = cells.map((ps) => cleanExtracted(ps.map((p) => p.text).join(' / ')));
      const rowText = cellTexts.filter(Boolean).join(' | ');
      const label = cellTexts[0] && cellTexts[0].length <= 80 ? cellTexts[0] : null;
      if (rowText.length <= 700) {
        if (rowText) raw.push({ kind: 'table_row', text: rowText, page, pageEnd: null, heading });
        for (const ps of cells) for (const p of ps) {
          for (const f of p.floating) raw.push({ kind: 'paragraph', text: cleanExtracted(f), page, pageEnd: null, heading });
          for (const alt of p.images) {
            imageCount++;
            raw.push({ kind: 'image', text: alt ? `[image: ${cleanExtracted(alt).slice(0, 300)}]` : '[image]', page, pageEnd: null, heading });
          }
        }
      } else {
        cells.forEach((ps, ci) => ps.forEach((p) => pushPara(p, ci > 0 && label ? label : heading)));
      }
      if (rowHasBreak && !startsOnNewPage) page++;
    }
  };

  const walk = (nodes: XNode[]) => {
    for (const n of nodes) {
      const t = tagOf(n);
      if (t === 'w:p') pushPara(collectParagraph(n, styles));
      else if (t === 'w:tbl') handleTable(n);
      else if (t === 'w:sdt') {
        const content = kids(n).find((c) => tagOf(c) === 'w:sdtContent');
        if (content) walk(kids(content));
      } else if (t === 'w:customXml' || t === 'w:ins' || t === 'w:moveTo') walk(kids(n));
    }
  };
  walk(kids(body));

  const notes: ExtractionNote[] = [];
  let pageSource: ExtractionResult['pageSource'] = 'none';
  let pageCount: number | null = null;
  if (hasRenderedBreaks) {
    if (savedByWord && Number.isFinite(wordPages) && wordPages !== page) {
      notes.push({ code: 'word_page_markers_inconsistent', detail: { markers: page, word: wordPages } });
    } else {
      pageSource = 'word_rendered';
      pageCount = page;
      notes.push({ code: 'pages_from_word_layout' });
    }
  } else {
    notes.push({ code: 'docx_no_page_information' });
  }
  if (pageSource === 'none') for (const s of raw) { s.page = null; s.pageEnd = null; }
  if (!raw.some((s) => s.kind !== 'image')) {
    throw new AppError(422, 'no_extractable_text', 'No text could be found in this Word document.');
  }
  if (Number.isFinite(wordPages)) notes.push({ code: 'word_reported_pages', detail: { pages: wordPages } });
  return { segments: raw, pageCount, pageSource, imageCount, notes };
}
