// Precomputed readings of the post records, for the pages that need every
// department at once: public/data/insights.json.
//
//   node scripts/insights.mjs            # write it
//   node scripts/insights.mjs --check    # exit 1 if the file is out of date
//
// Why this exists: the cubes hold no job titles and no official pay range, so
// "where in its range does a digital director sit" can only be answered from
// the post shards. That is ~15 MB raw, which is no way to draw a front page.
// `npm run build` runs this first, so the monthly refresh (which rebuilds after
// every ingest) can never ship a page whose posters describe last month.
//
// No date-of-run goes in the file: an unchanged corpus must give an unchanged
// file, or the refresh would commit a diff every month that means nothing.
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DATA = path.join(ROOT, 'public', 'data');
const OUT = path.join(DATA, 'insights.json');

export const GRADES = ['SCS1', 'SCS2', 'SCS3', 'SCS4'];
/** A filing this much older than the newest in the corpus is not "now". */
export const CURRENT_MONTHS = 18;
/** Some departments file the whole pay range in place of a £5,000 band. That
 *  says what the grade can earn, not what the post does. */
export const WIDEST_BAND = 10_000;

export const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** A DDaT job: filed as one, or named as one, and not a policy post. "Director,
 *  Digital & Data Policy" writes policy about data; it does not run any. */
export const isDdatJob = (r) => r.ddat && !r.pol && !/not in post/i.test(r.title);

export const hasBand = (r) => r.disclosed && r.floor != null && r.ceil != null
  && r.ceil >= r.floor && r.ceil - r.floor <= WIDEST_BAND && r.status !== 'eliminated';

/** Which kind of DDaT job, read from the title and then the unit. */
export function kindOf(title, unit) {
  const read = (t) => {
    if (/cyber|information security|\bciso\b/i.test(t)) return 'cyber';
    if (/\bdata\b|analytic|\bcdo\b|insight|statistic/i.test(t) && !/digital,? (and )?data|data,? (and )?technology/i.test(t)) return 'data';
    if (/\bcto\b|technolog|architect|infrastructure|platform|\bict\b|\bit\b|hosting|network|engineering/i.test(t) && !/digital/i.test(t)) return 'technology';
    if (/digital|product|service|\bcdio\b|\bcio\b|information officer/i.test(t)) return 'digital';
    return null;
  };
  return read(title) ?? read(unit ?? '') ?? 'other';
}

/** Where a band sits in its official range: quarter 0-3, by the band's middle. */
export function quarterOf(floor, ceil, min, max) {
  const t = ((floor + ceil) / 2 - min) / (max - min);
  return Math.max(0, Math.min(3, Math.floor(t * 4)));
}

/** The pay range in force on a filing's date. */
export function rangeAt(editions, date, grade) {
  const live = editions.filter((e) => e.effectiveFrom <= date).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  const b = live?.bands.find((x) => `SCS${x.band}` === grade);
  return b ? { min: b.min, max: b.max, payYear: live.payYear } : null;
}

function readRows(meta) {
  const rows = [];
  for (const o of meta.orgs) {
    if (o.tier !== 'A') continue;
    const file = path.join(DATA, 'posts', `${o.id}.json`);
    if (!existsSync(file)) continue;
    const s = JSON.parse(readFileSync(file, 'utf8')), d = s.data;
    const dict = (c, i) => { const v = d[c]?.[i]; return v == null || v < 0 ? null : s.dict[c]?.[v] ?? null; };
    for (let i = 0; i < s.n; i++) {
      rows.push({
        org: o.id, date: meta.dates[d.date[i]] ?? '', title: dict('title', i) ?? '', unit: dict('unit', i),
        grade: (meta.grades[d.band[i]] ?? '').slice(0, 4), ddat: d.ddat[i] === 1, pol: d.pol[i] === 1,
        status: meta.statuses[d.status[i]] ?? 'blank', disclosed: d.disclosed[i] === 1,
        floor: d.floor[i] ?? null, ceil: d.ceil[i] ?? null,
      });
    }
  }
  return rows;
}

export function build() {
  const meta = JSON.parse(readFileSync(path.join(DATA, 'meta.json'), 'utf8'));
  const bench = JSON.parse(readFileSync(path.join(DATA, 'benchmarks.json'), 'utf8'));
  const editions = bench.scsPayBands.parsed.filter((p) => p.live).map((p) => p.live);
  const rows = readRows(meta).filter((r) => GRADES.includes(r.grade) && r.status !== 'eliminated');

  // ---- year by year: each body's last filing of the year
  const lastOfYear = new Map(), latest = new Map();
  for (const r of rows) {
    const k = `${r.org}|${r.date.slice(0, 4)}`;
    if (r.date > (lastOfYear.get(k) ?? '')) lastOfYear.set(k, r.date);
    if (r.date > (latest.get(r.org) ?? '')) latest.set(r.org, r.date);
  }
  const edge = (list) => ({ lo: median(list.map((r) => r.floor)), hi: median(list.map((r) => r.ceil)), n: list.length });
  const years = [...new Set(rows.map((r) => r.date.slice(0, 4)))].sort();
  const premium = [];
  for (const y of years) for (const grade of ['SCS1', 'SCS2', 'SCS3']) {
    const at = rows.filter((r) => r.grade === grade && r.date.slice(0, 4) === y && lastOfYear.get(`${r.org}|${y}`) === r.date && hasBand(r));
    const d = at.filter(isDdatJob), o = at.filter((r) => !isDdatJob(r));
    premium.push({ year: Number(y), grade, ddat: edge(d), other: edge(o) });
  }

  // ---- now: each live department's latest filing
  const newest = meta.dates[meta.dates.length - 1];
  const cut = new Date(newest); cut.setUTCMonth(cut.getUTCMonth() - CURRENT_MONTHS);
  const cutoff = cut.toISOString().slice(0, 10);
  const liveOrgs = new Set(meta.orgs.filter((o) => o.tier === 'A' && !o.validTo && (latest.get(o.id) ?? '') >= cutoff).map((o) => o.id));
  const now = rows.filter((r) => liveOrgs.has(r.org) && r.date === latest.get(r.org));

  const rungs = {}, position = {};
  for (const grade of GRADES) {
    const at = now.filter((r) => r.grade === grade);
    rungs[grade] = { posts: at.length, ddat: at.filter(isDdatJob).length };
    const place = (list) => {
      const out = { n: 0, q: [0, 0, 0, 0], above: 0, below: 0 };
      for (const r of list) {
        const range = rangeAt(editions, r.date, grade);
        if (!range || !hasBand(r)) continue;
        out.n++; out.q[quarterOf(r.floor, r.ceil, range.min, range.max)]++;
        if (r.floor > range.max) out.above++;
        if (r.ceil < range.min) out.below++;
      }
      return out;
    };
    if (grade !== 'SCS4') position[grade] = { ddat: place(at.filter(isDdatJob)), other: place(at.filter((r) => !isDdatJob(r))) };
  }

  // ---- how many posts are paid what: one bar per £5,000 step of the floor
  const paid = now.filter(hasBand), from = 75_000, step = 5_000, bars = 30;
  const counts = new Array(bars).fill(0);
  let under = 0, over = 0;
  for (const r of paid) {
    const i = Math.floor((r.floor - from) / step);
    if (i < 0) under++; else if (i >= bars) over++; else counts[i]++;
  }

  const orgs = [...liveOrgs].sort();
  const posts = now.filter(isDdatJob)
    .sort((a, b) => b.grade.localeCompare(a.grade) || (b.floor ?? -1) - (a.floor ?? -1) || a.org.localeCompare(b.org) || a.title.localeCompare(b.title))
    .map((r) => [orgs.indexOf(r.org), Number(r.grade[3]), r.title, r.unit && r.unit !== r.title ? r.unit : '', hasBand(r) ? r.floor : null, hasBand(r) ? r.ceil : null, kindOf(r.title, r.unit)]);

  return {
    schema: 1,
    asOf: newest, cutoff,
    rule: 'A DDaT job is a post filed under the Digital, Data and Technology profession, or whose title names that work, and which is not a policy post.',
    notes: [
      `"Now" is each live department's latest filing, if it is no more than ${CURRENT_MONTHS} months older than the newest one.`,
      `A band wider than £${WIDEST_BAND.toLocaleString('en-GB')} is the whole pay range filed in place of a post's pay, and is counted as a post but not as pay.`,
      'Position is measured against the official range in force on the filing date. Departments pay the April award months later and backdate it, so a filing from the spring or summer can sit below the new minimum.',
    ],
    orgs: orgs.map((id) => [id, meta.orgs.find((o) => o.id === id).name, latest.get(id)]),
    cols: ['org', 'grade', 'title', 'unit', 'floor', 'ceil', 'kind'],
    pay: { from, step, counts, under, over, n: paid.length, posts: now.length },
    premium, rungs, position, posts,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const text = JSON.stringify(build());
  if (process.argv.includes('--check')) {
    const same = existsSync(OUT) && readFileSync(OUT, 'utf8') === text;
    console.log(`insights: ${same ? 'up to date' : 'OUT OF DATE — run node scripts/insights.mjs'}`);
    process.exit(same ? 0 : 1);
  }
  writeFileSync(OUT, text);
  const j = JSON.parse(text);
  console.log(`insights: ${j.posts.length} DDaT posts now in ${j.orgs.length} departments, ${j.premium.length} year-by-grade medians, as of ${j.asOf}`);
}
