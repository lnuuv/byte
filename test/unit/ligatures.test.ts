import { describe, expect, it } from 'vitest';
import { fixToUnicodeCMap } from '../../src/server/documents/pdfLigatures';

describe('fixToUnicodeCMap (exact lam-alef repair)', () => {
  it('pre-reverses lam-alef destinations in bfchar entries only', () => {
    const cmap = '2 beginbfchar\n<03F7> <06440623>\n<0010> <0627>\nendbfchar';
    const out = fixToUnicodeCMap(cmap)!;
    expect(out.fixed).toBe(1);
    expect(out.cmap).toContain('<03F7> <06230644>');
    expect(out.cmap).toContain('<0010> <0627>'); // untouched
  });

  it('expands incrementing bfrange entries so neighbours are not corrupted', () => {
    // 03F6 → لآ, 03F7 → لأ (the destination's last unit increments).
    const cmap = 'begincmap\n1 beginbfrange\n<03F6> <03F7> <06440622>\nendbfrange\nendcmap';
    const out = fixToUnicodeCMap(cmap)!;
    expect(out.fixed).toBe(2);
    expect(out.cmap).toContain('<03F6> <06220644>');
    expect(out.cmap).toContain('<03F7> <06230644>');
    expect(out.cmap).not.toMatch(/beginbfrange\s*\n<03F6>/);
  });

  it('handles array-form bfrange destinations', () => {
    const cmap = 'begincmap\n1 beginbfrange\n<03F9> <03FC> [<06440625> <06440625> <06440627> <06440627>]\nendbfrange\nendcmap';
    const out = fixToUnicodeCMap(cmap)!;
    expect(out.fixed).toBe(4);
    expect(out.cmap).toContain('<03F9> <06250644>');
    expect(out.cmap).toContain('<03FC> <06270644>');
  });

  it('returns null when no lam-alef mapping exists', () => {
    expect(fixToUnicodeCMap('1 beginbfchar\n<0001> <0644>\nendbfchar')).toBeNull();
    expect(fixToUnicodeCMap('1 beginbfrange\n<0001> <0003> <0041>\nendbfrange')).toBeNull();
  });
});
