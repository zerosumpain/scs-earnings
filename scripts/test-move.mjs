#!/usr/bin/env node
// Next move arithmetic, and the shape of the curated market file.
import { readFileSync } from 'node:fs';
import {
  placeIn, placeWords, against, onPromotion, inside, outside, breakEven, addMonths, monthsBetween, searchPlan, demand, isMonth, step, stepWords } from '../src/move-calc.ts';

let failed = 0, n = 0;
const eq = (name, got, want) => {
  n++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failed++; console.error(`  FAIL ${name}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`); }
};
const R2 = { min: 105000, max: 162500 }, R3 = { min: 135000, max: 208100 };

eq('the bottom of a range is 0', placeIn(105000, R2), 0);
eq('the top of a range is 1', placeIn(162500, R2), 1);
eq('the bottom is in the bottom quarter', placeWords(105000, R2), 'in the bottom quarter of the range');
eq('the top is in the top quarter', placeWords(162500, R2), 'in the top quarter of the range');
eq('under the minimum is said', placeWords(104999, R2), 'below the bottom of the range');
eq('over the maximum is said', placeWords(170000, R2), 'above the top of the range');

const bands = [{ floor: 105000, ceil: 109999 }, { floor: 120000, ceil: 124999 }, { floor: 160000, ceil: 164999 }];
eq('a salary inside a band is neither above nor below it', against(122000, bands), { below: 1, same: 1, above: 1, n: 3 });
eq('no bands is no answer, not a crash', against(1, []), { below: 0, same: 0, above: 0, n: 0 });

eq('promotion gives the minimum when 10% falls short', onPromotion(110000, R3), 135000);
eq('promotion gives 10% when that is more', onPromotion(130000, R3), 143000);

eq('inside adds pension on base only', inside(100000, 5000, 28.97), { base: 100000, bonus: 5000, pension: 28970, extra: 0, total: 133970 });
eq('outside adds each part', outside(100000, 20, 10, 5000), { base: 100000, bonus: 20000, pension: 10000, extra: 5000, total: 135000 });
{
  const target = inside(120000, 0, 28.97).total, base = breakEven(target, 15, 8, 6000);
  eq('break-even gives back the same total', Math.round(outside(base, 15, 8, 6000).total), Math.round(target));
}
eq('break-even never goes below zero', breakEven(1000, 0, 0, 50000), 0);

eq('months carry over a year', addMonths('2026-11', 3), '2027-02');
eq('December stays December', addMonths('2026-12', 12), '2027-12');
eq('months between', monthsBetween('2024-05', '2027-01'), 32);
eq('a search takes weeks, then notice', searchPlan('2027-01', [10, 14], 3), { offer: ['2027-03', '2027-04'], start: ['2027-06', '2027-07'] });
eq('no earlier count is no ratio', demand(10, 0), null);
eq('a month is checked', [isMonth('2027-13'), isMonth('2027-09'), isMonth(null)], [false, true, false]);

// ---- progression: smaller in the top quarter, nothing at the top
const s2 = { level: 2, threshold: 148125, below: [1500, 2500, 3500], above: [1250, 2000, 2750] }, r2 = { min: 105000, max: 162500 };
eq('below the line', step(140000, r2, s2), { lo: 1500, hi: 3500 });
eq('on the line counts as below', step(148125, r2, s2), { lo: 1500, hi: 3500 });
eq('above the line', step(150000, r2, s2), { lo: 1250, hi: 2750 });
eq('it stops at the top', step(160500, r2, s2), { lo: 1250, hi: 2000 });
eq('nothing at the top', step(162500, r2, s2), { lo: 0, hi: 0 });
eq('nothing above it either', step(170000, r2, s2), { lo: 0, hi: 0 });
eq('no claim below the range', stepWords(90000, r2, s2, String), null);

// ---- the curated file: every figure must lead back to a source
const m = JSON.parse(readFileSync(new URL('../public/data/market.json', import.meta.url), 'utf8'));
const cited = [];
(function walk(o) {
  if (Array.isArray(o)) return o.forEach(walk);
  if (o && typeof o === 'object') { if (o.src) cited.push(o.src); if (o.src2) cited.push(o.src2); Object.values(o).forEach(walk); }
})({ ...m, sources: null });
eq('every source cited is listed', cited.filter((id) => !m.sources[id]), []);
eq('every source listed is cited', Object.keys(m.sources).filter((id) => !cited.includes(id)), []);
eq('every source has a link and a date', Object.values(m.sources).filter((s) => !/^https:\/\//.test(s.url) || !s.date).length, 0);
for (const r of [...m.outside, ...m.nextdoor, ...m.adverts]) {
  eq(`${r.role}, ${r.who ?? r.body}: low is not above high`, (r.lo ?? 0) <= r.hi, true);
  if (r.mid != null) { eq(`${r.role}: the middle is inside the range`, r.mid >= r.lo && r.mid <= r.hi, true); eq(`${r.role}: the middle says what it is`, ['median', 'average'].includes(r.midIs), true); }
}
for (const b of m.progression.bands) eq(`progression at SCS${b.level} falls above the line`, b.below.every((v, i) => v > b.above[i]), true);
eq('survey rows rest on 30 people or more', m.package.people >= 30, true);

// ---- insights: built from the files beside it, and whole
const ins = JSON.parse(readFileSync(new URL('../public/data/insights.json', import.meta.url), 'utf8'));
eq('the cover counts add up', ins.pay.counts.reduce((a, b) => a + b, 0) + ins.pay.under + ins.pay.over, ins.pay.n);
for (const [grade, g] of Object.entries(ins.rungs)) eq(`${grade}: digital posts listed match the count`, ins.posts.filter((p) => `SCS${p[1]}` === grade).length, g.ddat);

if (failed) { console.error(`${failed} of ${n} failed`); process.exit(1); }
console.log(`next move: ${n} checks passed`);
