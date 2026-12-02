import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authOf } from '../auth.js';
import { AppError, fromDbError } from '../http/errors.js';
import { aiLimiter, body, languagePref, openSse, param } from '../http/util.js';
import { historyFromMessages, runAgent, type AgentTool } from '../ai/agent.js';
import { createDiscussionSession } from '../modules/discussion/agent.js';
import { createAssistantSession } from '../modules/assistant/agent.js';
import { logger } from '../logger.js';

export const conversationRoutes = Router();

const MessageBody = z.object({ content: z.string().trim().min(1).max(12000) });

const TOOL_LABELS: Record<string, string> = {
  get_assessment_overview: 'reading_overview', get_criterion_details: 'reading_criterion', read_report: 'reading_report',
  search_report: 'searching_report', search_knowledge_base: 'searching_knowledge', revise_criterion: 'revising_criterion',
  uphold_criterion: 'recording_decision', get_ai_detection: 'checking_detection', list_assignments: 'listing_assignments',
  get_assignment_details: 'reading_assignment', get_ai_detection_results: 'checking_detection', analyze_text_for_ai_patterns: 'running_detection',
};

/** Shared streaming turn: persist user message → run agent (SSE) → persist assistant message. */
async function streamTurn(
  req: Request, res: Response, conversationId: string,
  session: { system: string; tools: AgentTool[]; citations: () => unknown[]; revisions?: () => unknown[]; setMessageId?: (id: string) => void },
  content: string,
) {
  const { db, userId } = authOf(req);
  const { data: past } = await db.from('messages').select('role, content').eq('conversation_id', conversationId).order('created_at', { ascending: true }).limit(60);
  const { data: userMsg, error } = await db.from('messages').insert({ owner_id: userId, conversation_id: conversationId, role: 'user', content }).select('id, created_at').single();
  if (error || !userMsg) throw fromDbError(error, 'save message');
  session.setMessageId?.(userMsg.id);
  await db.from('conversations').update({ updated_at: new Date().toISOString() }).eq('id', conversationId);

  const sse = openSse(res);
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  sse.send('meta', { conversationId, userMessageId: userMsg.id });
  try {
    const out = await runAgent({
      ctx: { db, userId, feature: 'agent_chat' },
      system: session.system,
      history: historyFromMessages(past ?? []),
      userText: content,
      tools: session.tools,
      signal: abort.signal,
      onEvent: (e) => {
        if (e.type === 'delta') sse.send('delta', { text: e.text });
        else if (e.type === 'tool_start') sse.send('tool', { name: e.name, label: TOOL_LABELS[e.name] ?? e.name, status: 'start' });
        else sse.send('tool', { name: e.name, label: TOOL_LABELS[e.name] ?? e.name, status: e.ok ? 'done' : 'error' });
      },
    });
    const citations = session.citations();
    const revisions = session.revisions?.() ?? [];
    const { data: saved, error: sErr } = await db.from('messages').insert({
      owner_id: userId, conversation_id: conversationId, role: 'assistant', content: out.text,
      citations, tool_trace: out.toolTrace, model: out.model, usage: out.usage,
    }).select('id, created_at').single();
    if (sErr) throw fromDbError(sErr, 'save reply');
    sse.send('done', { messageId: saved?.id, citations, revisions, model: out.model });
  } catch (err) {
    const e = err instanceof AppError ? err : new AppError(500, 'agent_failed', 'The assistant could not complete the reply.');
    if (!(err instanceof AppError)) logger.error({ err }, 'agent turn failed');
    sse.send('error', { code: e.code, message: e.message });
  } finally {
    sse.end();
  }
}

// ---------- Assessment discussion (one conversation per assessment) ----------
async function discussionConversation(req: Request, assessmentId: string) {
  const { db, userId } = authOf(req);
  const { data: existing } = await db.from('conversations').select('id, title, created_at').eq('kind', 'assessment_discussion').eq('assessment_id', assessmentId).order('created_at').limit(1);
  if (existing?.length) return existing[0]!;
  const { data: assessment } = await db.from('assessments').select('id').eq('id', assessmentId).maybeSingle();
  if (!assessment) throw new AppError(404, 'not_found', 'Assessment not found.');
  const { data, error } = await db.from('conversations').insert({ owner_id: userId, kind: 'assessment_discussion', assessment_id: assessmentId, title: 'Assessment discussion' }).select('id, title, created_at').single();
  if (error || !data) throw fromDbError(error, 'create conversation');
  return data;
}

conversationRoutes.get('/assessments/:id/discussion', async (req, res) => {
  const { db } = authOf(req);
  const conv = await discussionConversation(req, param(req, 'id'));
  const { data: messages } = await db.from('messages').select('id, role, content, citations, tool_trace, created_at').eq('conversation_id', conv.id).order('created_at');
  res.json({ conversation: conv, messages: messages ?? [] });
});

conversationRoutes.post('/assessments/:id/discussion/messages', aiLimiter, async (req, res) => {
  const { db, userId } = authOf(req);
  const assessmentId = param(req, 'id');
  const { content } = body(req, MessageBody);
  const conv = await discussionConversation(req, assessmentId);
  const session = await createDiscussionSession(db, userId, assessmentId, await languagePref(req));
  await streamTurn(req, res, conv.id, session, content);
});

// ---------- Teaching assistant (many conversations) ----------
conversationRoutes.get('/assistant/conversations', async (req, res) => {
  const { db } = authOf(req);
  const { data, error } = await db.from('conversations').select('id, title, assignment_id, created_at, updated_at').eq('kind', 'teaching_assistant').order('updated_at', { ascending: false }).limit(100);
  if (error) throw fromDbError(error, 'conversations');
  res.json(data);
});

conversationRoutes.post('/assistant/conversations', async (req, res) => {
  const { db, userId } = authOf(req);
  const b = body(req, z.object({ title: z.string().trim().max(300).optional(), assignmentId: z.string().uuid().nullable().optional() }));
  const { data, error } = await db.from('conversations').insert({ owner_id: userId, kind: 'teaching_assistant', title: b.title ?? '', assignment_id: b.assignmentId ?? null }).select('id, title, assignment_id, created_at, updated_at').single();
  if (error || !data) throw fromDbError(error, 'create conversation');
  res.status(201).json(data);
});

conversationRoutes.get('/assistant/conversations/:id', async (req, res) => {
  const { db } = authOf(req);
  const id = param(req, 'id');
  const { data: conv, error } = await db.from('conversations').select('id, title, assignment_id, created_at, updated_at, kind').eq('id', id).single();
  if (error || !conv || conv.kind !== 'teaching_assistant') throw new AppError(404, 'not_found', 'Conversation not found.');
  const { data: messages } = await db.from('messages').select('id, role, content, citations, tool_trace, created_at').eq('conversation_id', id).order('created_at');
  res.json({ conversation: conv, messages: messages ?? [] });
});

conversationRoutes.patch('/assistant/conversations/:id', async (req, res) => {
  const { db } = authOf(req);
  const b = body(req, z.object({ title: z.string().trim().max(300) }));
  const { data, error } = await db.from('conversations').update({ title: b.title }).eq('id', param(req, 'id')).eq('kind', 'teaching_assistant').select().single();
  if (error || !data) throw fromDbError(error, 'rename conversation');
  res.json(data);
});

conversationRoutes.delete('/assistant/conversations/:id', async (req, res) => {
  const { db } = authOf(req);
  const { error } = await db.from('conversations').delete().eq('id', param(req, 'id')).eq('kind', 'teaching_assistant');
  if (error) throw fromDbError(error, 'delete conversation');
  res.status(204).end();
});

conversationRoutes.post('/assistant/conversations/:id/messages', aiLimiter, async (req, res) => {
  const { db, userId } = authOf(req);
  const id = param(req, 'id');
  const { content } = body(req, MessageBody);
  const { data: conv } = await db.from('conversations').select('id, title, assignment_id, kind').eq('id', id).single();
  if (!conv || conv.kind !== 'teaching_assistant') throw new AppError(404, 'not_found', 'Conversation not found.');
  if (!conv.title) await db.from('conversations').update({ title: content.replace(/\s+/g, ' ').slice(0, 80) }).eq('id', id);
  const session = await createAssistantSession(db, userId, await languagePref(req), conv.assignment_id);
  await streamTurn(req, res, id, session, content);
});
