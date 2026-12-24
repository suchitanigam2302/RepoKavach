export interface Counts { critical: number; high: number; medium: number; low: number }

export function countSeverities(items: { severity: string }[]): Counts {
  const counts: Counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const { severity } of items) counts[severity as keyof Counts]++;
  return counts;
}

/** 100 minus weighted findings, never below 0. */
export const scoreOf = (c: Counts) => Math.max(0, 100 - 25 * c.critical - 10 * c.high - 3 * c.medium - c.low);
