import { PDFDocument, PDFDict, PDFName, PDFRawStream, PDFStream, PDFRef, PDFNumber } from 'pdf-lib';
import { repairArabicLigaturesInPlace } from './pdfLigatures.js';
import { cleanExtracted } from './text.js';
import type { ExtractedSegment, ExtractionNote, ExtractionResult, SegmentKind } from './types.js';
import { AppError } from '../http/errors.js';

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjsPromise: Promise<PdfJs> | null = null;
function loadPdfJs() {
  pdfjsPromise ??= import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsPromise;
}

interface Item { str: string; x: number; y: number; w: number; h: number }
interface Fragment { text: string; x0: number; x1: number; y: number; h: number; rtl: boolean }
interface Line { y: number; h: number; items: Item[] }

const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/g;
const LATIN = /[A-Za-z]/g;
const BULLET = /^\s*([•●▪■◦•▪●\-–]|\(?[0-9٠-٩]{1,2}[.)]|[a-zA-Z][.)])\s+/;

function countMatches(s: string, re: RegExp) {
  return s.match(re)?.length ?? 0;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

/** Groups positioned text items into visual lines. */
function buildLines(items: Item[]): Line[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Line[] = [];
  for (const it of sorted) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.y - it.y) <= 0.45 * Math.max(line.h, it.h, 4)) {
      line.items.push(it);
      line.h = Math.max(line.h, it.h);
    } else {
      lines.push({ y: it.y, h: it.h, items: [it] });
    }
  }
  return lines;
}

/** Splits a line at wide horizontal gaps (columns, table cells) and orders text logically. */
function lineToFragments(line: Line, pageRtl: boolean): Fragment[] {
  const items = [...line.items].sort((a, b) => a.x - b.x);
  const groups: Item[][] = [];
  for (const it of items) {
    const g = groups[groups.length - 1];
    const prev = g?.[g.length - 1];
    if (g && prev && it.x - (prev.x + prev.w) <= Math.max(1.6 * Math.max(prev.h, it.h), 10)) g.push(it);
    else groups.push([it]);
  }
  return groups.map((g) => {
    const raw = g.map((i) => i.str).join('');
    // Base direction: any Arabic on an RTL page means an RTL paragraph with embedded LTR runs.
    const arabic = countMatches(raw, ARABIC);
    const rtl = arabic > 0 && (pageRtl || arabic >= countMatches(raw, LATIN));
    const ordered = rtl ? [...g].reverse() : g;
    let text = '';
    for (let i = 0; i < ordered.length; i++) {
      const cur = ordered[i]!;
      if (i > 0) {
        const prev = ordered[i - 1]!;
        const gap = rtl ? prev.x - (cur.x + cur.w) : cur.x - (prev.x + prev.w);
        const needsSpace = gap > 0.12 * Math.max(cur.h, prev.h) && !/\s$/.test(text) && !/^\s/.test(cur.str);
        if (needsSpace) text += ' ';
      }
      text += cur.str;
    }
    const x0 = Math.min(...g.map((i) => i.x));
    const x1 = Math.max(...g.map((i) => i.x + i.w));
    return { text: text.replace(/\s+/g, ' ').trim(), x0, x1, y: line.y, h: line.h, rtl };
  }).filter((f) => f.text.length > 0);
}

/**
 * Orders fragments for reading. Detects one vertical gutter (two-column layouts) and reads
 * the columns in script direction, interleaving full-width blocks (headings, figures) by height.
 */
function orderFragments(frags: Fragment[], pageRtl: boolean): Array<Fragment & { col: number }> {
  const withCol = (f: Fragment, col: number) => ({ ...f, col });
  if (frags.length < 8) return [...frags].sort((a, b) => b.y - a.y || (pageRtl ? b.x1 - a.x1 : a.x0 - b.x0)).map((f) => withCol(f, 0));
  const minX = Math.min(...frags.map((f) => f.x0));
  const maxX = Math.max(...frags.map((f) => f.x1));
  const span = maxX - minX;
  if (span < 100) return [...frags].sort((a, b) => b.y - a.y).map((f) => withCol(f, 0));

  const BIN = 4;
  const bins = new Array(Math.ceil(span / BIN) + 1).fill(0) as number[];
  for (const f of frags) {
    if (f.x1 - f.x0 > 0.8 * span) continue; // full-width blocks do not define columns
    for (let b = Math.floor((f.x0 - minX) / BIN); b <= Math.floor((f.x1 - minX) / BIN); b++) bins[b] = (bins[b] ?? 0) + 1;
  }
  let best: { start: number; end: number } | null = null;
  let runStart = -1;
  for (let b = 0; b <= bins.length; b++) {
    const empty = b < bins.length && bins[b] === 0;
    if (empty && runStart < 0) runStart = b;
    if (!empty && runStart >= 0) {
      const start = minX + runStart * BIN;
      const end = minX + b * BIN;
      const mid = (start + end) / 2;
      if (end - start >= 8 && mid > minX + 0.15 * span && mid < minX + 0.85 * span && (!best || end - start > best.end - best.start)) {
        best = { start, end };
      }
      runStart = -1;
    }
  }
  if (!best) return [...frags].sort((a, b) => b.y - a.y || (pageRtl ? b.x1 - a.x1 : a.x0 - b.x0)).map((f) => withCol(f, 0));
  const gutter = (best.start + best.end) / 2;
  const left = frags.filter((f) => f.x1 <= gutter);
  const right = frags.filter((f) => f.x0 >= gutter);
  if (left.length < 3 || right.length < 3) return [...frags].sort((a, b) => b.y - a.y).map((f) => withCol(f, 0));
  const spanning = frags.filter((f) => f.x0 < gutter && f.x1 > gutter).sort((a, b) => b.y - a.y);

  const first = pageRtl ? right : left;
  const second = pageRtl ? left : right;
  const out: Array<Fragment & { col: number }> = [];
  let upper = Infinity;
  const bands = [...spanning, null];
  for (const s of bands) {
    const lower = s ? s.y : -Infinity;
    const inBand = (f: Fragment) => f.y < upper && f.y > lower;
    out.push(...first.filter(inBand).sort((a, b) => b.y - a.y).map((f) => withCol(f, 1)));
    out.push(...second.filter(inBand).sort((a, b) => b.y - a.y).map((f) => withCol(f, 2)));
    if (s) out.push(withCol(s, 0));
    upper = lower;
  }
  return out;
}

const SLUG = /\.indd\b|^\d{1,2}\/\d{1,2}\/\d{2,4}\s+\d{1,2}:\d{2}/i;

/** Counts raster images available to each page (resources), without decoding pixel data. */
function countImagesPerPage(pdf: PDFDocument): number[] {
  const counts: number[] = [];
  const isLargeImage = (stream: PDFStream | PDFRawStream) => {
    const dict = stream.dict;
    if (dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) return false;
    const w = dict.get(PDFName.of('Width'));
    const h = dict.get(PDFName.of('Height'));
    const wn = w instanceof PDFNumber ? w.asNumber() : 0;
    const hn = h instanceof PDFNumber ? h.asNumber() : 0;
    return wn * hn >= 120 * 120;
  };
  const visit = (resources: PDFDict | undefined, depth: number, seen: Set<string>): number => {
    if (!resources || depth > 2) return 0;
    const xobjs = resources.lookup(PDFName.of('XObject'));
    if (!(xobjs instanceof PDFDict)) return 0;
    let n = 0;
    for (const [, ref] of xobjs.entries()) {
      const key = ref instanceof PDFRef ? ref.toString() : '';
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      const obj = ref instanceof PDFRef ? pdf.context.lookup(ref) : ref;
      if (!(obj instanceof PDFRawStream || obj instanceof PDFStream)) continue;
      if (isLargeImage(obj)) n++;
      else if (obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Form')) {
        const res = obj.dict.lookup(PDFName.of('Resources'));
        n += visit(res instanceof PDFDict ? res : undefined, depth + 1, seen);
      }
    }
    return n;
  };
  for (const page of pdf.getPages()) {
    try {
      counts.push(visit(page.node.Resources(), 0, new Set()));
    } catch {
      counts.push(0);
    }
  }
  return counts;
}

export async function extractPdf(input: Uint8Array): Promise<ExtractionResult> {
  const notes: ExtractionNote[] = [];
  let bytes = input;
  let imagesPerPage: number[] = [];

  // One pdf-lib pass: count images and repair ligature mappings, re-serialising only if needed.
  try {
    let probe: PDFDocument | null = await PDFDocument.load(input, { updateMetadata: false, throwOnInvalidObject: false, ignoreEncryption: true });
    imagesPerPage = countImagesPerPage(probe);
    const lig = repairArabicLigaturesInPlace(probe);
    if (lig.fixedEntries > 0) {
      bytes = await probe.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
      notes.push({ code: 'arabic_ligatures_repaired', detail: { entries: lig.fixedEntries, fonts: lig.fonts } });
    }
    probe = null;
  } catch {
    notes.push({ code: 'pdf_structure_probe_failed' });
  }

  const pdfjs = await loadPdfJs();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  let doc;
  try {
    doc = await loadingTask.promise;
  } catch (err) {
    await loadingTask.destroy().catch(() => undefined);
    const msg = (err as Error)?.message ?? '';
    if (/password/i.test(msg)) throw new AppError(400, 'pdf_encrypted', 'This PDF is password-protected. Upload an unprotected copy.');
    throw new AppError(400, 'pdf_unreadable', 'This PDF could not be read. It may be damaged.');
  }

  const pageCount = doc.numPages;
  interface PageFrags { page: number; height: number; frags: Array<Fragment & { col: number }> }
  const pages: PageFrags[] = [];
  let totalChars = 0;

  for (let p = 1; p <= pageCount; p++) {
    const page = await doc.getPage(p);
    const viewport = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const items: Item[] = [];
    const drawn = new Map<string, Array<{ x: number; y: number }>>();
    for (const raw of tc.items) {
      if (!('str' in raw) || !raw.str || !raw.str.trim()) continue;
      const t = raw.transform as number[];
      if (Math.abs(t[1] ?? 0) > 0.2 * Math.abs(t[0] ?? 1)) continue; // skip rotated text
      const h = Math.max(raw.height || Math.hypot(t[2] ?? 0, t[3] ?? 0), 1);
      const x = t[4] ?? 0;
      const y = t[5] ?? 0;
      // Designs often draw the same text several times (outline/shadow effects): keep one copy.
      const prev = drawn.get(raw.str);
      if (prev?.some((p) => Math.abs(p.x - x) < 0.6 * h && Math.abs(p.y - y) < 0.6 * h)) continue;
      drawn.set(raw.str, [...(prev ?? []), { x, y }]);
      items.push({ str: raw.str, x, y, w: raw.width || 0, h });
    }
    const lines = buildLines(items);
    const allText = items.map((i) => i.str).join('');
    const pageRtl = countMatches(allText, ARABIC) >= countMatches(allText, LATIN);
    const frags = lines.flatMap((l) => lineToFragments(l, pageRtl));
    const ordered = orderFragments(frags, pageRtl);
    totalChars += frags.reduce((a, f) => a + f.text.length, 0);
    pages.push({ page: p, height: viewport.height, frags: ordered });
    page.cleanup();
  }
  await loadingTask.destroy();

  if (totalChars === 0) {
    throw new AppError(422, 'no_extractable_text', 'No text could be extracted. The PDF may be scanned images; OCR is not supported yet.');
  }
  if (totalChars < 40 * pageCount) notes.push({ code: 'little_text_possibly_scanned', detail: { chars: totalChars, pages: pageCount } });

  // Remove running headers/footers: short lines in the top/bottom margins repeated across pages.
  const marginKey = (f: Fragment, height: number) => {
    const inMargin = f.y > height * 0.92 || f.y < height * 0.08;
    return inMargin ? f.text.replace(/[0-9٠-٩]+/g, '#').trim() : null;
  };
  const keyPages = new Map<string, number>();
  for (const pg of pages) {
    const keys = new Set(pg.frags.map((f) => marginKey(f, pg.height)).filter((k): k is string => !!k));
    for (const k of keys) keyPages.set(k, (keyPages.get(k) ?? 0) + 1);
  }
  const repeatThreshold = Math.max(3, Math.ceil(pageCount * 0.2));
  let removedMargin = 0;

  const segments: ExtractedSegment[] = [];
  let currentHeading: string | null = null;

  for (const pg of pages) {
    const frags = pg.frags.filter((f) => {
      const k = marginKey(f, pg.height);
      const drop = k !== null && ((keyPages.get(k) ?? 0) >= repeatThreshold || /^#$/.test(k) || SLUG.test(f.text));
      if (drop) removedMargin++;
      return !drop && !SLUG.test(f.text);
    });
    const bodySize = median(frags.flatMap((f) => Array(Math.min(20, Math.ceil(f.text.length / 20))).fill(f.h) as number[]));

    let buf: { text: string; kind: SegmentKind } | null = null;
    let prev: (Fragment & { col: number }) | null = null;
    const flush = () => {
      if (!buf) return;
      const text = cleanExtracted(buf.text);
      if (text) {
        if (buf.kind === 'heading') currentHeading = text.slice(0, 200);
        segments.push({ kind: buf.kind, text, page: pg.page, pageEnd: null, heading: buf.kind === 'heading' ? null : currentHeading });
      }
      buf = null;
    };

    for (const f of frags) {
      const isHeading = bodySize > 0 && f.h >= bodySize * 1.2 && f.text.length <= 160 && !/[.:؛;]$/.test(f.text);
      const isBullet = BULLET.test(f.text);
      const newBlock =
        !prev ||
        prev.col !== f.col ||
        prev.y - f.y > 1.75 * Math.max(prev.h, f.h) ||
        prev.y < f.y ||
        Math.abs(prev.h - f.h) > 0.25 * Math.max(prev.h, f.h) ||
        isBullet ||
        isHeading ||
        buf?.kind === 'heading';
      if (newBlock) {
        flush();
        buf = { text: f.text, kind: isHeading ? 'heading' : isBullet ? 'list_item' : 'paragraph' };
      } else if (buf) {
        const b: { text: string; kind: SegmentKind } = buf;
        if (/[A-Za-z]-$/.test(b.text) && /^[a-z]/.test(f.text)) b.text = b.text.slice(0, -1) + f.text;
        else b.text += ' ' + f.text;
      }
      prev = f;
    }
    flush();

    const imgs = imagesPerPage[pg.page - 1] ?? 0;
    for (let i = 0; i < imgs; i++) {
      segments.push({ kind: 'image', text: '[image]', page: pg.page, pageEnd: null, heading: currentHeading });
    }
  }
  if (removedMargin) notes.push({ code: 'running_headers_removed', detail: { lines: removedMargin } });

  return {
    segments,
    pageCount,
    pageSource: 'pdf',
    imageCount: imagesPerPage.reduce((a, b) => a + b, 0),
    notes,
  };
}
