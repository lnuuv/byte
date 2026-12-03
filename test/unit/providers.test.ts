import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toGeminiSchema } from '../../src/server/ai/providers/gemini';
import { jsonSchemaOf } from '../../src/server/ai/service';
import { normalizeGptZero } from '../../src/server/modules/detection/providers/gptzero';
import { normalizeAidet } from '../../src/server/modules/detection/providers/aidet';
import { normalizeSapling } from '../../src/server/modules/detection/providers/sapling';

describe('Gemini schema conversion', () => {
  it('converts zod JSON Schema to the Gemini dialect (nullable, ordering, no unsupported keys)', () => {
    const schema = jsonSchemaOf(z.object({ status: z.enum(['a', 'b']), n: z.number().int().nullable(), items: z.array(z.object({ x: z.string() })) }));
    const g = toGeminiSchema(schema) as Record<string, any>;
    expect(g.$schema).toBeUndefined();
    expect(g.additionalProperties).toBeUndefined();
    expect(g.propertyOrdering).toEqual(['status', 'n', 'items']);
    expect(g.properties.n).toMatchObject({ type: 'integer', nullable: true });
    expect(g.properties.n.maximum).toBeUndefined();
    expect(g.properties.items.items.propertyOrdering).toEqual(['x']);
  });
});

describe('detection normalisation', () => {
  it('maps the documented GPTZero response without inventing values', () => {
    const n = normalizeGptZero({
      version: '2026-10-07-base',
      documents: [{
        predicted_class: 'mixed', confidence_category: 'high',
        class_probabilities: { human: 0, ai: 0.0002, mixed: 0.9998 },
        result_message: 'Our detector is highly confident that the text may include parts written by AI',
        paragraphs: [{ start_sentence_index: 0, num_sentences: 2 }, { start_sentence_index: 2, num_sentences: 1 }],
        sentences: [
          { sentence: 'A.', generated_prob: 0.9, highlight_sentence_for_ai: true },
          { sentence: 'B.', generated_prob: 0.7, highlight_sentence_for_ai: false },
          { sentence: 'C.', generated_prob: 0.1, highlight_sentence_for_ai: false, should_mask: false },
        ],
      }],
    });
    expect(n.classification).toBe('mixed');
    expect(n.scores).toEqual({ ai: 0.0002, human: 0, mixed: 0.9998 });
    expect(n.scoreSemantics).toBe('class_probability');
    expect(n.paragraphs[0]!.highlightedSentences).toBe(1);
    expect(n.paragraphs[0]!.meanSentenceProbability).toBeCloseTo(0.8);
    expect(n.derivedFields).toContain('paragraphs.meanSentenceProbability');
    expect(n.providerVersion).toBe('2026-10-07-base');
  });

  it('treats a "reject" confidence as inconclusive', () => {
    const n = normalizeGptZero({ documents: [{ predicted_class: 'ai', confidence_category: 'reject', class_probabilities: { ai: 0.5, human: 0.3, mixed: 0.2 }, sentences: [] }] });
    expect(n.classification).toBe('inconclusive');
  });

  it('maps the self-hosted detector verdicts and labels scores as word shares', () => {
    const n = normalizeAidet({
      verdict: 'mixed: parts likely AI-generated', share_words: { ai: 0.3, uncertain: 0.1, human: 0.6 }, sentence_threshold: 1,
      paragraphs: [{ text: 'p', label: 'ai', score: 1.4, sentences: [{ text: 's1', score: 1.2 }, { text: 's2', score: 0.2 }] }],
    });
    expect(n.classification).toBe('mixed');
    expect(n.scoreSemantics).toBe('share_of_words');
    expect(n.sentences[0]!).toMatchObject({ aiProbability: null, providerScore: 1.2, highlighted: true });
    expect(normalizeAidet({ verdict: 'likely human by the classifier, but sentence structure is far from human papers (distance 7 vs p99 6.75): possible detector-guided revision', share_words: { ai: 0, uncertain: 0, human: 1 }, paragraphs: [] }).classification).toBe('inconclusive');
  });
});

describe('Sapling normalisation', () => {
  it('maps the documented example response', () => {
    // Example response from sapling.ai/docs/api/detector (trimmed to the fields used).
    const n = normalizeSapling({
      score: 0.8016229165451867, ai_fraction: 1.0, verdict: 'ai',
      segments: [{ start: 0, end: 19, score: 0.8016 }],
      low_confidence: true, low_confidence_reasons: ['short_text'],
      sentence_scores: [{ score: 0.8016229165451867, sentence: 'Here is a sentence.', start: 0, end: 19 }],
      text: 'Here is a sentence.', version: '20261202',
    }, 'Here is a sentence.');
    expect(n.classification).toBe('ai_associated');
    expect(n.scoreSemantics).toBe('ai_score');
    expect(n.scores).toEqual({ ai: 0.8016229165451867, human: null, mixed: null });
    expect(n.aiShare).toBe(1);
    expect(n.confidence).toBe('low');
    expect(n.providerWarnings).toEqual(['provider_low_confidence_short_text']);
    expect(n.providerVersion).toBe('20261202');
    expect(n.sentences).toHaveLength(1);
    expect(n.sentences[0]).toMatchObject({ index: 0, paragraphIndex: 0, aiProbability: 0.8016229165451867, highlighted: true });
    expect(n.derivedFields).toContain('paragraphs');
  });

  it('derives paragraphs from blank lines using code-point offsets (Arabic + emoji)', () => {
    const text = 'الفقرة الأولى 😀 جملة. جملة ثانية.\n\nالفقرة الثانية هنا.';
    const cps = Array.from(text);
    const s2 = cps.indexOf('ج', 20);
    const p2 = text.split('\n\n')[0]!;
    const p2Start = Array.from(p2).length + 2;
    const n = normalizeSapling({
      score: 0.31, ai_fraction: 0.25, verdict: 'mixed',
      sentence_scores: [
        { score: 0.2, sentence: 'الفقرة الأولى 😀 جملة.', start: 0, end: s2 - 1 },
        { score: 0.7, sentence: 'جملة ثانية.', start: s2, end: s2 + 11 },
        { score: 0.1, sentence: 'الفقرة الثانية هنا.', start: p2Start, end: cps.length },
      ],
      text, version: 'ml20261113',
    }, text);
    expect(n.classification).toBe('mixed');
    expect(n.paragraphs.map((p) => [p.sentenceStart, p.sentenceCount, p.highlightedSentences])).toEqual([[0, 2, 1], [2, 1, 0]]);
    expect(n.paragraphs[0]!.meanSentenceProbability).toBeCloseTo(0.45);
    expect(n.sentences.map((s) => s.paragraphIndex)).toEqual([0, 0, 1]);
    expect(n.confidence).toBeNull();
    expect(n.providerWarnings).toEqual([]);
  });

  it('falls back to searching sentence text when offsets are missing, and treats a missing verdict as inconclusive', () => {
    const text = 'First line here.\nSecond line here.';
    const n = normalizeSapling({ score: 0.4, sentence_scores: [{ score: 0.4, sentence: 'First line here.' }, { score: 0.6, sentence: 'Second line here.' }] }, text);
    expect(n.classification).toBe('inconclusive');
    expect(n.aiShare).toBeNull();
    expect(n.paragraphs).toHaveLength(2);
    expect(n.sentences.map((s) => s.highlighted)).toEqual([false, true]);
  });

  it('rejects a response without any score', () => {
    expect(() => normalizeSapling({}, 'x')).toThrow(/no score/);
  });
});
