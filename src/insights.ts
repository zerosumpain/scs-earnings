// insights.json — readings of the post records that need every department at
// once, worked out at build time by scripts/insights.mjs.
import { fetchJson } from './data';

export type Grade = 'SCS1' | 'SCS2' | 'SCS3' | 'SCS4';
export type Kind = 'data' | 'digital' | 'technology' | 'cyber' | 'other';
export interface Edge { lo: number | null; hi: number | null; n: number }
export interface Place { n: number; q: [number, number, number, number]; above: number; below: number }

export interface Insights {
  schema: number; asOf: string; cutoff: string; rule: string; notes: string[];
  /** [id, name, date of the filing read] */
  orgs: [string, string, string][];
  pay: { from: number; step: number; counts: number[]; under: number; over: number; n: number; posts: number };
  premium: { year: number; grade: Grade; ddat: Edge; other: Edge }[];
  rungs: Record<Grade, { posts: number; ddat: number }>;
  position: Record<string, { ddat: Place; other: Place }>;
  /** [org, grade number, title, unit, floor, ceiling, kind] */
  posts: [number, number, string, string, number | null, number | null, Kind][];
}

export const loadInsights = (base = './data/') => fetchJson<Insights>(base + 'insights.json');

/** Fewer published bands than this and a year's median is not drawn. */
export const PREMIUM_FLOOR = 15;

/** The DDaT gap at a grade, year by year: lower edges, DDaT less everyone else. */
export function gapSeries(ins: Insights, grade: Grade) {
  return ins.premium
    .filter((p) => p.grade === grade && p.ddat.n >= PREMIUM_FLOOR && p.other.n >= PREMIUM_FLOOR && p.ddat.lo != null && p.other.lo != null)
    .map((p) => ({ year: p.year, ddat: p.ddat.lo as number, other: p.other.lo as number, gap: (p.ddat.lo as number) - (p.other.lo as number), n: p.ddat.n }));
}

/** Whole numbers that add to 100, so a hundred squares are a hundred squares. */
export function hundred(parts: number[]): number[] {
  const total = parts.reduce((a, b) => a + b, 0);
  if (!total) return parts.map(() => 0);
  const raw = parts.map((p) => (p / total) * 100), out = raw.map(Math.floor);
  const order = raw.map((v, i) => [v - out[i], i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0, left = 100 - out.reduce((a, b) => a + b, 0); k < left; k++) out[order[k][1]]++;
  return out;
}
