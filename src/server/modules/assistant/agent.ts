import type { Db } from '../../db.js';
import type { AgentTool } from '../../ai/agent.js';
import { buildSystemPrompt, type LanguagePref } from '../../ai/persona.js';
import { passagesForPrompt, searchKnowledge, toCitation, type RetrievedPassage } from '../../retrieval/search.js';
import { getDetectionProvider, runDetectionForAgent, summarizeForAgent } from '../detection/service.js';
import type { NormalizedDetection } from '../detection/types.js';

/**
 * General academic assistant for teachers. Deliberately separate from the assessment discussion
 * agent: it has NO access to individual students' reports or assessment results.
 */
export async function createAssistantSession(db: Db, userId: string, language: LanguagePref, assignmentId: string | null) {
  const kbPassages: RetrievedPassage[] = [];
  const { data: kbDocs } = await db.from('documents').select('title, doc_type, authority, status').eq('in_knowledge_base', true).eq('status', 'ready').limit(40);
  let assignmentContext = '';
  if (assignmentId) {
    const { data: a } = await db.from('assignments').select('id, title, analysis, assessment_criteria(code, band, description)').eq('id', assignmentId).maybeSingle();
    if (a) {
      const crit = (a.assessment_criteria as unknown as Array<{ code: string; band: string; description: string }>) ?? [];
      const an = a.analysis as { scenario_overview?: string } | null;
      assignmentContext = `\nThe teacher opened this chat from the assignment "${a.title}". Scenario: ${an?.scenario_overview ?? 'not analysed yet'}.\nCriteria: ${crit.map((c) => `${c.code} (${c.band}): ${c.description}`).join(' | ')}`;
    }
  }

  const tools: AgentTool[] = [
    {
      definition: {
        name: 'search_knowledge_base',
        description: 'Search the teacher\'s knowledge base (textbook, specifications, briefs, guidance, materials). Returns passages with refs K#, authority labels and pages. Use it for curriculum questions before answering.',
        parameters: { type: 'object', properties: { query: { type: 'string', description: 'Search query in Arabic or English' } }, required: ['query'] },
      },
      async run(args) {
        const { passages, mode } = await searchKnowledge(db, userId, String(args.query ?? '').slice(0, 500), { knowledgeOnly: true, limit: 6 });
        const offset = kbPassages.length;
        const renumbered = passages.map((p, i) => ({ ...p, ref: `K${offset + i + 1}` }));
        kbPassages.push(...renumbered);
        return { retrieval_mode: mode, passages: passagesForPrompt(renumbered) };
      },
    },
    {
      definition: {
        name: 'list_assignments',
        description: 'List the teacher\'s assignments with unit and criteria codes.',
        parameters: { type: 'object', properties: {} },
      },
      async run() {
        const { data } = await db.from('assignments').select('id, title, status, units(unit_number), assessment_criteria(code)').order('created_at', { ascending: false }).limit(30);
        return (data ?? []).map((a) => ({
          id: a.id, title: a.title, status: a.status,
          unit: (a.units as unknown as { unit_number: number } | null)?.unit_number ?? null,
          criteria: ((a.assessment_criteria as unknown as Array<{ code: string }>) ?? []).map((c) => c.code),
        }));
      },
    },
    {
      definition: {
        name: 'get_assignment_details',
        description: 'Get an assignment\'s analysis and criteria (with explanations) by id from list_assignments.',
        parameters: { type: 'object', properties: { assignment_id: { type: 'string' } }, required: ['assignment_id'] },
      },
      async run(args) {
        const { data } = await db.from('assignments').select('title, status, analysis, assessment_criteria(code, band, description, verification, explanation)').eq('id', String(args.assignment_id ?? '')).maybeSingle();
        if (!data) return { error: 'Assignment not found.' };
        return data;
      },
    },
    {
      definition: {
        name: 'get_ai_detection_results',
        description: 'Retrieve stored AI-content detection results (most recent first, or one by id). Probabilistic signals only.',
        parameters: { type: 'object', properties: { detection_id: { type: 'string' } } },
      },
      async run(args) {
        let q = db.from('detection_analyses').select('id, title, status, provider, language, word_count, result, created_at').eq('status', 'completed').order('created_at', { ascending: false });
        if (args.detection_id) q = q.eq('id', String(args.detection_id));
        const { data } = await q.limit(args.detection_id ? 1 : 5);
        return (data ?? []).map((d) => ({ id: d.id, title: d.title, provider: d.provider, language: d.language, words: d.word_count, created_at: d.created_at, ...summarizeForAgent(d.result as NormalizedDetection) }));
      },
    },
    {
      definition: {
        name: 'analyze_text_for_ai_patterns',
        description: 'Run the configured AI-content detector on text the teacher pasted in this chat (min 40 words). Saves it to detection history. Probabilistic signal only.',
        parameters: { type: 'object', properties: { text: { type: 'string' }, title: { type: 'string' } }, required: ['text'] },
      },
      async run(args) {
        if (!getDetectionProvider().configured()) return { available: false, message: 'No AI-content detection provider is configured on the server.' };
        return runDetectionForAgent(db, userId, { title: String(args.title ?? 'Text from assistant chat').slice(0, 200), source: 'text', text: String(args.text ?? '') });
      },
    },
  ];

  const kbList = (kbDocs ?? []).map((d) => `- "${d.title}" (${d.doc_type}, ${d.authority})`).join('\n') || '- (the knowledge base is empty)';
  const system = buildSystemPrompt({
    mode: 'academic',
    language,
    adaptiveModes: true,
    task: `You are the AI Teaching Assistant: a general academic assistant for a BTEC IT teacher. You explain concepts, compare
technologies, prepare lesson plans, activities, quizzes, mind maps, presentations and real-world examples, and clarify assignment
requirements. You do NOT see individual students' reports or assessment decisions (that is the Assessment Discussion Agent's job).

Knowledge base documents available:\n${kbList}${assignmentContext}

- For curriculum content, search the knowledge base first and cite passages inline as [K1], [K2] using the exact refs returned.
  Clearly separate what the sources say from your general knowledge (label it "general knowledge"). Never invent page numbers,
  quotations or official requirements; if the knowledge base lacks something, say so.
- Official BTEC criteria are authoritative only when they come from uploaded official documents or the teacher.
- Rich formats the app can render (use them when helpful, otherwise normal Markdown):
  • Mind map: a fenced block \`\`\`mindmap with JSON {"central":"…","branches":[{"label":"…","children":[{"label":"…","children":[{"label":"…"}]}]}]}
  • Quiz: a fenced block \`\`\`quiz with JSON [{"question":"…","options":["…"],"answer":"…","explanation":"…"}]
- AI-detection results are probabilistic signals, never proof; never accuse a student.
- Be concise for simple questions; structured (headings, lists, tables) for teaching materials.`,
  });

  return { system, tools, citations: () => kbPassages.map(toCitation) };
}
