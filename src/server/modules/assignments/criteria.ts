import { z } from 'zod';
import type { SegmentRow } from '../../retrieval/search.js';
import { segmentLocation } from '../../retrieval/search.js';
import { aiStructured, textMessage, type AIContext } from '../../ai/service.js';
import { buildSystemPrompt, untrusted } from '../../ai/persona.js';
import { quoteMatchScore } from '../assessment/evidence.js';

export interface ExtractedCriterion {
  code: string;
  band: 'pass' | 'merit' | 'distinction';
  learningAim: string | null;
  description: string;
  sourceSegmentSeq: number;
  sourceLocation: string;
  method: 'table_parse' | 'ai_verified';
}

/**
 * BTEC criterion references look like "12/A.P1", "7/BC.D2", "8/A.M1" or, without the unit, "A.P1".
 * The band comes from the letter (P/M/D); the learning aim(s) from the letters before the dot.
 */
const CODE = /(?:^|[\s|(])((?:\d{1,3}\s*\/\s*)?([A-Z]{1,3})\s*\.\s*([PMD])\s*(\d{1,2}))(?=$|[\s|):،,])/;

export function parseCriterionCode(raw: string): { code: string; aim: string; band: ExtractedCriterion['band']; num: number } | null {
  const m = CODE.exec(` ${raw.trim()}`);
  if (!m) return null;
  const code = m[1]!.replace(/\s+/g, '');
  const band = m[3] === 'P' ? 'pass' : m[3] === 'M' ? 'merit' : 'distinction';
  return { code, aim: m[2]!, band, num: Number(m[4]) };
}

const bandOrder = { pass: 0, merit: 1, distinction: 2 } as const;

export function sortCriteria<T extends { code: string; band: ExtractedCriterion['band'] }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const pa = parseCriterionCode(a.code);
    const pb = parseCriterionCode(b.code);
    const aim = (pa?.aim ?? '').localeCompare(pb?.aim ?? '');
    if (bandOrder[a.band] !== bandOrder[b.band]) return bandOrder[a.band] - bandOrder[b.band];
    if (aim) return aim;
    return (pa?.num ?? 0) - (pb?.num ?? 0);
  });
}

const EXACT_CODE = /^\s*((?:\d{1,3}\s*\/\s*)?[A-Z]{1,3}\s*\.\s*[PMD]\s*\d{1,2})\s*[:.\-–]?\s*$/;
const LEADING_CODE = /^\s*((?:\d{1,3}\s*\/\s*)?[A-Z]{1,3}\s*\.\s*[PMD]\s*\d{1,2})\s*[:\-–]?\s+(\S[\s\S]{14,})$/;

function isExactCode(text: string) {
  return EXACT_CODE.test(text);
}

/**
 * Deterministic extraction. Accepted layouts:
 *  A) table row "12/A.P1 | description"
 *  C) paragraph "A.P1 description"
 *  B) alternating paragraphs "A.P1" / "description" (tables flattened by the editor)
 * Lists of codes such as "A.P1, A.M1, A.D1" are references, not definitions, and are ignored.
 */
export function extractCriteriaFromSegments(segments: SegmentRow[]): ExtractedCriterion[] {
  const found = new Map<string, ExtractedCriterion>();
  const add = (raw: string, description: string, seg: SegmentRow) => {
    const parsed = parseCriterionCode(raw);
    const desc = description.replace(/\s*\/\s*$/, '').trim();
    if (!parsed || found.has(parsed.code) || desc.length < 12 || desc.length > 1200) return;
    if (parseCriterionCode(desc.slice(0, 30))) return; // description must not itself start with a code
    found.set(parsed.code, {
      code: parsed.code, band: parsed.band, learningAim: parsed.aim, description: desc,
      sourceSegmentSeq: seg.seq, sourceLocation: segmentLocation(seg), method: 'table_parse',
    });
  };

  // Pass 1: explicit single-segment definitions (A and C).
  for (const s of segments) {
    if (s.kind === 'image' || s.kind === 'heading') continue;
    const cells = s.text.split('|').map((c) => c.trim()).filter(Boolean);
    if (cells.length >= 2 && isExactCode(cells[0]!)) {
      add(cells[0]!, cells.slice(1).join(' '), s);
      continue;
    }
    const lead = LEADING_CODE.exec(s.text);
    if (lead && !s.text.includes('|')) add(lead[1]!, lead[2]!, s);
  }

  // Pass 2: alternating code / description paragraphs (B).
  for (let i = 0; i < segments.length - 1; i++) {
    const s = segments[i]!;
    if (s.kind === 'image' || !isExactCode(s.text)) continue;
    const alternates = (segments[i + 2] && isExactCode(segments[i + 2]!.text)) || (segments[i - 2] && isExactCode(segments[i - 2]!.text));
    const next = segments[i + 1]!;
    if (!alternates || next.kind === 'image' || next.kind === 'heading' || isExactCode(next.text)) continue;
    add(s.text, next.text, next);
  }
  return sortCriteria([...found.values()]);
}

const AiCriteria = z.object({
  criteria: z.array(
    z.object({
      code: z.string().describe('Criterion reference exactly as written, e.g. 12/A.P1'),
      description: z.string().describe('The criterion wording copied EXACTLY from the brief'),
      segment: z.number().int().describe('Number of the segment [S#] where the wording appears'),
    }),
  ),
});

/**
 * Fallback when no criteria table was parsed: the model copies criteria from the brief, and each
 * one is kept only if its wording is found in the cited (or another) segment of the brief.
 */
export async function extractCriteriaWithAI(ctx: AIContext, segments: SegmentRow[]): Promise<ExtractedCriterion[]> {
  const transcript = segments.filter((s) => s.kind !== 'image').map((s) => `[S${s.seq}] ${s.text}`).join('\n');
  const system = buildSystemPrompt({
    mode: 'academic',
    language: 'auto',
    task: `Extract the assessment criteria listed in a BTEC assignment brief. Copy each criterion's reference code and
wording EXACTLY as written (do not translate, paraphrase or invent). Only include criteria explicitly present in the brief.
If none are present return an empty list.`,
  });
  const { data } = await aiStructured(ctx, {
    system,
    messages: [textMessage(untrusted('assignment_brief', transcript))],
    schema: AiCriteria,
    temperature: 0,
    tier: 'light',
    maxOutputTokens: 4000,
  });
  const bySeq = new Map(segments.map((s) => [s.seq, s]));
  const out: ExtractedCriterion[] = [];
  for (const c of data.criteria) {
    const parsed = parseCriterionCode(c.code);
    if (!parsed) continue;
    let seg = bySeq.get(c.segment);
    if (!seg || quoteMatchScore(c.description, seg.text) < 0.85) {
      seg = segments.find((s) => s.kind !== 'image' && quoteMatchScore(c.description, s.text) >= 0.85);
    }
    if (!seg) continue; // wording not found in the brief → not accepted
    if (out.some((o) => o.code === parsed.code)) continue;
    out.push({
      code: parsed.code, band: parsed.band, learningAim: parsed.aim, description: c.description.trim(),
      sourceSegmentSeq: seg.seq, sourceLocation: segmentLocation(seg), method: 'ai_verified',
    });
  }
  return sortCriteria(out);
}
