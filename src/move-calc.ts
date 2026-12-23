// Arithmetic for the Next move room. Pure: no DOM, no storage, no fetch.

export type Level = 1 | 2 | 3;
export interface Range { min: number; max: number }

/** Where a salary sits in a range: 0 at the bottom, 1 at the top, outside that when it is outside. */
export const placeIn = (pay: number, r: Range): number => (pay - r.min) / (r.max - r.min);

/** The words for it. A quarter is counted from the bottom. */
export function placeWords(pay: number, r: Range): string {
  const at = placeIn(pay, r);
  if (at < 0) return 'below the bottom of the range';
  if (at > 1) return 'above the top of the range';
  return `in the ${['bottom', 'second', 'third', 'top'][Math.min(3, Math.floor(at * 4))]} quarter of the range`;
}

/** Of posts filed as £5,000 bands: how many are certainly paid less, how many
 *  certainly more, and how many are in a band the salary falls inside. */
export function against(pay: number, bands: { floor: number; ceil: number }[]) {
  let below = 0, same = 0, above = 0;
  for (const b of bands) { if (b.ceil < pay) below++; else if (b.floor > pay) above++; else same++; }
  return { below, same, above, n: bands.length };
}

/** Starting pay on promotion inside the civil service: up to 10% more, or the
 *  bottom of the new range if that is higher. */
export const onPromotion = (pay: number, next: Range): number => Math.max(next.min, Math.round(pay * 1.1));

export interface Step { level: number; threshold: number; below: number[]; above: number[] }

/** What a year's performance progression adds at `pay`. It stops at the top of the range. */
export function step(pay: number, range: Range, s: Step): { lo: number; hi: number } {
  const room = Math.max(0, range.max - pay), by = pay <= s.threshold ? s.below : s.above;
  return { lo: Math.min(room, by[0]), hi: Math.min(room, by[by.length - 1]) };
}

export function stepWords(pay: number, range: Range | undefined, s: Step | undefined, gbp: (n: number) => string): string | null {
  if (!range || !s || pay < range.min) return null;
  const { lo, hi } = step(pay, range, s);
  if (hi <= 0) return 'Staying adds no progression pay at the top of the range or above it.';
  return `Staying adds ${lo === hi ? gbp(hi) : `${gbp(lo)} to ${gbp(hi)}`} of progression a year, by rating, on top of the yearly award. It is reviewed every year.`;
}

export interface Package { base: number; bonus: number; pension: number; extra: number; total: number }

/** A civil service job in money: base, any bonus in pounds, and the employer's pension at `pensionPct`. */
export function inside(base: number, bonus: number, pensionPct: number): Package {
  const pension = base * (pensionPct / 100);
  return { base, bonus, pension, extra: 0, total: base + bonus + pension };
}
/** An outside offer: bonus and pension as shares of base, plus anything else a year (shares, car). */
export function outside(base: number, bonusPct: number, pensionPct: number, extra: number): Package {
  const bonus = base * (bonusPct / 100), pension = base * (pensionPct / 100);
  return { base, bonus, pension, extra, total: base + bonus + pension + extra };
}
/** The outside base that comes to the same total, given the offer's other terms. Never below zero. */
export const breakEven = (target: number, bonusPct: number, pensionPct: number, extra: number): number =>
  Math.max(0, (target - extra) / (1 + (bonusPct + pensionPct) / 100));

const pad = (n: number) => String(n).padStart(2, '0');
/** Months added to a "YYYY-MM". */
export function addMonths(ym: string, months: number): string {
  const [y, m] = ym.split('-').map(Number), at = y * 12 + (m - 1) + months;
  return `${Math.floor(at / 12)}-${pad((at % 12) + 1)}`;
}
export const isMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
export const monthsBetween = (a: string, b: string): number => {
  const [ay, am] = a.split('-').map(Number), [by, bm] = b.split('-').map(Number);
  return (by - ay) * 12 + (bm - am);
};

/** If you start looking in `from`: when an offer would come and when the job would start. */
export function searchPlan(from: string, weeks: [number, number], noticeMonths: number) {
  const m = weeks.map((w) => Math.round(w / 4.345));
  return { offer: [addMonths(from, m[0]), addMonths(from, m[1])] as const, start: [addMonths(from, m[0] + noticeMonths), addMonths(from, m[1] + noticeMonths)] as const };
}

/** How much faster one title's adverts grew than the whole market's. */
export function demand(now: number | null, before: number | null): number | null {
  return now == null || !before ? null : now / before;
}
