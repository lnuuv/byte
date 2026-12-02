import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toGeminiSchema } from '../../src/server/ai/providers/gemini';
import { jsonSchemaOf } from '../../src/server/ai/service';
import { normalizeGptZero } from '../../src/server/modules/detection/providers/gptzero';
import { normalizeAidet } from '../../src/server/modules/detection/providers/aidet';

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
