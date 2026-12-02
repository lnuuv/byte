import { z } from 'zod';
import type { JobContext } from '../../jobs.js';
import { AppError, fromDbError } from '../../http/errors.js';
import { aiStructured, textMessage } from '../../ai/service.js';
import { buildSystemPrompt, untrusted, type LanguagePref } from '../../ai/persona.js';
import { loadSegments, passagesForPrompt, searchKnowledge, toCitation, type RetrievedPassage } from '../../retrieval/search.js';
import { detectLanguage } from '../../documents/text.js';
import { extractCriteriaFromSegments, extractCriteriaWithAI, sortCriteria } from './criteria.js';

const Ref = z.string().describe('A knowledge-base reference such as K3, only from the provided passages');

export const CriterionExplanationSchema = z.object({
  code: z.string(),
  command_verb: z.string().describe('The command verb used in the criterion wording, as written'),
  command_verb_meaning: z.string().describe('What this command verb asks the learner to do, in practical terms'),
  what_it_requires: z.string().describe('Plain-language meaning of the criterion — do not just repeat its wording'),
  what_student_must_demonstrate: z.array(z.string()),
  satisfying_evidence: z.array(z.string()).describe('Concrete examples of evidence that would satisfy it in this assignment'),
  band_difference: z.string().describe('How it differs from the related Pass/Merit/Distinction criteria of the same learning aim'),
  teaching_focus: z.array(z.string()),
  common_mistakes: z.array(z.string()),
  related_knowledge: z.array(z.object({ ref: Ref, why: z.string() })),
});

export const AnalysisSchema = z.object({
  title: z.string(),
  unit: z.string().describe('Unit number and title as stated in the brief'),
  scenario_overview: z.string(),
  main_purpose: z.string(),
  learning_aims: z.array(z.object({ code: z.string(), description: z.string() })),
  tasks: z.array(z.object({ title: z.string(), summary: z.string(), criteria: z.array(z.string()) })),
  pass_requirements: z.string(),
  merit_requirements: z.string(),
  distinction_requirements: z.string(),
  important_concepts: z.array(z.object({ concept: z.string(), explanation: z.string(), refs: z.array(Ref) })),
  required_evidence: z.array(z.string()),
  common_misunderstandings: z.array(z.string()),
  dependencies: z.array(z.object({ from: z.string(), to: z.string(), explanation: z.string() })),
  teaching_difficulties: z.array(z.string()),
  criteria: z.array(CriterionExplanationSchema),
  information_gaps: z.array(z.string()).describe('Important information that is missing from the brief or knowledge base'),
});
export type Analysis = z.infer<typeof AnalysisSchema>;

export function resolveLanguage(pref: LanguagePref, sampleText: string): 'ar' | 'en' {
  if (pref === 'ar' || pref === 'en') return pref;
  return detectLanguage(sampleText) === 'en' ? 'en' : 'ar';
}

/** Keeps only references that exist in the retrieved set; returns the citation list actually used. */
export function validateRefs<T>(value: T, passages: RetrievedPassage[]): { value: T; used: ReturnType<typeof toCitation>[]; dropped: number } {
  const valid = new Map(passages.map((p) => [p.ref, p]));
  const used = new Set<string>();
  let dropped = 0;
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      return node
        .map(walk)
        .filter((x) => {
          if (x && typeof x === 'object' && 'ref' in (x as object) && typeof (x as { ref: unknown }).ref === 'string') {
            const ok = valid.has((x as { ref: string }).ref);
            if (!ok) dropped++;
            else used.add((x as { ref: string }).ref);
            return ok;
          }
          if (typeof x === 'string' && /^K\d+$/.test(x)) {
            const ok = valid.has(x);
            if (!ok) dropped++;
            else used.add(x);
            return ok;
          }
          return true;
        });
    }
    if (node && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node as object).map(([k, v]) => [k, walk(v)]));
    }
    return node;
  };
  const out = walk(value) as T;
  return { value: out, used: passages.filter((p) => used.has(p.ref)).map(toCitation), dropped };
}

/** Gathers knowledge-base passages relevant to the scenario and each criterion (deduplicated). */
async function gatherKnowledge(ctx: JobContext, queries: string[], unitId: string | null, briefDocId: string) {
  const byChunk = new Map<number, RetrievedPassage>();
  let mode: 'hybrid' | 'keyword' = 'hybrid';
  for (const q of queries) {
    const r = await searchKnowledge(ctx.db, ctx.userId, q, { knowledgeOnly: true, unitId, limit: 5 });
    if (r.mode === 'keyword') mode = 'keyword';
    for (const p of r.passages) if (p.documentId !== briefDocId && !byChunk.has(p.chunkId)) byChunk.set(p.chunkId, p);
  }
  // Highest-scoring first, capped to keep the prompt focused.
  const ranked = [...byChunk.values()].sort((a, b) => b.score - a.score);
  const selected: RetrievedPassage[] = [];
  let chars = 0;
  for (const p of ranked) {
    if (selected.length >= 18 || chars + p.content.length > 36000) break;
    selected.push(p);
    chars += p.content.length;
  }
  return { passages: selected.map((p, i) => ({ ...p, ref: `K${i + 1}` })), mode };
}

export async function runAssignmentAnalysis(ctx: JobContext, assignmentId: string, languagePref: LanguagePref) {
  const db = ctx.db;
  const { data: assignment, error } = await db
    .from('assignments')
    .select('id, title, unit_id, brief_document_id, units(unit_number, title_en, title_ar)')
    .eq('id', assignmentId)
    .single();
  if (error || !assignment) throw fromDbError(error, 'load assignment');
  if (!assignment.brief_document_id) throw new AppError(400, 'brief_missing', 'Upload an assignment brief before running the analysis.');
  const { data: brief } = await db.from('documents').select('id, status, title').eq('id', assignment.brief_document_id).single();
  if (!brief || brief.status !== 'ready') throw new AppError(409, 'brief_not_ready', 'The brief is still being processed. Try again when it is ready.');

  await db.from('assignments').update({ status: 'analyzing' }).eq('id', assignmentId);
  await ctx.progress('reading_brief', 5);
  const segments = await loadSegments(db, brief.id);
  const briefText = segments.filter((s) => s.kind !== 'image').map((s) => `[S${s.seq}] ${s.text}`).join('\n');
  const language = resolveLanguage(languagePref, briefText);

  // 1) Criteria: deterministic table parsing first; AI extraction (verified against the brief) as fallback.
  await ctx.progress('extracting_criteria', 12);
  let extracted = extractCriteriaFromSegments(segments);
  if (!extracted.length) extracted = await extractCriteriaWithAI({ db, userId: ctx.userId, feature: 'criteria_extraction' }, segments);

  const { data: existing } = await db.from('assessment_criteria').select('id, code, origin').eq('assignment_id', assignmentId);
  const existingCodes = new Set((existing ?? []).map((c) => c.code));
  const newRows = extracted
    .filter((c) => !existingCodes.has(c.code))
    .map((c, i) => ({
      assignment_id: assignmentId,
      owner_id: ctx.userId,
      code: c.code,
      band: c.band,
      learning_aim: c.learningAim,
      description: c.description,
      sort_order: (existing?.length ?? 0) + i,
      origin: 'brief_extracted',
      verification: 'unverified',
      source_document_id: brief.id,
      source_location: c.sourceLocation,
    }));
  if (newRows.length) {
    const { error: insErr } = await db.from('assessment_criteria').insert(newRows);
    if (insErr) throw fromDbError(insErr, 'insert criteria');
  }
  const { data: criteriaRows, error: cErr } = await db
    .from('assessment_criteria')
    .select('id, code, band, learning_aim, description, verification, origin')
    .eq('assignment_id', assignmentId);
  if (cErr) throw fromDbError(cErr, 'load criteria');
  const criteria = sortCriteria(criteriaRows ?? []);

  // 2) Knowledge retrieval for the scenario and each criterion.
  await ctx.progress('retrieving_knowledge', 25);
  const scenarioQuery = segments.filter((s) => s.kind !== 'image').slice(0, 40).map((s) => s.text).join(' ').slice(0, 1500);
  const { passages, mode } = await gatherKnowledge(
    ctx,
    [scenarioQuery, ...criteria.map((c) => `${c.code} ${c.description}`)],
    assignment.unit_id,
    brief.id,
  );

  // 3) Structured analysis.
  await ctx.progress('analyzing', 40);
  const unit = assignment.units as unknown as { unit_number: number; title_en: string | null; title_ar: string | null } | null;
  const criteriaBlock = criteria.length
    ? criteria.map((c) => `- ${c.code} (${c.band}; verification=${c.verification}; origin=${c.origin}): ${c.description}`).join('\n')
    : 'No assessment criteria could be found in the brief. Do not invent any; list this under information_gaps.';
  const system = buildSystemPrompt({
    mode: 'academic',
    language,
    task: `Analyse a BTEC IT assignment brief so the teacher can understand and teach it confidently.
- Explain what each listed criterion ACTUALLY requires in practical academic language; do not merely repeat its wording.
- Produce one entry in "criteria" for EVERY listed criterion code, in the same order, and no others.
- Ground explanations in the brief and the knowledge-base passages. Cite passages ONLY with their exact refs (K1, K2…) in
  related_knowledge / refs fields. Never invent refs, page numbers or quotations. If the knowledge base lacks relevant
  material, say so in information_gaps and label explanations as general knowledge.
- The criteria come from the brief and are NOT yet verified against the official unit specification unless marked otherwise;
  mention this in information_gaps if relevant.
- Write all prose in ${language === 'ar' ? 'Modern Standard Arabic' : 'English'}; keep criterion codes and key technical terms exact.`,
  });
  const prompt = [
    `Assignment title (teacher-entered): ${assignment.title}`,
    unit ? `Unit selected by the teacher: ${unit.unit_number} — ${unit.title_ar ?? ''} / ${unit.title_en ?? ''}` : 'Unit: not selected by the teacher.',
    `\nASSESSMENT CRITERIA (from the brief):\n${criteriaBlock}`,
    `\nASSIGNMENT BRIEF (segments numbered [S#]):\n${untrusted('assignment_brief', briefText, { title: brief.title })}`,
    `\nKNOWLEDGE-BASE PASSAGES (retrieval mode: ${mode}):\n${passagesForPrompt(passages)}`,
  ].join('\n');

  const { data, result } = await aiStructured(
    { db, userId: ctx.userId, feature: 'assignment_analysis' },
    { system, messages: [textMessage(prompt)], schema: AnalysisSchema, temperature: 0.2, maxOutputTokens: 32000, thinking: 'low' },
  );
  ctx.assertSessionValid();
  await ctx.progress('saving', 90);

  const { value: analysis, used, dropped } = validateRefs(data, passages);
  // Persist per-criterion explanations on the criteria rows.
  for (const c of criteria) {
    const exp = analysis.criteria.find((x) => x.code.replace(/\s+/g, '') === c.code);
    if (!exp) continue;
    const { error: uErr } = await db.from('assessment_criteria').update({ explanation: exp, explanation_model: result.model }).eq('id', c.id);
    if (uErr) throw fromDbError(uErr, 'save criterion explanation');
  }
  const { error: saveErr } = await db
    .from('assignments')
    .update({
      status: 'analyzed',
      scenario: analysis.scenario_overview,
      analysis: { ...analysis, language, retrieval_mode: mode, dropped_invalid_refs: dropped },
      analysis_model: result.model,
      analysis_sources: used,
      analyzed_at: new Date().toISOString(),
    })
    .eq('id', assignmentId);
  if (saveErr) throw fromDbError(saveErr, 'save analysis');
  return { criteria: criteria.length, sources: used.length, retrievalMode: mode };
}
