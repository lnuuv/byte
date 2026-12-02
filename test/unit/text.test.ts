import { describe, expect, it } from 'vitest';
import {
  detectLanguage, detectReversedLigatureCorruption, normalizeForMatch, repairReversedLigatureText, toKeywordQuery, wordCount,
} from '../../src/server/documents/text';

describe('Arabic-aware text utilities', () => {
  it('normalises alef/ya/ta-marbuta variants and diacritics for matching', () => {
    expect(normalizeForMatch('الإِلكترونيّة')).toBe(normalizeForMatch('الالكترونيه'));
    expect(normalizeForMatch('مستوى')).toBe(normalizeForMatch('مستوي'));
    expect(normalizeForMatch('٢٠٢٥')).toBe('2025');
  });

  it('detects language by script share', () => {
    expect(detectLanguage('هذا نص عربي طويل بما يكفي لاكتشاف اللغة بدقة')).toBe('ar');
    expect(detectLanguage('This is an English paragraph that is long enough.')).toBe('en');
  });

  it('builds an OR keyword query without stop words, stripping the Arabic article', () => {
    const q = toKeywordQuery('ما هي ممارسات العمل الآمنة في الدعم الفني؟');
    expect(q.split(' or ')).toEqual(expect.arrayContaining(['ممارسات', 'عمل', 'امنه', 'دعم', 'فني']));
    expect(q).not.toMatch(/\bفي\b/);
  });

  it('counts Arabic and English words', () => {
    expect(wordCount('النص العربي and English words')).toBe(5);
  });

  it('repairs already-corrupted text only when the corruption signature dominates', () => {
    const corrupted = 'المواقع اإللكترونية مع اآلخرين واألساسية لالستخدام في األعمال';
    expect(detectReversedLigatureCorruption(corrupted)).toBe(true);
    expect(repairReversedLigatureText('اإللكترونية اآلخرين لالستخدام')).toBe('الإلكترونية الآخرين للاستخدام');
    const clean = 'المواقع الإلكترونية مع الآخرين خلال الأعمال الأساسية';
    expect(detectReversedLigatureCorruption(clean)).toBe(false);
  });
});
