import { DetectionProviderError, type DetectionClass, type DetectionProvider, type DetectOptions, type NormalizedDetection } from '../types.js';

/**
 * GPTZero adapter — POST {base}/v2/predict/text with the key in `x-api-key`
 * (contract taken from the official API reference at docs.gptzero.me).
 */
interface GptZeroDoc {
  predicted_class?: 'human' | 'ai' | 'mixed';
  class_probabilities?: { human?: number; ai?: number; mixed?: number };
  confidence_category?: 'high' | 'medium' | 'low' | 'reject';
  result_message?: string;
  result_sub_message?: string | null;
  document_classification?: string;
  paragraphs?: Array<{ start_sentence_index: number; num_sentences: number }>;
  sentences?: Array<{ sentence: string; generated_prob?: number; highlight_sentence_for_ai?: boolean; should_mask?: boolean; masking_reason?: string | null }>;
  subclass?: Record<string, { predicted_class?: string; result_message?: string }>;
  version?: string;
}

export function normalizeGptZero(body: { documents?: GptZeroDoc[]; version?: string; neatVersion?: string }): NormalizedDetection {
  const doc = body.documents?.[0];
  if (!doc) throw new DetectionProviderError('unavailable', 'GPTZero returned no document result.');
  const cls: DetectionClass =
    doc.confidence_category === 'reject' ? 'inconclusive'
      : doc.predicted_class === 'ai' ? 'ai_associated'
        : doc.predicted_class === 'mixed' ? 'mixed'
          : doc.predicted_class === 'human' ? 'human_associated' : 'inconclusive';
  const sentencesRaw = doc.sentences ?? [];
  const paraDefs = doc.paragraphs?.length ? doc.paragraphs : [{ start_sentence_index: 0, num_sentences: sentencesRaw.length }];
  const sentences: NormalizedDetection['sentences'] = [];
  const paragraphs: NormalizedDetection['paragraphs'] = paraDefs.map((p, pi) => {
    const slice = sentencesRaw.slice(p.start_sentence_index, p.start_sentence_index + p.num_sentences);
    slice.forEach((s, k) => sentences.push({
      index: p.start_sentence_index + k,
      paragraphIndex: pi,
      text: s.sentence,
      aiProbability: typeof s.generated_prob === 'number' ? s.generated_prob : null,
      providerScore: null,
      highlighted: Boolean(s.highlight_sentence_for_ai),
      masked: Boolean(s.should_mask),
    }));
    const probs = slice.filter((s) => !s.should_mask && typeof s.generated_prob === 'number').map((s) => s.generated_prob!);
    return {
      index: pi,
      text: slice.map((s) => s.sentence).join(' ').trim(),
      sentenceStart: p.start_sentence_index,
      sentenceCount: p.num_sentences,
      providerLabel: null,
      meanSentenceProbability: probs.length ? probs.reduce((a, b) => a + b, 0) / probs.length : null,
      highlightedSentences: slice.filter((s) => s.highlight_sentence_for_ai).length,
    };
  });
  const subKey = doc.subclass ? Object.keys(doc.subclass)[0] : undefined;
  const sub = subKey ? doc.subclass![subKey] : undefined;
  return {
    classification: cls,
    scores: {
      ai: doc.class_probabilities?.ai ?? null,
      human: doc.class_probabilities?.human ?? null,
      mixed: doc.class_probabilities?.mixed ?? null,
    },
    scoreSemantics: 'class_probability',
    confidence: doc.confidence_category ?? null,
    providerMessage: [doc.result_message, doc.result_sub_message].filter(Boolean).join(' ') || null,
    providerVersion: body.version ?? doc.version ?? null,
    subclass: sub ? { kind: subKey!, label: sub.predicted_class ?? '', message: sub.result_message ?? null } : null,
    paragraphs,
    sentences,
    derivedFields: ['paragraphs.meanSentenceProbability'],
  };
}

export class GptZeroProvider implements DetectionProvider {
  readonly id = 'gptzero' as const;
  readonly label = 'GPTZero';
  readonly supportedLanguages = 'all_auto' as const;
  readonly maxChars = 150_000;
  constructor(private readonly apiKey: string | undefined, private readonly base: string, private readonly modelVersion?: string) {}

  configured() {
    return Boolean(this.apiKey);
  }

  async detect(text: string, opts?: DetectOptions) {
    if (!this.apiKey) throw new DetectionProviderError('not_configured', 'GPTZERO_API_KEY is not set on the server.');
    let res: Response;
    try {
      res = await fetch(`${this.base}/v2/predict/text`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': this.apiKey },
        body: JSON.stringify({ document: text, ...(this.modelVersion ? { modelVersion: this.modelVersion } : {}) }),
        signal: opts?.signal ?? AbortSignal.timeout(120_000),
      });
    } catch (err) {
      throw new DetectionProviderError('unavailable', `Could not reach GPTZero: ${(err as Error).message}`);
    }
    const bodyText = await res.text();
    let body: unknown = null;
    try { body = JSON.parse(bodyText); } catch { /* non-JSON */ }
    if (!res.ok) {
      const msg = (body as { error?: string })?.error ?? bodyText.slice(0, 200);
      if (res.status === 401 || res.status === 403) throw new DetectionProviderError('auth', `GPTZero rejected the API key (${res.status}).`);
      if (res.status === 429) throw new DetectionProviderError('rate_limited', 'GPTZero rate or word limit reached. Try again later.');
      if (res.status === 400) throw new DetectionProviderError('invalid_input', `GPTZero rejected the text: ${msg}`);
      throw new DetectionProviderError('unavailable', `GPTZero error ${res.status}: ${msg}`);
    }
    const parsed = body as { documents?: GptZeroDoc[]; version?: string };
    return { raw: body, normalized: normalizeGptZero(parsed), model: parsed.version ?? null };
  }
}
