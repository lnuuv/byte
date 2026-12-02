import type { CriterionStatus } from './types';

/**
 * Indicative unit grade using the usual BTEC rule (each grade requires all criteria at and below
 * it). Returns null while any criterion is unassessed or still needs teacher review. This is a
 * suggestion only; the teacher records the final grade.
 */
export function indicativeGrade(criteria: Array<{ band: string; result: { final_status: CriterionStatus } | null }>): 'U' | 'P' | 'M' | 'D' | null {
  if (!criteria.length || criteria.some((c) => !c.result || c.result.final_status === 'needs_review')) return null;
  const all = (band: string) => criteria.filter((c) => c.band === band).every((c) => c.result!.final_status === 'achieved');
  if (!all('pass')) return 'U';
  if (!all('merit')) return 'P';
  return all('distinction') ? 'D' : 'M';
}
