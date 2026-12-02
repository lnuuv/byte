import { PDFDocument, PDFDict, PDFName, PDFRawStream, PDFRef, decodePDFRawStream } from 'pdf-lib';

/**
 * Exact repair for reversed Arabic lam-alef ligatures.
 *
 * Many Arabic PDFs (e.g. InDesign exports) draw "لا / لأ / لإ / لآ" as ONE ligature glyph whose
 * ToUnicode entry correctly maps to two code points (lam, alef). PDF text extractors read RTL
 * glyphs in visual order and then reverse the run character-by-character, which flips the
 * two-character ligature mapping and yields e.g. "اإللكترونية" instead of "الإلكترونية".
 *
 * Pre-reversing exactly those ToUnicode destinations makes the extractor's reversal land them in
 * the correct logical order. No heuristics or dictionaries are involved: only glyphs whose mapping
 * is a lam + alef-variant pair are touched.
 */

const LAM = 0x0644;
const ALEFS = new Set([0x0622, 0x0623, 0x0625, 0x0627]); // آ أ إ ا

function hexToUnits(hex: string): number[] {
  const clean = hex.replace(/\s+/g, '');
  const units: number[] = [];
  for (let i = 0; i + 4 <= clean.length; i += 4) units.push(parseInt(clean.slice(i, i + 4), 16));
  return units;
}
const unitsToHex = (units: number[]) => units.map((u) => u.toString(16).toUpperCase().padStart(4, '0')).join('');

function isLamAlef(units: number[]) {
  return units.length === 2 && units[0] === LAM && ALEFS.has(units[1]!);
}
function fixDest(hex: string): { hex: string; changed: boolean } {
  const units = hexToUnits(hex);
  if (isLamAlef(units)) return { hex: unitsToHex([units[1]!, units[0]!]), changed: true };
  return { hex, changed: false };
}

/** Rewrites a ToUnicode CMap program. Returns null when nothing needed changing. */
export function fixToUnicodeCMap(cmap: string): { cmap: string; fixed: number } | null {
  let fixed = 0;

  // bfchar: "<src> <dst>" pairs.
  let out = cmap.replace(/beginbfchar([\s\S]*?)endbfchar/g, (block, body: string) => {
    const newBody = body.replace(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>/g, (m, src: string, dst: string) => {
      const r = fixDest(dst);
      if (!r.changed) return m;
      fixed++;
      return `<${src.trim()}> <${r.hex}>`;
    });
    return `beginbfchar${newBody}endbfchar`;
  });

  // bfrange: "<lo> <hi> <dst>" (incrementing last unit) or "<lo> <hi> [<d1> <d2> ...]".
  const extraChars: string[] = [];
  out = out.replace(/(\d+)\s+beginbfrange([\s\S]*?)endbfrange/g, (block, _count: string, body: string) => {
    const kept: string[] = [];
    const entry = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[^\]]*\]|<[0-9A-Fa-f\s]+>)/g;
    let m: RegExpExecArray | null;
    let any = false;
    while ((m = entry.exec(body))) {
      const [, loHex, hiHex, dstRaw] = m as unknown as [string, string, string, string];
      const lo = parseInt(loHex, 16);
      const hi = parseInt(hiHex, 16);
      const width = loHex.length;
      if (dstRaw.startsWith('[')) {
        const dests = [...dstRaw.matchAll(/<([0-9A-Fa-f\s]+)>/g)].map((x) => x[1]!);
        if (!dests.some((d) => isLamAlef(hexToUnits(d)))) {
          kept.push(m[0]);
          continue;
        }
        any = true;
        dests.forEach((d, i) => {
          const r = fixDest(d);
          if (r.changed) fixed++;
          extraChars.push(`<${(lo + i).toString(16).toUpperCase().padStart(width, '0')}> <${r.hex}>`);
        });
        continue;
      }
      const base = hexToUnits(dstRaw.slice(1, -1));
      // Expand only ranges whose generated destinations include a lam-alef pair.
      let touches = false;
      for (let c = lo; c <= hi && c - lo < 256; c++) {
        const units = [...base];
        units[units.length - 1] = units[units.length - 1]! + (c - lo);
        if (isLamAlef(units)) touches = true;
      }
      if (!touches || hi - lo >= 256) {
        kept.push(m[0]);
        continue;
      }
      any = true;
      for (let c = lo; c <= hi; c++) {
        const units = [...base];
        units[units.length - 1] = units[units.length - 1]! + (c - lo);
        let hex = unitsToHex(units);
        if (isLamAlef(units)) {
          hex = unitsToHex([units[1]!, units[0]!]);
          fixed++;
        }
        extraChars.push(`<${c.toString(16).toUpperCase().padStart(width, '0')}> <${hex}>`);
      }
    }
    if (!any) return block;
    return kept.length ? `${kept.length} beginbfrange\n${kept.join('\n')}\nendbfrange` : '';
  });

  if (extraChars.length) {
    const blocks: string[] = [];
    for (let i = 0; i < extraChars.length; i += 100) {
      const part = extraChars.slice(i, i + 100);
      blocks.push(`${part.length} beginbfchar\n${part.join('\n')}\nendbfchar`);
    }
    out = out.includes('endcmap') ? out.replace('endcmap', `${blocks.join('\n')}\nendcmap`) : `${out}\n${blocks.join('\n')}`;
  }
  return fixed > 0 ? { cmap: out, fixed } : null;
}

/**
 * Repairs lam-alef ToUnicode entries in an already-loaded document (mutates it).
 * Returns how many entries/fonts were fixed; the caller re-serialises only if needed.
 */
export function repairArabicLigaturesInPlace(pdf: PDFDocument): { fixedEntries: number; fonts: number } {
  let fixedEntries = 0;
  let fonts = 0;
  const seen = new Set<string>();
  for (const [, obj] of pdf.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    const tu = obj.get(PDFName.of('ToUnicode'));
    if (!(tu instanceof PDFRef) || seen.has(tu.toString())) continue;
    seen.add(tu.toString());
    const stream = pdf.context.lookup(tu);
    if (!(stream instanceof PDFRawStream)) continue;
    let text: string;
    try {
      text = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
    } catch {
      continue;
    }
    if (!/0644/i.test(text)) continue;
    const res = fixToUnicodeCMap(text);
    if (!res) continue;
    pdf.context.assign(tu, pdf.context.stream(Buffer.from(res.cmap, 'latin1')));
    fixedEntries += res.fixed;
    fonts++;
  }
  return { fixedEntries, fonts };
}
