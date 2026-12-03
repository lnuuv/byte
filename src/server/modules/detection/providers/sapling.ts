import { DetectionProviderError, type DetectionClass, type DetectionProvider, type DetectOptions, type NormalizedDetection } from '../types.js';

/**
 * Sapling AI Detector adapter — POST {base}/api/v1/aidetect with the key in the JSON body
 * (contract taken from the official reference at sapling.ai/docs/api/detector).
 *
 * Response semantics (from the docs):
 *  - score: 0–1 document-level AI score (1 = most confident AI-generated); 0.5 is the threshold.
 *  - ai_fraction: share of the text in sentences scoring ≥ 0.5 (null when no sentence was scored).
 *  - verdict: 'ai' | 'mixed' | 'human' (| 'insufficient_text' when min_words is sent); omitted
 *    when the text could not be scored.
 *  - sentence_scores[]: {score, sentence, start, end}, offsets in Unicode code points into `text`.
 *  - low_confidence + low_confidence_reasons: 'short_text' (< 500 chars) | 'list_format'.
 * Sapling reports no paragraphs: they are DERIVED here from line breaks in the text.
 */
export interface SaplingResponse {
  score?: number;
  ai_fraction?: number | null;
  verdict?: 'ai' | 'mixed' | 'human' | 'insufficient_text';
  segments?: Array<{ start: number; end: number; score: number }>;
  low_confidence?: boolean;
  low_confidence_reasons?: string[];
  insufficient_text_reasons?: string[];
  sentence_scores?: Array<{ score: number; sentence: string; start?: number; end?: number }>;
  text?: string;
  version?: string;
  language?: { code: string; name: string; confidence: number };
  warning?: string;
}

/** Sapling's documented threshold for sentence and document scores. */
const AI_THRESHOLD = 0.5;
const LANG_HINTS = new Set(['en', 'es', 'pt', 'fr', 'de', 'it', 'nl', 'ja', 'pl', 'zh', 'ar', 'ru', 'sv', 'ko', 'tr', 'ro']);

/** Paragraph ranges [start, end) in code points. Blank lines separate paragraphs when present. */
function paragraphRanges(cps: string[]): Array<[number, number]> {
  const text = cps.join('');
  const blankLines = /\n[ \t]*\n/.test(text);
  const ranges: Array<[number, number]> = [];
  let start = 0;
  for (let i = 0; i <= cps.length; i++) {
    const atEnd = i === cps.length;
    let boundary = atEnd;
    if (!atEnd && cps[i] === '\n') {
      if (!blankLines) boundary = true;
      else {
        let j = i + 1;
        while (j < cps.length && (cps[j] === ' ' || cps[j] === '\t')) j++;
        boundary = cps[j] === '\n';
      }
    }
    if (boundary) {
      if (cps.slice(start, i).join('').trim()) ranges.push([start, i]);
      start = i + 1;
    }
  }
  return ranges;
}

/**
 * Code-point start offset of each sentence: the provider's `start` when present, otherwise a
 * forward search for the sentence text (linear overall).
 */
function sentenceStarts(text: string, sentences: NonNullable<SaplingResponse['sentence_scores']>): number[] {
  let u16Cursor = 0;
  let cpCursor = 0;
  return sentences.map((s) => {
    if (typeof s.start === 'number') return s.start;
    const idx = text.indexOf(s.sentence, u16Cursor);
    if (idx < 0) return cpCursor;
    cpCursor += Array.from(text.slice(u16Cursor, idx)).length;
    u16Cursor = idx;
    return cpCursor;
  });
}

export function normalizeSapling(body: SaplingResponse, inputText: string): NormalizedDetection {
  if (typeof body.score !== 'number' && !body.sentence_scores?.length) {
    throw new DetectionProviderError('unavailable', 'Sapling returned no score for this text.');
  }
  const cls: DetectionClass =
    body.verdict === 'ai' ? 'ai_associated'
      : body.verdict === 'mixed' ? 'mixed'
        : body.verdict === 'human' ? 'human_associated' : 'inconclusive';

  const text = typeof body.text === 'string' && body.text.length ? body.text : inputText;
  const cps = Array.from(text);
  const ranges = paragraphRanges(cps);
  const raw = [...(body.sentence_scores ?? [])];
  const starts = sentenceStarts(text, raw);
  const order = raw.map((_, i) => i).sort((a, b) => starts[a]! - starts[b]! || a - b);

  // Assign each sentence to the paragraph that contains its start offset.
  const byPara = new Map<number, number[]>();
  let r = 0;
  for (const i of order) {
    const at = starts[i]!;
    while (r < ranges.length - 1 && at >= ranges[r]![1]) r++;
    const list = byPara.get(r) ?? [];
    list.push(i);
    byPara.set(r, list);
  }

  const sentences: NormalizedDetection['sentences'] = [];
  const paragraphs: NormalizedDetection['paragraphs'] = [];
  for (const rangeIndex of [...byPara.keys()].sort((a, b) => a - b)) {
    const members = byPara.get(rangeIndex)!;
    const pi = paragraphs.length;
    const sentenceStart = sentences.length;
    for (const i of members) {
      const s = raw[i]!;
      const prob = typeof s.score === 'number' ? s.score : null;
      sentences.push({
        index: sentences.length,
        paragraphIndex: pi,
        text: s.sentence.trim(),
        aiProbability: prob,
        providerScore: null,
        highlighted: prob !== null && prob >= AI_THRESHOLD,
        masked: false,
      });
    }
    const slice = sentences.slice(sentenceStart);
    const probs = slice.map((s) => s.aiProbability).filter((p): p is number => p !== null);
    paragraphs.push({
      index: pi,
      text: slice.map((s) => s.text).join(' ').trim(),
      sentenceStart,
      sentenceCount: slice.length,
      providerLabel: null,
      meanSentenceProbability: probs.length ? probs.reduce((a, b) => a + b, 0) / probs.length : null,
      highlightedSentences: slice.filter((s) => s.highlighted).length,
    });
  }

  const providerWarnings = [
    ...(body.low_confidence ? (body.low_confidence_reasons?.length ? body.low_confidence_reasons : ['unspecified']).map((x) => `provider_low_confidence_${x}`) : []),
    ...(body.verdict === 'insufficient_text' ? ['provider_insufficient_text'] : []),
  ];

  return {
    classification: cls,
    scores: { ai: typeof body.score === 'number' ? body.score : null, human: null, mixed: null },
    scoreSemantics: 'ai_score',
    aiShare: typeof body.ai_fraction === 'number' ? body.ai_fraction : null,
    confidence: body.low_confidence ? 'low' : null,
    providerMessage: null,
    providerVersion: body.version ?? null,
    subclass: null,
    paragraphs,
    sentences,
    derivedFields: ['paragraphs', 'paragraphs.meanSentenceProbability', 'sentences.highlighted'],
    providerWarnings,
  };
}

export class SaplingProvider implements DetectionProvider {
  readonly id = 'sapling' as const;
  readonly label = 'Sapling';
  /** Sapling detects the language itself; unsupported languages fall back to its English model. */
  readonly supportedLanguages = 'all_auto' as const;
  /** Sapling documents lower recall for its newest languages, Arabic among them. */
  readonly lowerRecallLanguages = ['ar'];
  readonly maxChars = 200_000;
  constructor(private readonly apiKey: string | undefined, private readonly base: string, private readonly version?: string) {}

  configured() {
    return Boolean(this.apiKey);
  }

  async detect(text: string, opts?: DetectOptions) {
    if (!this.apiKey) throw new DetectionProviderError('not_configured', 'SAPLING_API_KEY is not set on the server.');
    const lang = opts?.language && LANG_HINTS.has(opts.language) ? opts.language : undefined;
    let res: Response;
    try {
      res = await fetch(`${this.base.replace(/\/$/, '')}/api/v1/aidetect`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          text,
          sent_scores: true,
          // Student work: ask Sapling to keep no copy. Re-sending identical text is billed again.
          zero_retention: true,
          ...(lang ? { lang } : {}),
          ...(this.version ? { version: this.version } : {}),
        }),
        signal: opts?.signal ?? AbortSignal.timeout(120_000),
      });
    } catch (err) {
      throw new DetectionProviderError('unavailable', `Could not reach Sapling: ${(err as Error).message}`);
    }
    const bodyText = await res.text();
    let body: unknown = null;
    try { body = JSON.parse(bodyText); } catch { /* non-JSON (e.g. proxy page) */ }
    if (!res.ok) {
      const b = body as { msg?: string; error?: string } | null;
      const msg = b?.msg ?? b?.error ?? bodyText.slice(0, 200);
      if (res.status === 401 || res.status === 403 || /unauthenticated|invalid.*key|api key/i.test(msg)) {
        throw new DetectionProviderError('auth', `Sapling rejected the API key (${res.status}).`);
      }
      if (res.status === 429) {
        throw new DetectionProviderError('rate_limited', 'Sapling character quota or rate limit reached (free keys: 50,000 characters per day). Try again later or analyse a shorter text.');
      }
      if (res.status === 400 && /unexpected error/i.test(msg)) {
        throw new DetectionProviderError('unavailable', 'Sapling had a temporary scoring failure. Try again shortly.');
      }
      if (res.status === 400) throw new DetectionProviderError('invalid_input', `Sapling rejected the text: ${msg}`);
      throw new DetectionProviderError('unavailable', `Sapling error ${res.status}: ${msg}`);
    }
    const parsed = body as SaplingResponse;
    return { raw: body, normalized: normalizeSapling(parsed, text), model: parsed.version ?? null };
  }
}
