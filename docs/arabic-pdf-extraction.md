# Arabic PDF extraction: the lam-alef problem and its exact fix

## Symptom

Text extracted from many Arabic PDFs (including the Arabic Pearson BTEC student book) contains
reversed letter pairs: `اإللكترونية` instead of `الإلكترونية`, `لالستخدام` instead of
`للاستخدام`, `للكالب` instead of `للكلاب`. Poppler (`pdftotext`), PDF.js and PDFium all produce
the same errors.

## Root cause

Arabic fonts draw `لا لأ لإ لآ` as a single **ligature glyph**. The font's ToUnicode CMap maps that
glyph correctly to two code points (lam + alef). Text is stored in visual order, so extractors
reverse right-to-left runs to obtain logical order — **character by character**, which also
reverses the two characters produced by the single glyph.

## Fix (`src/server/documents/pdfLigatures.ts`)

Before extraction, the PDF's ToUnicode CMaps are rewritten so that every destination that is
exactly *lam + alef-variant* is stored pre-reversed. The extractor's character reversal then puts
it back in the correct order. `bfrange` entries are expanded to individual `bfchar` entries when a
range generates a lam-alef destination (ranges increment the last code unit, so swapping a range
destination in place would corrupt its neighbours). Nothing else is touched; no dictionary or
heuristic is involved. Measured on the 293-page student book: 116 entries repaired in 39 fonts.

## Text that was already corrupted

Word files created by copying from such PDFs contain the reversed pairs as real characters. A
conservative repair (`repairReversedLigatureText`) runs only when the corruption signature
(`ا[أإآ]ل`) clearly dominates the correct form (`ال[أإآ]`), fixing the unambiguous cases
(`اإل…` → `الإ…`, `لال…` → `للا…`). Mid-word cases such as `خالل` are ambiguous without a
dictionary and are left unchanged.
