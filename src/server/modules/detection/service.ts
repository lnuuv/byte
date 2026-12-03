import { z } from 'zod';
import type { AuthContext } from '../../auth.js';
import type { Db } from '../../db.js';
import { config } from '../../config.js';
import { AppError, fromDbError } from '../../http/errors.js';
import { startJob } from '../../jobs.js';
import { aiStructured, textMessage } from '../../ai/service.js';
import { buildSystemPrompt, type LanguagePref } from '../../ai/persona.js';
import { detectLanguage, wordCount } from '../../documents/text.js';
import { loadSegments } from '../../retrieval/search.js';
import { GptZeroProvider } from './providers/gptzero.js';
import { AidetProvider } from './providers/aidet.js';
import { SaplingProvider } from './providers/sapling.js';
import { DetectionProviderError, type DetectionProvider, type NormalizedDetection } from './types.js';

export const MIN_WORDS = 40;
export const RELIABLE_WORDS = 150;

let provider: DetectionProvider | null = null;
export function getDetectionProvider(): DetectionProvider {
  if (!provider) {
    switch (config.DETECTION_PROVIDER) {
      case 'aidet': provider = new AidetProvider(config.AIDET_URL); break;
      case 'sapling': provider = new SaplingProvider(config.SAPLING_API_KEY, config.SAPLING_API_BASE, config.SAPLING_MODEL_VERSION); break;
      default: provider = new GptZeroProvider(config.GPTZERO_API_KEY, config.GPTZERO_API_BASE, config.GPTZERO_MODEL_VERSION);
    }
  }
  return provider;
}

export function detectionStatus() {
  const p = getDetectionProvider();
  return {
    provider: p.id,
    label: p.label,
    configured: p.configured(),
    supportedLanguages: p.supportedLanguages,
    maxChars: p.maxChars,
    minWords: MIN_WORDS,
    reliableWords: RELIABLE_WORDS,
  };
}

export interface DetectionInput {
  title: string;
  source: 'text' | 'document' | 'submission';
  text: string;
  language?: 'ar' | 'en' | null;
  submissionId?: string | null;
  documentId?: string | null;
}

function validateInput(input: DetectionInput, p: DetectionProvider) {
  const text = input.text.replace(/\r\n?/g, '\n').trim();
  const words = wordCount(text);
  if (words < MIN_WORDS) throw new AppError(400, 'text_too_short', `At least ${MIN_WORDS} words are needed for a meaningful analysis.`);
  if (text.length > p.maxChars) throw new AppError(400, 'text_too_long', `The text exceeds the provider limit of ${p.maxChars.toLocaleString()} characters.`);
  const detected = detectLanguage(text);
  const language = input.language ?? (detected === 'unknown' ? null : detected);
  const warnings: string[] = [];
  if (words < RELIABLE_WORDS) warnings.push('short_text_low_reliability');
  if (p.supportedLanguages !== 'all_auto') {
    const ok = language && (p.supportedLanguages as string[]).includes(language === 'mixed' ? 'en' : language);
    if (!ok) throw new AppError(400, 'language_unsupported', `${p.label} supports: ${(p.supportedLanguages as string[]).join(', ')}.`);
  } else if (language && language !== 'en') {
    warnings.push(p.lowerRecallLanguages?.includes(language) ? 'provider_lower_recall_language' : 'non_english_multilingual_model');
  }
  if (language === 'mixed') warnings.push('mixed_language_text');
  warnings.push('detector_not_proof');
  return { text, words, language, warnings };
}

function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof DetectionProviderError) {
    const map: Record<DetectionProviderError['kind'], [number, string]> = {
      not_configured: [503, 'detection_not_configured'],
      auth: [503, 'detection_auth_failed'],
      rate_limited: [429, 'detection_rate_limited'],
      invalid_input: [400, 'detection_invalid_input'],
      unavailable: [502, 'detection_unavailable'],
      language_unsupported: [400, 'language_unsupported'],
    };
    const [status, code] = map[err.kind];
    return new AppError(status, code, err.message);
  }
  return new AppError(500, 'detection_failed', 'The detection request failed.');
}

/** Executes detection for an existing record (status transitions + raw/normalized storage). */
async function execute(db: Db, rec: { id: string; text: string; language: string | null; warnings: string[] }) {
  const { id } = rec;
  const p = getDetectionProvider();
  await db.from('detection_analyses').update({ status: 'running' }).eq('id', id);
  try {
    const { raw, normalized, model } = await p.detect(rec.text, { language: rec.language === 'ar' || rec.language === 'en' ? rec.language : null });
    const { error } = await db.from('detection_analyses').update({
      status: 'completed',
      classification: normalized.classification,
      ai_score: normalized.scores.ai,
      human_score: normalized.scores.human,
      mixed_score: normalized.scores.mixed,
      confidence_label: normalized.confidence,
      provider_model: model,
      result: normalized,
      raw_response: raw,
      warnings: [...new Set([...rec.warnings, ...(normalized.providerWarnings ?? [])])],
      completed_at: new Date().toISOString(),
    }).eq('id', id);
    if (error) throw fromDbError(error, 'save detection');
    return normalized;
  } catch (err) {
    const appErr = toAppError(err);
    await db.from('detection_analyses').update({ status: 'failed', error: `${appErr.code}: ${appErr.message}` }).eq('id', id);
    throw appErr;
  }
}

async function createRecord(auth: { db: Db; userId: string }, input: DetectionInput) {
  const p = getDetectionProvider();
  if (!p.configured()) throw toAppError(new DetectionProviderError('not_configured', `${p.label} is not configured on the server.`));
  const v = validateInput(input, p);
  const { data, error } = await auth.db.from('detection_analyses').insert({
    owner_id: auth.userId,
    title: input.title.slice(0, 300),
    source: input.source,
    submission_id: input.submissionId ?? null,
    document_id: input.documentId ?? null,
    input_text: v.text,
    language: v.language,
    language_source: input.language ? 'teacher' : 'auto',
    word_count: v.words,
    char_count: v.text.length,
    provider: p.id,
    status: 'queued',
    warnings: v.warnings,
  }).select('id').single();
  if (error || !data) throw fromDbError(error, 'create detection');
  return { id: data.id as string, text: v.text, language: v.language, warnings: v.warnings };
}

/** HTTP path: runs as a background job so the UI can show progress. */
export async function startDetection(auth: AuthContext, input: DetectionInput) {
  const rec = await createRecord(auth, input);
  const jobId = await startJob({
    db: auth.db, userId: auth.userId, tokenExpiresAt: auth.expiresAt, kind: 'detection', targetId: rec.id,
    run: async (ctx) => {
      await ctx.progress('detecting', 30);
      const n = await execute(ctx.db, rec);
      return { classification: n.classification };
    },
  });
  return { id: rec.id, jobId };
}

/** Agent tool path: synchronous, returns a compact structured summary. */
export async function runDetectionForAgent(db: Db, userId: string, input: DetectionInput) {
  const rec = await createRecord({ db, userId }, input);
  const normalized = await execute(db, rec);
  return { detectionId: rec.id, ...summarizeForAgent(normalized) };
}

export async function submissionText(db: Db, submissionId: string) {
  const { data: sub, error } = await db.from('submissions').select('id, document_id, documents(title, status)').eq('id', submissionId).single();
  if (error || !sub) throw fromDbError(error, 'load submission');
  const doc = sub.documents as unknown as { title: string; status: string };
  if (doc.status !== 'ready') throw new AppError(409, 'report_not_ready', 'The report is still being processed.');
  const segments = await loadSegments(db, sub.document_id);
  return { title: doc.title, documentId: sub.document_id, text: segments.filter((s) => s.kind !== 'image').map((s) => s.text).join('\n\n') };
}

const SCORE_MEANING: Record<NormalizedDetection['scoreSemantics'], string> = {
  class_probability: 'scores.ai / scores.human / scores.mixed are the provider\'s class probabilities for the whole document.',
  share_of_words: 'scores are shares of words the provider labelled AI (ai), uncertain (mixed) and human (human).',
  ai_score: 'scores.ai is the provider\'s document-level AI score from 0 (human-like) to 1 (AI-like) with a 0.5 threshold; it is NOT a percentage of the text. aiShareOfText is the provider-reported share of the text in sentences scored 0.5 or above. Human and mixed scores are not reported by this provider.',
};

/** Compact, guard-railed view of a detection for the AI agents. */
export function summarizeForAgent(n: NormalizedDetection) {
  return {
    classification: n.classification,
    scores: n.scores,
    scoreSemantics: n.scoreSemantics,
    scoreMeaning: SCORE_MEANING[n.scoreSemantics],
    aiShareOfText: n.aiShare ?? null,
    confidence: n.confidence,
    providerMessage: n.providerMessage,
    highlightedSentences: n.sentences.filter((s) => s.highlighted).slice(0, 12).map((s) => ({ index: s.index, text: s.text.slice(0, 300), aiProbability: s.aiProbability })),
    paragraphs: n.paragraphs.length,
    guidance:
      'Detector output is probabilistic and can be wrong (false positives occur, especially for non-native, formulaic or short writing, and for non-English text). It is NOT proof of authorship or misconduct. Never accuse the student; present it as one signal for the teacher to consider alongside drafts, observation and conversation with the student.',
  };
}

const ExplanationSchema = z.object({
  overview: z.string().describe('What the detector reported, in plain language, with its confidence'),
  observations: z.array(z.string()).describe('Observations grounded ONLY in the provided numbers and highlighted sentences'),
  limitations: z.array(z.string()).describe('Why this result may be unreliable for this text'),
  suggested_next_steps: z.array(z.string()).describe('Fair, non-accusatory steps the teacher could take'),
});

/**
 * Gemini explains a stored detection result. It receives ONLY the normalized provider output,
 * cannot change it, and is instructed never to treat it as proof.
 */
export async function explainDetection(auth: AuthContext, id: string, languagePref: LanguagePref) {
  const { data: row, error } = await auth.db.from('detection_analyses').select('id, status, result, language, word_count, provider, provider_model, warnings').eq('id', id).single();
  if (error || !row) throw fromDbError(error, 'load detection');
  if (row.status !== 'completed' || !row.result) throw new AppError(409, 'detection_not_completed', 'Only completed analyses can be explained.');
  const n = row.result as NormalizedDetection;
  const language = languagePref === 'auto' ? (row.language === 'en' ? 'en' : 'ar') : languagePref;
  const system = buildSystemPrompt({
    mode: 'academic',
    language,
    task: `Explain an AI-content detector's result to a teacher.
- Use ONLY the provided detector output. Do not compute new percentages, do not re-classify, do not add evidence.
- Report numbers exactly as given and explain what they measure using scoreMeaning (probabilities, shares of words,
  or a document AI score plus the share of text in AI-scored sentences). Never turn a score into "X% written by AI".
- Detector results are probabilistic signals, NOT proof that a student used AI. Never accuse the student or imply misconduct.
- Mention relevant limitations (text length, language — detectors are less validated on Arabic, formulaic academic writing,
  non-native writers, translated or template text, edited text).
- Suggest fair next steps (e.g. discuss the work with the student, compare with drafts or in-class writing).`,
  });
  const payload = {
    provider: row.provider, provider_version: row.provider_model, language: row.language, word_count: row.word_count,
    warnings: row.warnings, ...summarizeForAgent(n),
    paragraph_overview: n.paragraphs.slice(0, 40).map((p) => ({ index: p.index, sentences: p.sentenceCount, highlighted: p.highlightedSentences, mean_sentence_probability_derived: p.meanSentenceProbability, provider_label: p.providerLabel })),
  };
  const { data, result } = await aiStructured(
    { db: auth.db, userId: auth.userId, feature: 'detection_explanation' },
    { system, messages: [textMessage(`Detector output (JSON):\n${JSON.stringify(payload)}`)], schema: ExplanationSchema, temperature: 0.2, tier: 'light', maxOutputTokens: 3000 },
  );
  const explanation = JSON.stringify(data);
  const { error: uErr } = await auth.db.from('detection_analyses').update({ explanation, explanation_model: result.model }).eq('id', id);
  if (uErr) throw fromDbError(uErr, 'save explanation');
  return data;
}
