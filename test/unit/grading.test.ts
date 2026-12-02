import { describe, expect, it } from 'vitest';
import { indicativeGrade } from '../../src/client/lib/grading';

const c = (band: string, s: 'achieved' | 'not_achieved' | 'needs_review' | null) => ({ band, result: s ? { final_status: s } : null });

describe('indicative grade (usual BTEC rule)', () => {
  it('requires all criteria at and below a grade', () => {
    expect(indicativeGrade([c('pass', 'achieved'), c('pass', 'achieved'), c('merit', 'achieved'), c('distinction', 'achieved')])).toBe('D');
    expect(indicativeGrade([c('pass', 'achieved'), c('merit', 'achieved'), c('distinction', 'not_achieved')])).toBe('M');
    expect(indicativeGrade([c('pass', 'achieved'), c('merit', 'not_achieved'), c('distinction', 'achieved')])).toBe('P');
    expect(indicativeGrade([c('pass', 'not_achieved'), c('merit', 'achieved')])).toBe('U');
  });
  it('gives no grade while anything is unassessed or awaiting teacher review', () => {
    expect(indicativeGrade([c('pass', 'achieved'), c('merit', 'needs_review')])).toBeNull();
    expect(indicativeGrade([c('pass', null)])).toBeNull();
    expect(indicativeGrade([])).toBeNull();
  });
});
