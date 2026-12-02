import { z, type ZodType } from 'zod';
import type { JobContext } from '../../jobs.js';
import { AppError, fromDbError } from '../../http/errors.js';
import { aiStructured, textMessage } from '../../ai/service.js';
import { buildSystemPrompt, untrusted, type LanguagePref } from '../../ai/persona.js';
import { passagesForPrompt, searchKnowledge } from '../../retrieval/search.js';
import { resolveLanguage, validateRefs } from './analysis.js';

export const MATERIAL_KINDS = [
  'lesson_plan', 'explanation', 'practical_examples', 'mind_map', 'classroom_activity',
  'discussion_questions', 'quiz', 'revision', 'presentation_outline', 'criterion_guidance',
] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];

const SourcesUsed = z.array(z.object({ ref: z.string(), how: z.string() })).describe('Knowledge-base refs actually used (K1…); empty if none');
const Leaf = z.object({ label: z.string() });

const SCHEMAS: Record<MaterialKind, ZodType> = {
  lesson_plan: z.object({
    title: z.string(), duration_minutes: z.number().int(), objectives: z.array(z.string()), criteria_covered: z.array(z.string()),
    prior_knowledge: z.array(z.string()), resources: z.array(z.string()),
    stages: z.array(z.object({ name: z.string(), minutes: z.number().int(), teacher_activity: z.string(), student_activity: z.string(), check_for_understanding: z.string() })),
    differentiation: z.object({ support: z.array(z.string()), stretch: z.array(z.string()) }),
    assessment_for_learning: z.array(z.string()), homework: z.string(), sources_used: SourcesUsed,
  }),
  explanation: z.object({
    title: z.string(), audience_note: z.string(),
    sections: z.array(z.object({ heading: z.string(), body: z.string() })),
    key_terms: z.array(z.object({ term: z.string(), definition: z.string() })),
    examples: z.array(z.string()), sources_used: SourcesUsed,
  }),
  practical_examples: z.object({
    title: z.string(),
    examples: z.array(z.object({ title: z.string(), context: z.string(), description: z.string(), link_to_criteria: z.string() })),
    sources_used: SourcesUsed,
  }),
  mind_map: z.object({
    title: z.string(), central: z.string(),
    branches: z.array(z.object({ label: z.string(), children: z.array(z.object({ label: z.string(), children: z.array(Leaf) })) })),
    sources_used: SourcesUsed,
  }),
  classroom_activity: z.object({
    title: z.string(), activity_type: z.string(), duration_minutes: z.number().int(), objectives: z.array(z.string()),
    grouping: z.string(), materials: z.array(z.string()), steps: z.array(z.string()), success_criteria: z.array(z.string()),
    differentiation: z.string(), criteria_covered: z.array(z.string()), sources_used: SourcesUsed,
  }),
  discussion_questions: z.object({
    title: z.string(),
    questions: z.array(z.object({ question: z.string(), purpose: z.string(), expected_points: z.array(z.string()) })),
    sources_used: SourcesUsed,
  }),
  quiz: z.object({
    title: z.string(),
    questions: z.array(z.object({
      type: z.enum(['mcq', 'true_false', 'short_answer']), question: z.string(), options: z.array(z.string()),
      answer: z.string(), explanation: z.string(), criterion: z.string(),
    })),
    sources_used: SourcesUsed,
  }),
  revision: z.object({
    title: z.string(), summary_points: z.array(z.string()),
    key_terms: z.array(z.object({ term: z.string(), definition: z.string() })),
    checklist: z.array(z.string()), practice_questions: z.array(z.string()), sources_used: SourcesUsed,
  }),
  presentation_outline: z.object({
    title: z.string(),
    slides: z.array(z.object({ title: z.string(), bullets: z.array(z.string()), speaker_notes: z.string(), visual_suggestion: z.string() })),
    sources_used: SourcesUsed,
  }),
  criterion_guidance: z.object({
    title: z.string(), criterion: z.string(), meaning: z.string(),
    what_good_evidence_looks_like: z.array(z.string()), band_comparison: z.string(), teaching_steps: z.array(z.string()),
    common_mistakes: z.array(z.string()), feedback_phrases: z.array(z.string()), sources_used: SourcesUsed,
  }),
};

const KIND_BRIEFS: Record<MaterialKind, string> = {
  lesson_plan: 'a complete, timed lesson plan (typically 45–90 minutes) with stages, checks for understanding and differentiation',
  explanation: 'a clear teaching explanation of the key concepts, structured in sections, suitable for the teacher to deliver',
  practical_examples: '4–6 realistic practical examples (local/regional businesses where natural) that illustrate the concepts',
  mind_map: 'a mind map: one central idea, 4–7 branches, each with sub-ideas (max three levels)',
  classroom_activity: 'an active-learning classroom activity with clear steps, grouping and success criteria',
  discussion_questions: '8–12 discussion questions that build towards the higher-band criteria, with expected points',
  quiz: 'a 10-question quiz mixing multiple choice, true/false and short answer, each with answer and explanation',
  revision: 'revision material: summary points, key terms, a self-check checklist and practice questions',
  presentation_outline: 'a presentation outline of 8–14 slides with bullets, speaker notes and visual suggestions',
  criterion_guidance: 'criterion-specific teaching guidance: meaning, good evidence, band comparison, teaching steps, mistakes, feedback phrases',
};

export async function runMaterialGeneration(
  ctx: JobContext,
  opts: { assignmentId: string; kind: MaterialKind; criterionId: string | null; instructions: string | null; language: LanguagePref },
) {
  const db = ctx.db;
  const { data: a, error } = await db
    .from('assignments')
    .select('id, title, unit_id, analysis, scenario, status')
    .eq('id', opts.assignmentId)
    .single();
  if (error || !a) throw fromDbError(error, 'load assignment');
  const { data: criteria } = await db.from('assessment_criteria').select('id, code, band, description, explanation, verification').eq('assignment_id', a.id);
  const focus = opts.criterionId ? criteria?.find((c) => c.id === opts.criterionId) : null;
  if (opts.criterionId && !focus) throw new AppError(404, 'not_found', 'The selected criterion was not found.');
  if (opts.kind === 'criterion_guidance' && !focus) throw new AppError(400, 'criterion_required', 'Choose a criterion for criterion guidance.');

  await ctx.progress('retrieving_knowledge', 15);
  const query = focus ? `${focus.code} ${focus.description}` : `${a.title} ${a.scenario ?? ''}`.slice(0, 1500);
  const { passages, mode } = await searchKnowledge(db, ctx.userId, query, { knowledgeOnly: true, unitId: a.unit_id, limit: 8 });

  const analysis = a.analysis as { language?: string; scenario_overview?: string; tasks?: unknown; main_purpose?: string } | null;
  const language = resolveLanguage(opts.language, `${a.title} ${analysis?.scenario_overview ?? ''}`);
  const criteriaBlock = (criteria ?? []).map((c) => `- ${c.code} (${c.band}): ${c.description}`).join('\n') || '(no criteria recorded)';
  const system = buildSystemPrompt({
    mode: 'creative',
    language,
    task: `Create ${KIND_BRIEFS[opts.kind]} for a BTEC IT teacher.
- Stay aligned with the assignment's criteria and approved sources; never introduce requirements the criteria do not contain.
- Do NOT write model answers that students could submit for the assessed tasks; teach the underlying knowledge and skills.
- Cite knowledge-base passages only by their exact refs (K1…) in sources_used. Do not invent sources or page numbers.
- Write in ${language === 'ar' ? 'Modern Standard Arabic (keep key English IT terms in parentheses where useful)' : 'English'}.`,
  });
  const prompt = [
    `Assignment: ${a.title}`,
    analysis?.main_purpose ? `Purpose: ${analysis.main_purpose}` : '',
    analysis?.scenario_overview ? `Scenario overview: ${analysis.scenario_overview}` : '',
    `Criteria:\n${criteriaBlock}`,
    focus ? `\nFOCUS CRITERION: ${focus.code} — ${focus.description}\nExplanation on record: ${JSON.stringify(focus.explanation ?? {})}` : '',
    opts.instructions ? `\nTeacher's instructions:\n${untrusted('teacher_instructions', opts.instructions)}` : '',
    `\nKnowledge-base passages (retrieval mode: ${mode}):\n${passagesForPrompt(passages)}`,
  ].filter(Boolean).join('\n');

  await ctx.progress('generating', 35);
  const schema = SCHEMAS[opts.kind];
  const { data, result } = await aiStructured(
    { db, userId: ctx.userId, feature: `material_${opts.kind}` },
    { system, messages: [textMessage(prompt)], schema, temperature: 0.6, maxOutputTokens: 16000 },
  );
  const { value, used } = validateRefs(data as Record<string, unknown>, passages);
  ctx.assertSessionValid();
  await ctx.progress('saving', 90);
  const title = String((value as { title?: string }).title ?? opts.kind).slice(0, 300);
  const { data: row, error: insErr } = await db
    .from('teaching_materials')
    .insert({
      owner_id: ctx.userId,
      assignment_id: a.id,
      criterion_id: focus?.id ?? null,
      kind: opts.kind,
      title,
      language,
      content: value,
      sources: used,
      model: result.model,
    })
    .select('id')
    .single();
  if (insErr || !row) throw fromDbError(insErr, 'save material');
  return { materialId: row.id, sources: used.length };
}
