/**
 * Provider-neutral AI-content detection result. Every field records whether it is reported by
 * the provider or derived by this platform, so the UI can label it honestly.
 */
export type DetectionClass = 'ai_associated' | 'human_associated' | 'mixed' | 'inconclusive';

export interface NormalizedSentence {
  index: number;
  paragraphIndex: number;
  text: string;
  /** Provider probability (0–1) that the sentence is AI-generated, when the provider reports one. */
  aiProbability: number | null;
  /** Provider-native score on a provider-specific scale (e.g. normalised logit), when not a probability. */
  providerScore: number | null;
  highlighted: boolean;
  masked: boolean;
}

export interface NormalizedParagraph {
  index: number;
  text: string;
  sentenceStart: number;
  sentenceCount: number;
  /** Provider label for the paragraph when the provider produces one. */
  providerLabel: 'ai' | 'uncertain' | 'human' | null;
  /** Mean of the paragraph's sentence probabilities — DERIVED by this platform. */
  meanSentenceProbability: number | null;
  highlightedSentences: number;
}

export interface NormalizedDetection {
  classification: DetectionClass;
  scores: { ai: number | null; human: number | null; mixed: number | null };
  scoreSemantics: 'class_probability' | 'share_of_words';
  confidence: string | null;
  providerMessage: string | null;
  providerVersion: string | null;
  subclass: { kind: string; label: string; message: string | null } | null;
  paragraphs: NormalizedParagraph[];
  sentences: NormalizedSentence[];
  derivedFields: string[];
}

export interface DetectionProvider {
  readonly id: 'gptzero' | 'aidet';
  readonly label: string;
  readonly supportedLanguages: 'all_auto' | string[];
  readonly maxChars: number;
  configured(): boolean;
  detect(text: string, signal?: AbortSignal): Promise<{ raw: unknown; normalized: NormalizedDetection; model: string | null }>;
}

export class DetectionProviderError extends Error {
  constructor(public readonly kind: 'not_configured' | 'auth' | 'rate_limited' | 'invalid_input' | 'unavailable' | 'language_unsupported', message: string) {
    super(message);
  }
}
