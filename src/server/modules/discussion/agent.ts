import type { Db } from '../../db.js';
import type { AgentTool } from '../../ai/agent.js';
import { buildSystemPrompt, type LanguagePref } from '../../ai/persona.js';
import { AppError } from '../../http/errors.js';
import {
  passagesForPrompt, searchKnowledge, searchSegments, segmentLocation, toCitation, type RetrievedPassage, type SegmentRow,
} from '../../retrieval/search.js';
import { loadAssessmentInputs, saveCriterionOutcome, ASSESSMENT_RULES, type CriterionAssessment } from '../assessment/engine.js';
import { enforceEvidenceRule, verifyEvidence } from '../assessment/evidence.js';
import { getDetectionProvider, runDetectionForAgent, submissionText, summarizeForAgent } from '../detection/service.js';
import type { NormalizedDetection } from '../detection/types.js';

type Inputs = Awaited<ReturnType<typeof loadAssessmentInputs>>;

export interface DiscussionSession {
  system: string;
  tools: AgentTool[];
  citations: () => ReturnType<typeof toCitation>[];
  revisions: () => Array<{ code: string; from: string | null; to: string }>;
  setMessageId: (id: string) => void;
}

function fmtSegments(segs: SegmentRow[]) {
  return segs.map((s) => ({ segment: s.seq, location: segmentLocation(s), kind: s.kind, heading: s.heading, text: s.text }));
}

async function criterionState(db: Db, assessmentId: string) {
  const { data, error } = await db
    .from('criterion_results')
    .select('id, criterion_id, ai_status, ai_confidence, teacher_status, final_status, requirement, reasoning, requirement_breakdown, missing_elements, suggested_action, teacher_note, revision, last_changed_by, assessment_criteria(code, band, description, verification), evidence_items(quote, stance, explanation, verified, page_number, para_in_page, para_index, active)')
    .eq('assessment_id', assessmentId);
  if (error) throw new AppError(500, 'db_error', 'Could not load assessment results.');
  return (data ?? []).map((r) => {
    const c = r.assessment_criteria as unknown as { code: string; band: string; description: string; verification: string };
    const ev = ((r.evidence_items as unknown as Array<Record<string, unknown>>) ?? []).filter((e) => e.active);
    return { ...r, code: c.code, band: c.band, description: c.description, verification: c.verification, evidence: ev };
  });
}

export async function createDiscussionSession(db: Db, userId: string, assessmentId: string, language: LanguagePref): Promise<DiscussionSession> {
  const inputs: Inputs = await loadAssessmentInputs(db, assessmentId);
  const { data: assessmentRow } = await db.from('assessments').select('status, summary, limitations, submission_id').eq('id', assessmentId).single();
  const kbPassages: RetrievedPassage[] = [];
  const revisions: Array<{ code: string; from: string | null; to: string }> = [];
  let messageId: string | null = null;
  const hasPages = inputs.document.page_source !== 'none';

  const findCriterion = (code: unknown) => {
    const want = String(code ?? '').replace(/\s+/g, '').toUpperCase();
    const c = inputs.criteria.find((x) => x.code.toUpperCase() === want) ?? inputs.criteria.find((x) => x.code.toUpperCase().endsWith(want));
    if (!c) throw new AppError(404, 'criterion_not_found', `No criterion "${String(code)}" in this assignment. Available: ${inputs.criteria.map((x) => x.code).join(', ')}`);
    return c;
  };

  const tools: AgentTool[] = [
    {
      definition: {
        name: 'get_assessment_overview',
        description: 'Current status of every criterion (AI status, teacher override, final status, confidence), the assessment summary and known limitations.',
        parameters: { type: 'object', properties: {} },
      },
      async run() {
        const state = await criterionState(db, assessmentId);
        return {
          assessment_status: assessmentRow?.status,
          summary: assessmentRow?.summary,
          limitations: assessmentRow?.limitations,
          report: { title: inputs.document.title, page_numbers: inputs.document.page_source, images: inputs.document.image_count, segments: inputs.segments.length },
          criteria: state.map((s) => ({
            code: s.code, band: s.band, verification: s.verification, ai_status: s.ai_status, teacher_status: s.teacher_status,
            final_status: s.final_status, confidence: s.ai_confidence, revision: s.revision, evidence_items: s.evidence.length,
          })),
        };
      },
    },
    {
      definition: {
        name: 'get_criterion_details',
        description: 'Full current result for one criterion: requirement, reasoning, breakdown, evidence quotes with verified locations, missing elements, teacher note.',
        parameters: { type: 'object', properties: { code: { type: 'string', description: 'Criterion code, e.g. 12/A.P1 or A.P1' } }, required: ['code'] },
      },
      async run(args) {
        const c = findCriterion(args.code);
        const s = (await criterionState(db, assessmentId)).find((x) => x.criterion_id === c.id);
        return { code: c.code, band: c.band, description: c.description, verification: c.verification, explanation: c.explanation ?? null, result: s ?? 'not assessed yet' };
      },
    },
    {
      definition: {
        name: 'read_report',
        description: hasPages
          ? 'Read the student report at a location. Use page (and optionally paragraph number on that page), or from_segment/count. Returns exact text with locations.'
          : 'Read the student report. This report has NO reliable page numbers; use paragraph (global paragraph number) or from_segment/count. Returns exact text.',
        parameters: {
          type: 'object',
          properties: {
            page: { type: 'integer', description: 'Page number (only when the report has page numbers)' },
            paragraph: { type: 'integer', description: 'Paragraph number on that page (with page) or global paragraph number (without page)' },
            from_segment: { type: 'integer' },
            count: { type: 'integer', description: 'Number of segments to return (max 25)' },
          },
        },
      },
      async run(args) {
        const count = Math.min(Math.max(Number(args.count ?? 8), 1), 25);
        let segs: SegmentRow[] = [];
        if (args.page !== undefined && args.page !== null) {
          if (!hasPages) {
            return { error: 'This report has no reliable page numbers (Word documents only carry pages when Word\'s own layout markers are consistent). Ask the teacher to quote a phrase, or use search_report.', total_paragraphs: inputs.segments.length };
          }
          const page = Number(args.page);
          segs = inputs.segments.filter((s) => s.page_number === page || (s.page_number !== null && s.page_end !== null && s.page_number <= page && s.page_end >= page));
          if (args.paragraph) segs = segs.filter((s) => s.para_in_page === Number(args.paragraph) || (s.page_number !== page && Number(args.paragraph) === 1));
          if (!segs.length) return { error: `No text found on page ${page}${args.paragraph ? ` paragraph ${args.paragraph}` : ''}.`, page_count: Math.max(...inputs.segments.map((s) => s.page_end ?? s.page_number ?? 0)) };
        } else if (args.paragraph !== undefined && args.paragraph !== null) {
          const idx = inputs.segments.findIndex((s) => s.para_index === Number(args.paragraph));
          segs = idx >= 0 ? inputs.segments.slice(Math.max(0, idx - 1), idx + Math.max(count - 1, 2)) : [];
        } else {
          const from = Number(args.from_segment ?? 1);
          segs = inputs.segments.filter((s) => s.seq >= from).slice(0, count);
        }
        return { segments: fmtSegments(segs.slice(0, 40)) };
      },
    },
    {
      definition: {
        name: 'search_report',
        description: 'Find passages in the student report by meaning or words (Arabic or English). Use it to locate evidence the teacher mentions.',
        parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      },
      async run(args) {
        const query = String(args.query ?? '').slice(0, 500);
        const byKeyword = searchSegments(inputs.segments, query, 6);
        const { passages } = await searchKnowledge(db, userId, query, { documentIds: [inputs.document.id], knowledgeOnly: false, limit: 5 });
        const { data: chunks } = passages.length
          ? await db.from('document_chunks').select('segment_start, segment_end').in('id', passages.map((p) => p.chunkId))
          : { data: [] as Array<{ segment_start: number; segment_end: number }> };
        const seqs = new Set(byKeyword.map((s) => s.seq));
        for (const c of chunks ?? []) for (let i = c.segment_start; i <= c.segment_end; i++) seqs.add(i);
        const segs = inputs.segments.filter((s) => seqs.has(s.seq)).slice(0, 24);
        return { matches: fmtSegments(segs) };
      },
    },
    {
      definition: {
        name: 'search_knowledge_base',
        description: 'Search the teacher\'s knowledge base (textbook, specifications, guidance) for academic content. Results carry refs K# and authority labels.',
        parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      },
      async run(args) {
        const { passages, mode } = await searchKnowledge(db, userId, String(args.query ?? '').slice(0, 500), { knowledgeOnly: true, limit: 5, refPrefix: 'K' });
        const offset = kbPassages.length;
        const renumbered = passages.map((p, i) => ({ ...p, ref: `K${offset + i + 1}` }));
        kbPassages.push(...renumbered);
        return { retrieval_mode: mode, passages: passagesForPrompt(renumbered) };
      },
    },
    {
      definition: {
        name: 'revise_criterion',
        description: 'Change the AI assessment of a criterion after re-checking evidence. Provide the COMPLETE evidence set for the new conclusion (quotes copied exactly from report segments). "achieved" requires at least one verifiable supporting quote.',
        parameters: {
          type: 'object',
          properties: {
            code: { type: 'string' },
            new_status: { type: 'string', enum: ['achieved', 'not_achieved', 'needs_review'] },
            rationale: { type: 'string', description: 'Why the conclusion changed (what was wrong or missed before)' },
            missing_elements: { type: 'array', items: { type: 'string' } },
            confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
            evidence: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  segment: { type: 'integer' }, quote: { type: 'string' },
                  stance: { type: 'string', enum: ['supports', 'partially_supports', 'contradicts'] }, explanation: { type: 'string' },
                },
                required: ['segment', 'quote', 'stance', 'explanation'],
              },
            },
          },
          required: ['code', 'new_status', 'rationale', 'evidence'],
        },
      },
      async run(args) {
        const c = findCriterion(args.code);
        const state = (await criterionState(db, assessmentId)).find((x) => x.criterion_id === c.id);
        const proposed = (Array.isArray(args.evidence) ? args.evidence : []) as Array<{ segment: number; quote: string; stance: 'supports' | 'partially_supports' | 'contradicts'; explanation: string }>;
        const evidence = verifyEvidence(proposed, inputs.segments);
        const status = String(args.new_status) as 'achieved' | 'not_achieved' | 'needs_review';
        const check = enforceEvidenceRule(status, evidence);
        if (check.downgraded) {
          return {
            rejected: true,
            reason: 'None of the supporting quotes could be found verbatim in the report, so "achieved" cannot be recorded. Re-read the location with read_report and copy the exact words.',
            unverified_quotes: evidence.filter((e) => !e.verified).map((e) => e.quote.slice(0, 160)),
          };
        }
        const result: CriterionAssessment = {
          requirement: state?.requirement ?? c.description,
          requirement_breakdown: (state?.requirement_breakdown as CriterionAssessment['requirement_breakdown']) ?? [],
          evidence: proposed,
          status,
          status_basis: status === 'achieved' ? 'requirements_met' : 'other',
          reasoning: String(args.rationale ?? ''),
          missing_elements: Array.isArray(args.missing_elements) ? (args.missing_elements as string[]) : [],
          suggested_action: state?.suggested_action ?? '',
          confidence: (['high', 'medium', 'low'].includes(String(args.confidence)) ? String(args.confidence) : 'medium') as 'high' | 'medium' | 'low',
        };
        await saveCriterionOutcome(db, userId, assessmentId, {
          criterionId: c.id, code: c.code, result, evidence, finalStatus: status, downgraded: false, model: 'discussion',
        }, 'ai_revised', String(args.rationale ?? ''), messageId);
        revisions.push({ code: c.code, from: state?.ai_status ?? null, to: status });
        return {
          saved: true, code: c.code, from: state?.ai_status ?? null, to: status,
          verified_quotes: evidence.filter((e) => e.verified).length, unverified_quotes: evidence.filter((e) => !e.verified).length,
          teacher_override_in_effect: state?.teacher_status ?? null,
          note: state?.teacher_status ? 'The teacher has an override on this criterion; the final status remains the teacher\'s decision.' : undefined,
        };
      },
    },
    {
      definition: {
        name: 'uphold_criterion',
        description: 'Record that you re-checked a criterion after a challenge and the conclusion stands (with the reason).',
        parameters: { type: 'object', properties: { code: { type: 'string' }, rationale: { type: 'string' } }, required: ['code', 'rationale'] },
      },
      async run(args) {
        const c = findCriterion(args.code);
        const state = (await criterionState(db, assessmentId)).find((x) => x.criterion_id === c.id);
        if (!state) return { error: 'This criterion has not been assessed yet.' };
        await db.from('assessment_events').insert({
          owner_id: userId, assessment_id: assessmentId, criterion_result_id: state.id, actor: 'ai', event_type: 'ai_upheld',
          from_status: state.ai_status, to_status: state.ai_status, rationale: String(args.rationale ?? ''), message_id: messageId,
        });
        return { recorded: true };
      },
    },
    {
      definition: {
        name: 'get_ai_detection',
        description: 'Get the latest AI-content detection result for this report, or run one if requested and available. Results are probabilistic signals, never proof.',
        parameters: { type: 'object', properties: { run_if_missing: { type: 'boolean' } } },
      },
      async run(args) {
        const { data } = await db.from('detection_analyses').select('id, status, result, created_at, provider').eq('submission_id', inputs.assessment.submission_id).eq('status', 'completed').order('created_at', { ascending: false }).limit(1);
        if (data?.[0]?.result) return { detection_id: data[0].id, provider: data[0].provider, created_at: data[0].created_at, ...summarizeForAgent(data[0].result as NormalizedDetection) };
        if (!args.run_if_missing) return { available: false, message: 'No detection has been run for this report.' };
        if (!getDetectionProvider().configured()) return { available: false, message: 'No AI-content detection provider is configured on the server.' };
        const t = await submissionText(db, inputs.assessment.submission_id);
        return runDetectionForAgent(db, userId, { title: t.title, source: 'submission', text: t.text, submissionId: inputs.assessment.submission_id, documentId: t.documentId });
      },
    },
  ];

  const system = buildSystemPrompt({
    mode: 'assessment',
    language,
    adaptiveModes: true,
    task: `You are the Assessment Discussion Agent for ONE student's report on ONE assignment. The teacher is reviewing your
suggested, criterion-by-criterion assessment and may question or challenge it.

How to behave:
- Before answering about a criterion, get its current details (get_criterion_details). When the teacher points to a place in
  the report ("page 14, second paragraph"), READ it with read_report first; if you cannot locate it, use search_report and say so.
- Never claim to have read text you did not retrieve with a tool in this conversation. Quote exactly.
- Do not defend earlier decisions automatically and do not agree automatically. Re-check the evidence against the requirement.
- If the evidence satisfies the requirement, revise the result with revise_criterion (complete evidence set, exact quotes) and
  explain what was missed. If it does not, explain precisely why, and record it with uphold_criterion.
- If you made a mistake, acknowledge it, correct it and check whether other criteria are affected.
- Teacher overrides are the teacher's decisions; you may comment, but the teacher has final authority.
- AI-content detection results (get_ai_detection) are probabilistic signals only: never treat them as proof, never accuse.
- Refer to "the student"; do not ask for or use personal identifiers.
- Assignment: ${inputs.assignment.title}. Report: "${inputs.document.title}" — ${inputs.segments.length} segments;
  page numbers: ${inputs.document.page_source === 'pdf' ? 'exact (PDF)' : inputs.document.page_source === 'word_rendered' ? 'approximate (Word layout)' : 'NOT available — use paragraph numbers'};
  images: ${inputs.document.image_count} (content not visible to you).
- Criteria: ${inputs.criteria.map((c) => `${c.code} (${c.band})`).join(', ')}.

${ASSESSMENT_RULES}`,
  });

  return {
    system,
    tools,
    citations: () => kbPassages.map(toCitation),
    revisions: () => revisions,
    setMessageId: (id) => { messageId = id; },
  };
}

