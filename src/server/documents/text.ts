/**
 * Text utilities shared by extraction, retrieval and evidence verification.
 * Arabic-aware: normalises letter variants and diacritics so that search and quote matching
 * are robust to spelling variation, without altering the text shown to teachers.
 */

const ARABIC_LETTER = /[ء-يٱ-ۓۺ-ۿ]/g;
const LATIN_LETTER = /[A-Za-z]/g;
const ARABIC_DIACRITICS = /[ؐ-ًؚ-ٰٟۖ-ۭ]/g;
const TATWEEL = /ـ/g;
const PRESENTATION_FORMS = /[ﭐ-﷿ﹰ-﻿]/;
const ZERO_WIDTH = /[​-‏‪-‮⁦-⁩﻿]/g;

export type Lang = 'ar' | 'en' | 'mixed' | 'unknown';

export function detectLanguage(text: string): Lang {
  const sample = text.length > 20000 ? text.slice(0, 20000) : text;
  const ar = sample.match(ARABIC_LETTER)?.length ?? 0;
  const en = sample.match(LATIN_LETTER)?.length ?? 0;
  const total = ar + en;
  if (total < 20) return 'unknown';
  if (ar / total >= 0.7) return 'ar';
  if (en / total >= 0.7) return 'en';
  return 'mixed';
}

/** Cleans extracted text for display/storage (keeps diacritics; fixes invisible/presentation chars). */
export function cleanExtracted(text: string): string {
  let t = text.replace(ZERO_WIDTH, '');
  if (PRESENTATION_FORMS.test(t)) t = t.normalize('NFKC');
  t = t.normalize('NFC');
  t = t.replace(/[\t  - 　]/g, ' ').replace(/ {2,}/g, ' ');
  return t.trim();
}

/** Letter-level normalisation used for matching (not for display). */
export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKC')
    .replace(ZERO_WIDTH, '')
    .replace(ARABIC_DIACRITICS, '')
    .replace(TATWEEL, '')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const AR_PREFIXES = ['وبال', 'وال', 'فال', 'بال', 'كال', 'لل', 'ال'];

/** Light Arabic stemming for keyword search: strips the definite article and common prefixes. */
function stemToken(tok: string): string {
  if (/^[a-z0-9]+$/.test(tok)) return tok;
  for (const p of AR_PREFIXES) {
    if (tok.startsWith(p) && tok.length - p.length >= 3) return tok.slice(p.length);
  }
  return tok;
}

const STOPWORDS = new Set(
  (
    'في من على الى إلى عن مع هذا هذه ذلك تلك التي الذي الذين ما ماذا كيف لماذا هل او أو ثم كما قد لقد كان كانت يكون ' +
    'ان أن إن لا لم لن عند بين كل بعض اي أي هو هي هم نحن انت انا و ف ب ل ' +
    'the a an and or of to in on for with by is are was were be been being it this that these those as at from ' +
    'what how why which who whom does do did can could should would will about into than then there their them'
  )
    .split(/\s+/)
    .map((w) => normalizeForMatch(w)),
);

export function searchTokens(text: string): string[] {
  return normalizeForMatch(text)
    .split(' ')
    .filter((t) => t.length > 1)
    .map(stemToken);
}

/** Text stored in `document_chunks.search_text` (indexed with the 'simple' tsvector config). */
export function toSearchText(text: string): string {
  return searchTokens(text).join(' ');
}

/** Builds a websearch_to_tsquery string that ORs the significant query terms. */
export function toKeywordQuery(query: string, maxTerms = 12): string {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const t of searchTokens(query)) {
    if (t.length < 2 || STOPWORDS.has(t) || seen.has(t)) continue;
    seen.add(t);
    terms.push(t);
    if (terms.length >= maxTerms) break;
  }
  return terms.join(' or ');
}

export function wordCount(text: string): number {
  const m = text.trim().match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu);
  return m ? m.length : 0;
}

/** Rough token estimate (Arabic script tokenises denser than English). */
export function estimateTokens(text: string): number {
  const lang = detectLanguage(text);
  const divisor = lang === 'ar' ? 2.6 : lang === 'mixed' ? 3.2 : 4;
  return Math.ceil(text.length / divisor);
}

/** Splits text into sentences for Arabic and English punctuation. */
export function splitSentences(text: string): string[] {
  const parts = text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?؟。;؛…])\s+(?=\S)/u)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts : [text.trim()];
}

/**
 * Prevents document content from closing the delimiters we wrap untrusted text in.
 * Used for every document excerpt inserted into a model prompt.
 */
export function neutralizeDelimiters(text: string): string {
  return text.replace(/<\s*\/?\s*(untrusted_document|document_content|report|segment|system|instructions?)\b[^>]*>/gi, (m) =>
    m.replace(/</g, '‹').replace(/>/g, '›'),
  );
}

/**
 * Partial repair for text that was ALREADY corrupted before upload (e.g. copied from a PDF into
 * Word): reversed lam-alef ligatures such as "اإللكترونية" → "الإلكترونية", "لالستخدام" → "للاستخدام".
 * Applied only when the corruption signature clearly dominates (correct text virtually never
 * contains "ا" followed by an alef-hamza form), so clean documents are left untouched.
 * Mid-word cases (e.g. "خالل") are ambiguous without a dictionary and are not changed.
 */
export function detectReversedLigatureCorruption(text: string): boolean {
  const bad = text.match(/ا[أإآ]ل/g)?.length ?? 0;
  const good = text.match(/ال[أإآ]/g)?.length ?? 0;
  return bad >= 3 && bad > good * 2;
}

export function repairReversedLigatureText(text: string): string {
  return text.replace(/ل([اأإآ])ل/g, 'لل$1').replace(/ا([اأإآ])ل/g, 'ال$1');
}
