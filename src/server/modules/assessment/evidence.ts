import { normalizeForMatch } from '../../documents/text.js';
import type { SegmentRow } from '../../retrieval/search.js';

/**
 * Evidence verification. The model proposes quotes with a segment number; the server checks the
 * quote actually exists in the stored report text. Locations always come from the database,
 * never from the model. Unmatched quotes are kept but flagged unverified.
 */

const VERIFY_THRESHOLD = 0.85;

function tokens(s: string): string[] {
  return normalizeForMatch(s).split(' ').filter(Boolean);
}

/** Longest common subsequence length over token arrays (quote is short, so this is cheap). */
function lcs(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, cur[j - 1]!);
    }
    prev = cur;
  }
  return prev[b.length]!;
}

/** Score in [0,1]: how much of the quote is present (in order) in the segment text. */
export function quoteMatchScore(quote: string, segmentText: string): number {
  const parts = quote.split(/\s*(?:\.\.\.|…)\s*/).map((p) => p.trim()).filter((p) => p.length > 0);
  if (!parts.length) return 0;
  const segNorm = normalizeForMatch(segmentText);
  const segTokens = segNorm.split(' ').filter(Boolean);
  let matched = 0;
  let total = 0;
  for (const part of parts) {
    const pNorm = normalizeForMatch(part);
    const pTokens = pNorm.split(' ').filter(Boolean);
    total += pTokens.length;
    if (!pTokens.length) continue;
    if (segNorm.includes(pNorm)) {
      matched += pTokens.length;
      continue;
    }
    // Compare against a window around the best anchor to keep LCS local.
    matched += pTokens.length > 400 ? 0 : lcs(pTokens, segTokens.length > 4000 ? segTokens.slice(0, 4000) : segTokens);
  }
  return total ? matched / total : 0;
}

export interface ProposedEvidence {
  segment: number;
  quote: string;
  stance: 'supports' | 'partially_supports' | 'contradicts';
  explanation: string;
}

export interface VerifiedEvidence extends ProposedEvidence {
  segmentId: number | null;
  verified: boolean;
  score: number;
  relocated: boolean;
  page: number | null;
  pageEnd: number | null;
  paraIndex: number | null;
  paraInPage: number | null;
}

export function verifyEvidence(items: ProposedEvidence[], segments: SegmentRow[]): VerifiedEvidence[] {
  const bySeq = new Map(segments.map((s) => [s.seq, s]));
  const out: VerifiedEvidence[] = [];
  const seen = new Set<string>();
  for (const ev of items) {
    const quote = ev.quote.trim();
    if (!quote) continue;
    let seg = bySeq.get(ev.segment);
    let score = seg ? quoteMatchScore(quote, seg.text) : 0;
    let relocated = false;
    if (score < VERIFY_THRESHOLD) {
      // The quote may exist under a different segment number: search the whole report.
      let best: { s: SegmentRow; score: number } | null = null;
      const qTokens = new Set(tokens(quote));
      for (const s of segments) {
        if (s.kind === 'image') continue;
        const sTokens = tokens(s.text);
        let overlap = 0;
        for (const t of sTokens) if (qTokens.has(t)) overlap++;
        if (overlap < Math.min(3, qTokens.size)) continue;
        const sc = quoteMatchScore(quote, s.text);
        if (!best || sc > best.score) best = { s, score: sc };
      }
      if (best && best.score >= VERIFY_THRESHOLD) {
        relocated = best.s.seq !== ev.segment;
        seg = best.s;
        score = best.score;
      }
    }
    const verified = score >= VERIFY_THRESHOLD && !!seg;
    const key = `${seg?.seq ?? ev.segment}|${normalizeForMatch(quote).slice(0, 120)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...ev,
      quote: quote.slice(0, 3900),
      segment: seg?.seq ?? ev.segment,
      segmentId: verified && seg ? seg.id : null,
      verified,
      score: Math.round(score * 1000) / 1000,
      relocated,
      page: verified && seg ? seg.page_number : null,
      pageEnd: verified && seg ? seg.page_end : null,
      paraIndex: verified && seg ? seg.para_index : null,
      paraInPage: verified && seg ? seg.para_in_page : null,
    });
  }
  return out;
}

/**
 * Enforces evidence-first conclusions: an "achieved" verdict without at least one verified
 * supporting quote cannot stand and is downgraded to "needs_review".
 */
export function enforceEvidenceRule(
  status: 'achieved' | 'not_achieved' | 'needs_review',
  evidence: VerifiedEvidence[],
): { status: 'achieved' | 'not_achieved' | 'needs_review'; downgraded: boolean } {
  if (status !== 'achieved') return { status, downgraded: false };
  const ok = evidence.some((e) => e.verified && e.stance !== 'contradicts');
  return ok ? { status, downgraded: false } : { status: 'needs_review', downgraded: true };
}
