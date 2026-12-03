import { DetectionProviderError, type DetectionClass, type DetectionProvider, type DetectOptions, type NormalizedDetection } from '../types.js';

/**
 * Self-hosted "ai-text-detector" adapter (DeBERTa ensemble; English academic text only).
 * Contract: POST {AIDET_URL}/api/detect {"text", "min_words"} → verdict, share_words, paragraphs[]
 * (label/score/sentences[{text, score}]), sentence_threshold. Scores are normalised logits where
 * 1.0 ≈ the 1%-false-positive threshold — NOT probabilities, and labelled as such.
 * Implemented against the bundled repository's documented API; requires the service to be deployed.
 */
interface AidetParagraph { text: string; label: 'ai' | 'uncertain' | 'human'; score: number; sentences: Array<{ text: string; score: number }> }
interface AidetResponse { verdict: string; share_words: { ai: number; uncertain: number; human: number }; paragraphs: AidetParagraph[]; sentence_threshold?: number }

export function normalizeAidet(body: AidetResponse): NormalizedDetection {
  const v = body.verdict.toLowerCase();
  const cls: DetectionClass = v.startsWith('too short') || v.includes('inconclusive') || v.includes('possible detector-guided')
    ? 'inconclusive'
    : v.startsWith('likely ai') ? 'ai_associated' : v.startsWith('mixed') ? 'mixed' : v.startsWith('likely human') ? 'human_associated' : 'inconclusive';
  const threshold = body.sentence_threshold ?? 1;
  const sentences: NormalizedDetection['sentences'] = [];
  const paragraphs = body.paragraphs.map((p, pi) => {
    const start = sentences.length;
    p.sentences.forEach((s) => sentences.push({
      index: sentences.length, paragraphIndex: pi, text: s.text, aiProbability: null, providerScore: s.score,
      highlighted: s.score >= threshold, masked: false,
    }));
    return {
      index: pi, text: p.text, sentenceStart: start, sentenceCount: p.sentences.length, providerLabel: p.label,
      meanSentenceProbability: null, highlightedSentences: p.sentences.filter((s) => s.score >= threshold).length,
    };
  });
  return {
    classification: cls,
    scores: { ai: body.share_words.ai, human: body.share_words.human, mixed: body.share_words.uncertain },
    scoreSemantics: 'share_of_words',
    confidence: null,
    providerMessage: body.verdict,
    providerVersion: null,
    subclass: null,
    paragraphs,
    sentences,
    derivedFields: [],
  };
}

export class AidetProvider implements DetectionProvider {
  readonly id = 'aidet' as const;
  readonly label = 'Self-hosted detector (ai-text-detector)';
  readonly supportedLanguages = ['en'];
  readonly maxChars = 2_000_000;
  constructor(private readonly url: string | undefined) {}

  configured() {
    return Boolean(this.url);
  }

  async detect(text: string, opts?: DetectOptions) {
    if (!this.url) throw new DetectionProviderError('not_configured', 'AIDET_URL is not set on the server.');
    let res: Response;
    try {
      res = await fetch(`${this.url.replace(/\/$/, '')}/api/detect`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, min_words: 40 }),
        signal: opts?.signal ?? AbortSignal.timeout(180_000),
      });
    } catch (err) {
      throw new DetectionProviderError('unavailable', `Could not reach the self-hosted detector: ${(err as Error).message}`);
    }
    if (!res.ok) throw new DetectionProviderError(res.status === 413 ? 'invalid_input' : 'unavailable', `Self-hosted detector error ${res.status}.`);
    const body = (await res.json()) as AidetResponse;
    return { raw: body, normalized: normalizeAidet(body), model: 'ai-text-detector' };
  }
}
