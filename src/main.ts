// Senior Civil Service pay — an explorer over every published senior
// organogram since 2010.
//
// Six views behind one tab strip: Overview (headline figures and the charts
// that carry the corpus), Explore (one chart, every control), Compare (league
// tables and external comparators), Similar roles, Posts (the post-level
// record) and Data & method. Every view reads the same global filter state.
//
// Three rules that are enforced here rather than hoped for:
//   1. Categorical hues are capped at MAX_CATEGORICAL and everything else is
//      merged into ONE labelled "Other". Seven adjacent ghost-grey bands with
//      seven identical swatches is not a legend, it is a shrug.
//   2. Every chart offers its table twin, from the shared card() helper.
//   3. No pay figure is ever a single number. Banded measures come back as
//      bounds and are drawn and printed as bounds.

import './style.css';
import './grounds.css';
import './static-bar.css';
import './studio.css';
import {
  loadData, ensureFor, series, countAbove, periodIndex, isBandedMeasure,
  lastPopulatedIdx, firstPopulatedIdx, pctChange, N_FLOOR, loadChangelog,
  loadHighEarners, loadSsrbGap, NON_SCS_GRADES,
  type SsrbGap,
  type DataSet, type Filter, type Measure, type Dimension, type SeriesResult,
  type SeriesGroup, type ChangelogEntry, type Grain, type HighEarners, type Tier,
} from './data';
import {
  lineChart, barChart, stackedArea, fanChart, legend, seriesTable,
  matrixTable, colorFor, ordinalColor, MAX_CATEGORICAL, OTHER_COLOR, INK2,
  type Series, type ChartHandle, type LegendItem,
} from './charts';
import {
  gbp, gbpRounded, num, pct, share, shareRough, band, pctBand, dateLabel,
  roundedBand, countRange, measureFormat, measureLabel, measureUnit,
} from './format';
import { h, clear, append, esc, rich } from './dom';
import { type AppState, type Basis, type Ground, GROUNDS, defaultState, decodeState, encodeState, readHash, writeHash } from './state';
import { type Insights, loadInsights } from './insights';
import { viewWall, type WallFacts } from './wall';
import { viewMove } from './move';
import { keptViews, keepView, dropView } from './kept';
import { posterBlob, download } from './poster-export';
import { stateToFilter, pmPayEntry, pmPayFor, PM_PAY_SOURCE, PM_PAY_VERIFIED_TO } from './query';
import {
  loadPosts, groupPosts, searchPosts, structureSeriesDetailed, orgTree,
  type PostRow, type PostGroup, type PostSort, type OrgNode,
} from './posts';
import {
  parseQuery, matchPost, payStats, dropSuperseded, bandHistory, lastBand, JOB_FAMILIES, rowSeries, ROW_MEASURES,
  type JobFamily, type RowMeasure, type CarriedBand, type MatchBasis, type MatchResult, type PayRow, type PayStats,
} from './roles';
import {
  loadBenchmarks, scsPayBands, ssrbMarketComparison, type Benchmarks,
} from './benchmarks';
import {
  study, type Figure as StudyFigure,
} from './study';

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------

/**
 * The study's own opening view, over the top of `defaultState()`.
 *
 * Two deliberate departures from the data layer's defaults, both of them about
 * what the reader meets first rather than about what the layer can compute.
 *
 *   dimension: 'none' — the instrument used to open on median pay BY
 *     ORGANISATION at quarter grain. Per-organisation medians at that grain are
 *     genuinely sparse: most bodies file once or twice a year, so the shopfront
 *     chart was a field of disconnected fragments. It opens on the total fan,
 *     which is a trend, and the reader breaks it down from there.
 *   grain: 'year' — filing cadence went from twice-yearly to near-monthly in
 *     2022. At quarter grain that makes the right-hand half of every series
 *     denser than the left, which reads as volatility and is publication
 *     frequency. A year holds one filing per body at both ends of the series.
 *
 */
const BASELINE = { dimension: 'none' as Dimension, grain: 'year' as Grain };

let ds: DataSet;
let state: AppState = { ...defaultState(), ...BASELINE };
let facts: Record<string, string> = {};
let renderToken = 0;

/**
 * How the capped chart chooses its four hues.
 *
 * buildDisplay ranked by the LAST VALUE, so on a pay measure the four hued
 * groups were the four highest-PAID and DWP, HMRC and MOD — the three largest
 * bodies in the corpus — sat inside "Other". Defensible for a pay study and
 * surprising for everyone else, because a reader meeting a breakdown assumes
 * it is a breakdown of the population. It is now a stated choice, defaulting
 * to size.
 */
type RankBy = 'size' | 'pay';
let rankBy: RankBy = 'size';

/** Series hidden by a legend toggle on the instrument. */
const hiddenSeries = new Set<string>();
/** Readings that need every department at once; loaded with the wall. */
let insights: Insights | null = null;
/** Official ranges and market comparators; loaded with the wall and Next move. */
let bench: Benchmarks | null = null;
/** Which groups of the studio's panel are open. It survives a re-render. */
const openGroups = new Set<string>(['kept', 'start', 'what', 'split', 'who']);
/** Organisation whose shard beat 05 decomposes. */
let agencyOrg: string | null = null;

// ---------------------------------------------------------------------------
// Facts — every {token} the study copy can interpolate.
//
// Nothing in study.ts hard-codes a corpus number. They are resolved here from
// the loaded meta.json, so a sentence cannot drift away from the chart next to
// it after an ingest.
// ---------------------------------------------------------------------------

function computeFacts(): Record<string, string> {
  const s = ds.meta.stats;
  const pi = periodIndex(ds, state.grain);
  const withheldShare = s.headcount > 0 ? s.withheld / s.headcount : null;
  const failRate = s.filesOk + s.filesFail > 0 ? s.filesFail / (s.filesOk + s.filesFail) : null;

  // Disclosure spread across the SCS grades at the most recent filing.
  let discLowGrade = 'the most junior SCS grade', discHighGrade = 'the most senior grades';
  let discLowRate = '—', discHighRate = '—';
  try {
    const res = series(ds, { tier: 'A', scsOnly: true, constantScope: false, grain: state.grain }, 'disclosureRate', 'grade');
    const li = lastPopulatedIdx(res);
    if (li >= 0) {
      const rows = res.groups
        .map((g) => ({ label: g.label, v: g.values[li], hc: g.headcount[li] }))
        .filter((r) => r.v != null && r.hc >= N_FLOOR)
        .sort((a, b) => (a.v as number) - (b.v as number));
      if (rows.length >= 2) {
        discLowGrade = rows[0].label; discLowRate = shareRough(rows[0].v);
        const top = rows[rows.length - 1];
        discHighGrade = top.label; discHighRate = shareRough(top.v);
      }
    }
  } catch { /* core cube only — this cannot throw, but never break the page for a fact */ }

  return {
    orgs: num(s.orgs),
    orgsA: num(ds.meta.orgs.filter((o) => o.tier === 'A').length),
    orgsB: num(ds.meta.orgs.filter((o) => o.tier === 'B').length),
    snapshots: num(s.snapshots),
    files: num(s.files),
    posts: num(s.posts),
    headcount: num(s.headcount),
    disclosed: num(s.disclosed),
    withheld: num(s.withheld),
    openBand: num(s.openBand),
    eliminated: num(s.eliminated),
    vacant: num(s.vacant),
    disclosureRate: share(s.disclosureRate),
    withheldRate: share(withheldShare),
    withheldShare: withheldShare == null ? '—' : `${shareRough(withheldShare)} (${num(s.withheld)} of ${num(s.headcount)})`,
    dateFrom: dateLabel(s.dateRange[0]),
    dateTo: dateLabel(s.dateRange[1]),
    yearFrom: s.dateRange[0].slice(0, 4),
    yearTo: s.dateRange[1].slice(0, 4),
    dates: num(s.dates),
    filesOk: num(s.filesOk),
    filesFail: num(s.filesFail),
    failRate: failRate == null ? '—' : shareRough(failRate),
    undated: num(s.undatedSkipped),
    rejectedSiblings: num(s.rejectedSiblings),
    droppedSnapshots: num(pi.droppedSnapshots.length),
    generated: ds.meta.generated.slice(0, 10),
    cpihSource: ds.meta.cpih.source,
    binWidth: gbp(ds.binWidth),
    discLowGrade, discLowRate, discHighGrade, discHighRate,
  };
}

/** Resolve {tokens} in study copy. An unknown token is left visible, not blanked. */
function fill(text: string): string {
  return text.replace(/\{(\w+)\}/g, (whole, key) => facts[key] ?? whole);
}

// ---------------------------------------------------------------------------
// Filters and series
// ---------------------------------------------------------------------------

/**
 * Constant scope needs a period range, or it is a lever that can only fail.
 *
 * Over the full 2010-2026 span NO organisation filed in every period at any
 * grain — 2020 is missing for almost everyone — so `constantScope: true` on
 * the whole range correctly returns nothing. Rather than ask the reader to
 * guess a window, derive the widest one in which a constant scope actually
 * exists: the longest run of consecutive periods any scoped body filed
 * without a gap. The window is then printed on the limits strip, so the
 * narrowing is a stated fact rather than a silent re-base.
 */
const scopeWindowCache = new Map<string, [number, number] | null>();

function constantScopeWindow(f: Filter): [number, number] | null {
  const grain = f.grain ?? BASELINE.grain;
  const orgs = f.orgs && f.orgs.size ? [...f.orgs].sort((a, b) => a - b) : null;
  const key = `${grain}|${f.tier ?? 'A'}|${orgs ? orgs.join(',') : '*'}`;
  const hit = scopeWindowCache.get(key);
  if (hit !== undefined) return hit;

  const pi = periodIndex(ds, grain);
  const nP = pi.periods.length;
  const cand: number[] = [];
  ds.meta.orgs.forEach((o, oi) => {
    if ((f.tier ?? 'A') !== 'AB' && o.tier !== 'A') return;
    if (orgs && !orgs.includes(oi)) return;
    cand.push(oi);
  });

  // Maximise bodies x periods rather than raw length: a five-year window
  // covering one department is a worse constant scope than a three-year one
  // covering six.
  let best: [number, number] | null = null;
  let bestScore = 0;
  for (let a = 0; a < nP; a++) {
    let alive = cand.filter((oi) => pi.chosen[oi][a] >= 0);
    for (let b = a; b < nP && alive.length; b++) {
      if (b > a) alive = alive.filter((oi) => pi.chosen[oi][b] >= 0);
      if (!alive.length) break;
      const score = alive.length * (b - a + 1);
      if (score > bestScore) { bestScore = score; best = [a, b]; }
    }
  }
  scopeWindowCache.set(key, best);
  return best;
}

function toFilter(extra: Partial<Filter> = {}): Filter {
  const f = stateToFilter(state, extra);
  // Only where constant scope actually applies: a beat figure that opted out
  // with `constantScope: false` must keep the full range.
  if (f.constantScope === true && !f.periodRange) {
    const win = constantScopeWindow(f);
    if (win) f.periodRange = win;
  }
  return f;
}

function update(partial: Partial<AppState>): void {
  state = { ...state, ...partial };
  writeHash(state);
  render();
}

function go(slug: string): void {
  hiddenSeries.clear();
  update({ tab: slug });
  window.scrollTo({ top: 0, behavior: 'auto' });
}

const toggleIn = (arr: number[], v: number): number[] => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

const OTHER_NOUN: Partial<Record<Dimension, string>> = {
  department: 'organisations', organisation: 'organisations', profession: 'professions',
  grade: 'grades', ddatPolicy: 'role types', family: 'families',
};

const values = (g: SeriesGroup, banded: boolean): (number | null)[] => (banded ? g.lo : g.values);
const lastOf = (a: (number | null)[]): number | null => { for (let i = a.length - 1; i >= 0; i--) if (a[i] != null) return a[i]; return null; };
/** The most recent period in which this group actually had posts. */
const latestHeadcount = (g: SeriesGroup): number => {
  for (let i = g.headcount.length - 1; i >= 0; i--) if (g.headcount[i] > 0) return g.headcount[i];
  return 0;
};

function splitKey(key: string): { base: string; tier: string | null } {
  const i = key.lastIndexOf('|');
  if (i > 0) {
    const t = key.slice(i + 1);
    if (t === 'A' || t === 'B') return { base: key.slice(0, i), tier: t };
  }
  return { base: key, tier: null };
}

/**
 * A filter restricted to a set of group keys, so the "Other" bucket can be
 * RE-QUERIED rather than summed. Summing is wrong for every banded measure —
 * you cannot add two medians — so the rest of the ranking is asked for as its
 * own aggregate, on the same basis as the groups above it.
 *
 * Returns null when the rest cannot be expressed as a filter (mixed tiers),
 * in which case the caller omits the bucket and says so rather than drawing a
 * number it cannot stand behind.
 */
function restrictFilter(base: Filter, dimension: Dimension, keys: string[], constantScope: boolean): Filter | null {
  const parts = keys.map(splitKey);
  const tiers = new Set(parts.map((p) => p.tier).filter(Boolean));
  if (tiers.size > 1) return null;
  const f: Filter = { ...base, constantScope };
  if (tiers.size === 1) f.tier = tiers.has('B') ? 'AB' : 'A';
  const bases = parts.map((p) => p.base);

  switch (dimension) {
    case 'department': case 'organisation': {
      const idx = bases.map((id) => ds.orgIdx.get(id)).filter((i): i is number => i != null);
      if (!idx.length) return null;
      f.orgs = new Set(idx); f.depts = f.orgs;
      return f;
    }
    case 'profession': {
      const idx = bases.map((k) => Number(k.slice(1))).filter((n) => Number.isFinite(n));
      if (!idx.length) return null;
      f.profs = new Set(idx);
      return f;
    }
    case 'grade': {
      const idx = bases.map((k) => Number(k.slice(1))).filter((n) => Number.isFinite(n));
      if (!idx.length) return null;
      f.grades = new Set(idx);
      return f;
    }
    case 'family': {
      const fams = new Set(bases.map((k) => k.slice(1)));
      const idx: number[] = [];
      ds.meta.orgs.forEach((o, i) => { if (fams.has(o.family)) idx.push(i); });
      if (!idx.length) return null;
      f.orgs = new Set(idx); f.depts = f.orgs;
      return f;
    }
    default:
      return null;
  }
}

/** A grade keeps its shade wherever it is drawn: junior light, senior dark. */
function gradeColor(label: string): string | null {
  const ladder = ds.meta.grades.filter((g) => /^SCS[1-4]\b/.test(g)).reverse();
  const at = ladder.indexOf(label);
  return at < 0 ? null : ordinalColor(at, ladder.length);
}

interface Display {
  drawn: Series[];
  /** every group, capped or not — the table twin and the ranked bar use this */
  all: SeriesGroup[];
  result: SeriesResult;
  banded: boolean;
  otherKeys: string[];
  omitted: string[];
  /** pay points not drawn because they rest on fewer than nFloor bands */
  thinPoints: number;
  /** a ranked dimension has no ranking choice to offer — the ladder is the order */
  ordinal: boolean;
}

/**
 * Rank, cap at four hues, merge the rest into one labelled "Other".
 *
 * The profession chart used to draw eleven and fifteen series: seven adjacent
 * bands in identical ghost grey with seven identical legend swatches. Four is
 * the number the palette validates for; the fifth slot is "Other", drawn in
 * the ghost ink, and the table twin still carries every group.
 */
function buildDisplay(result: SeriesResult, filter: Filter, dimension: Dimension, measure: Measure, allowOther = true): Display {
  const banded = isBandedMeasure(measure);
  const ordinal = dimension === 'grade';
  const groups = [...result.groups];

  // Beat 03 promises, in prose, that "below thirty posts the instrument stops
  // drawing a trend and says so". It did not: charts.ts takes one sampleSize
  // for the whole chart, so a group resting on four disclosed bands in one
  // quarter was drawn at full weight — and because the ranking reads the LAST
  // value, a single thin point could also set the y-domain and decide which
  // four groups get a hue. A pay point under the floor is now simply not
  // drawn, and the ranking reads the floored series. Counts are exempt: for a
  // census n IS the population.
  const floor = result.notes.nFloor ?? N_FLOOR;
  const mask = (g: SeriesGroup): (number | null)[] => {
    const v = values(g, banded);
    if (!banded) return v;
    return v.map((x, i) => (x == null || (g.n[i] ?? 0) >= floor ? x : null));
  };
  let thinPoints = 0;
  const drawable = (g: SeriesGroup): (number | null)[] => {
    const v = values(g, banded), m = mask(g);
    if (banded) for (let i = 0; i < v.length; i++) if (v[i] != null && m[i] == null) thinPoints += 1;
    return m;
  };

  if (ordinal) {
    // A grade ladder has an order of its own; ranking it by value would be a
    // category error. Senior first, and the ramp follows the ladder.
    groups.sort((a, b) => Number(splitKey(a.key).base.slice(1)) - Number(splitKey(b.key).base.slice(1)));
  } else if (rankBy === 'size') {
    // By SIZE: the most recent non-empty headcount, which is the population a
    // reader assumes a breakdown is a breakdown of. Headcount is carried on
    // every group whatever the measure, so the four hues do not jump about
    // when the measure lever moves.
    groups.sort((a, b) => latestHeadcount(b) - latestHeadcount(a));
  } else {
    groups.sort((a, b) => (lastOf(mask(b)) ?? -Infinity) - (lastOf(mask(a)) ?? -Infinity));
  }

  const top = groups.slice(0, MAX_CATEGORICAL);
  const rest = groups.slice(MAX_CATEGORICAL);
  const drawn: Series[] = top.map((g, i) => ({
    key: g.key,
    label: g.label,
    color: ordinal ? gradeColor(g.label) ?? colorFor(i, g.key) : colorFor(i, g.key),
    values: drawable(g),
  }));

  const omitted: string[] = [];
  const otherKeys = rest.map((g) => g.key);
  if (rest.length) {
    const rf = restrictFilter(filter, dimension, otherKeys, result.notes.constantScope);
    let merged: SeriesGroup | null = null;
    if (rf && allowOther) {
      try { merged = series(ds, rf, measure, 'none').groups[0] ?? null; } catch { merged = null; }
    }
    const names = rest.map((g) => g.label);
    // Name the residual after its dimension. "Professional group: Other" is a
    // real published value, so a pooled bucket also called "Other" put two
    // different meanings of the word in one legend.
    const noun = OTHER_NOUN[dimension] ?? 'groups';
    const label = rest.length <= 2
      ? `Other ${noun} (${rest.length}): ${names.join(', ')}`
      : `Other ${noun} (${rest.length})`;
    if (merged) {
      drawn.push({ key: '__other', label, color: OTHER_COLOR, values: drawable(merged) });
    } else {
      omitted.push(...names);
    }
  }

  return { drawn, all: groups, result, banded, otherKeys, omitted, thinPoints, ordinal };
}

/**
 * The ranking control: which four groups get a hue, and on what grounds.
 *
 * Rendered only where the cap actually bites. With four or fewer groups every
 * one of them is drawn and there is no decision to expose; on an ordinal
 * dimension the ladder IS the order and re-ranking it would be a category
 * error.
 */
function rankControl(disp: Display): HTMLElement | null {
  if (disp.ordinal || disp.all.length <= MAX_CATEGORICAL) return null;
  const opts: [RankBy, string][] = [['size', 'Largest'], ['pay', 'Highest on this measure']];
  return h('div', { class: 'fs-lens', role: 'group', 'aria-label': 'Which groups get a hue' }, [
    h('span', { class: 'label' }, ['Colours go to the:']),
    ...opts.map(([v, label]) => h('button', {
      class: 'chip' + (rankBy === v ? ' on' : ''), type: 'button', 'aria-pressed': String(rankBy === v),
      onClick: () => { rankBy = v; render(); },
    }, [label])),
  ]);
}

/**
 * What the control just did, in words.
 *
 * Kept OUT of the stage. The instrument is a fixed-height surface with
 * `overflow: hidden`, so three lines of explanation added to the stage push the
 * Table button off the bottom and get themselves clipped mid-sentence — the
 * exact defect the limits prose was moved into normal flow to escape. This
 * string goes to the notes block below the instrument, where nothing can cut it.
 */
function rankNote(disp: Display): string | null {
  if (disp.ordinal || disp.all.length <= MAX_CATEGORICAL) return null;
  const named = disp.drawn.filter((s) => s.key !== '__other').map((s) => s.label).join(', ');
  return rankBy === 'size'
    ? `Ranked by size: the four hued groups are the four largest at the latest filing — ${named}. `
      + 'Everything else is pooled into one labelled band, re-queried rather than summed, and every group is in the table.'
    : `Ranked by ${measureLabel(disp.result.notes.measure).toLowerCase()}: the four hued groups are the four highest, not the four largest — ${named}. `
      + 'The biggest bodies can sit inside the pooled band on this ranking; switch to Largest to see them.';
}

/**
 * Cut a result down to its period range.
 *
 * series() returns every period with nulls outside the range, which is right
 * for a caller reading values but wrong for a chart: a constant-scope window
 * of four years drawn on a sixteen-year axis is three quarters empty space.
 */
function sliceResult(res: SeriesResult, range?: [number, number]): SeriesResult {
  if (!range) return res;
  const [a, b] = range;
  if (a <= 0 && b >= res.periods.length - 1) return res;
  const cut = <T,>(arr: T[]): T[] => arr.slice(a, b + 1);
  return {
    periods: cut(res.periods), periodKeys: cut(res.periodKeys), periodEnds: cut(res.periodEnds),
    groups: res.groups.map((g) => ({
      ...g,
      values: cut(g.values), lo: cut(g.lo), hi: cut(g.hi), n: cut(g.n),
      headcount: cut(g.headcount), disclosureRate: cut(g.disclosureRate),
      thin: cut(g.thin), orgsFiled: cut(g.orgsFiled),
    })),
    notes: res.notes,
  };
}

/** Table twin that keeps BOTH edges of a band, for every group. */
function bandTable(result: SeriesResult, groups: SeriesGroup[], fmt: (n: number | null) => string): HTMLElement {
  const wrap = h('div', { class: 'table-scroll' });
  const t = h('table', { class: 'data-table' });
  t.innerHTML =
    `<thead><tr><th scope="col">Period</th>${groups.map((g) => `<th scope="col">${esc(g.label)}</th>`).join('')}</tr></thead>` +
    `<tbody>${result.periods.map((p, i) =>
      `<tr><td class="tperiod">${esc(p)}</td>${groups.map((g) =>
        `<td>${esc(band(g.lo[i], g.hi[i], fmt))}</td>`).join('')}</tr>`).join('')}</tbody>`;
  wrap.append(t);
  return wrap;
}

/** Table twin for point measures, over every group rather than the drawn four. */
function pointTable(result: SeriesResult, groups: SeriesGroup[], fmt: (n: number | null) => string): HTMLElement {
  const wrap = h('div', { class: 'table-scroll' });
  const t = h('table', { class: 'data-table' });
  t.innerHTML =
    `<thead><tr><th scope="col">Period</th>${groups.map((g) => `<th scope="col">${esc(g.label)}</th>`).join('')}</tr></thead>` +
    `<tbody>${result.periods.map((p, i) =>
      `<tr><td class="tperiod">${esc(p)}</td>${groups.map((g) =>
        `<td>${esc(fmt(g.values[i] ?? null))}</td>`).join('')}</tr>`).join('')}</tbody>`;
  wrap.append(t);
  return wrap;
}

// ---------------------------------------------------------------------------
// Shared furniture
// ---------------------------------------------------------------------------

interface CardOpts {
  title: string;
  sub?: string;
  build: (host: HTMLElement) => ChartHandle | null;
  /** overrides handle.table — used wherever the twin must carry more than the
   *  drawn series (both band edges, or every group behind a capped chart) */
  table?: HTMLElement;
  /** a short reading note, printed under the chart */
  caption?: string;
  legendItems?: LegendItem[];
  onToggleSeries?: (key: string, off: boolean, hidden: string[]) => void;
  hidden?: Iterable<string>;
  foot?: (Node | string)[];
}

/**
 * One card, one chart, one table twin.
 *
 * The Chart/Table toggle lives HERE rather than on the Explore tab, because
 * the warm palette's contrast warnings obligate the tabular relief and it is
 * not dismissable: fourteen of the fifteen charts used to have no twin at all.
 */
function card(o: CardOpts): HTMLElement {
  const root = h('div', { class: 'card' });

  const host = h('div', { class: 'chart-host' });
  const tableSlot = h('div', { class: 'hidden' });
  const toggle = h('button', {
    class: 'chip', type: 'button', 'aria-pressed': 'false',
    onClick: () => {
      const showTable = tableSlot.classList.contains('hidden');
      tableSlot.classList.toggle('hidden', !showTable);
      host.classList.toggle('hidden', showTable);
      toggle.textContent = showTable ? 'Chart' : 'Table';
      toggle.setAttribute('aria-pressed', String(showTable));
    },
  }, ['Table']);

  root.append(h('div', { class: 'card-head' }, [
    append(h('div', {}), [
      h('h3', {}, [o.title]),
      o.sub ? h('div', { class: 'card-sub' }, [o.sub]) : null,
    ]),
    h('div', { class: 'card-tools' }, [toggle]),
  ]));
  root.append(host, tableSlot);

  const handle = o.build(host);
  const twin = o.table ?? handle?.table ?? null;
  if (twin) tableSlot.append(twin);
  else toggle.classList.add('hidden');

  // The legend carries every series the chart draws AND every direct label the
  // collision pass had to drop; without it those labels are simply missing.
  if (o.legendItems && o.legendItems.length) {
    root.append(legend(o.legendItems, { onToggle: o.onToggleSeries, hidden: o.hidden }));
  } else if (handle?.legend) {
    root.append(handle.legend);
  }
  if (handle && handle.droppedLabels.length && !o.legendItems) {
    root.append(h('div', { class: 'rank-note' }, [`Not labelled on the chart for want of room: ${handle.droppedLabels.join(', ')}.`]));
  }
  // Each bare string in `foot` is its own note. Appending them as adjacent text
  // nodes runs them together into one paragraph with no space at the join —
  // "…already happened.The Review Body notes…".
  if (o.foot) {
    append(root, o.foot.map((f) => (typeof f === 'string' ? h('p', { class: 'rank-note' }, [f]) : f)));
  }
  if (o.caption) root.append(rich('p', { class: 'rank-note' }, o.caption));
  return root;
}

/** Any table wide enough to overflow scrolls inside its own box. A page that
 *  scrolls sideways on a phone has lost the argument before it starts. */
function scrollTable(table: HTMLElement): HTMLElement {
  return h('div', { class: 'fs-table-wrap' }, [table]);
}

/** A ranked bar chart never draws fewer than three rows: two bars is a
 *  comparison written the long way, and one bar is a number. */
function rankedOrValue(o: {
  title: string; sub: string; rows: { key: string; label: string; value: number | null; color?: string }[];
  fmt: (n: number | null) => string; note?: string;
}): HTMLElement {
  const rows = o.rows.filter((r) => r.value != null);
  if (rows.length < 3) {
    const wrap = h('div', { class: 'card' }, [
      h('div', { class: 'card-head' }, [append(h('div', {}), [h('h3', {}, [o.title]), h('div', { class: 'card-sub' }, [o.sub])])]),
    ]);
    append(wrap, rows.map((r) => append(h('div', { style: { marginTop: '10px' } }), [
      h('div', { class: 'metric-label' }, [r.label]),
      h('div', { class: 'metric-val' }, [o.fmt(r.value)]),
    ])));
    if (!rows.length) wrap.append(h('div', { class: 'rank-note' }, ['Nothing in range under the current filter.']));
    if (o.note) wrap.append(h('div', { class: 'rank-note' }, [o.note]));
    return wrap;
  }
  // A2: ink for the series, accent for the row the claim is about. Rank is
  // already carried by position, so a hue per row would encode nothing —
  // and recolouring rows as the filter changes is the classic anti-pattern.
  const inked = rows.map((r, i) => ({ ...r, color: r.color ?? (i === 0 ? 'var(--accent)' : INK2) }));
  return card({
    title: o.title, sub: o.sub,
    build: (host) => barChart(host, {
      rows: inked, valueFormat: o.fmt,
      title: `${o.title}. ${o.sub}`,
      desc: `${rows.length} rows, ${rows[0].label} highest at ${o.fmt(rows[0].value)}.`,
    }),
    foot: o.note ? [h('div', { class: 'rank-note' }, [o.note])] : undefined,
  });
}

// ---------------------------------------------------------------------------
// Shell — topbar, tabs, footer
// ---------------------------------------------------------------------------

type TabId = 'overview' | 'explore' | 'move' | 'compare' | 'roles' | 'posts' | 'data';

const TABS: [TabId, string][] = [
  ['overview', 'Overview'], ['explore', 'Studio'], ['move', 'Next move'],
  ['roles', 'Similar roles'], ['compare', 'Compare'], ['posts', 'Posts'], ['data', 'Data & method'],
];

const isTab = (t: string): t is TabId => TABS.some(([id]) => id === t);

/** Rooms that draw their own full-width page and their own title. */
const FULL_WIDTH: TabId[] = ['overview', 'explore', 'move'];

/** The site's bar for a page that is not Svelte. The look is static-bar.css, an
 *  unchanged copy of SR-Main's; a change to it is a new copy, not an edit. */
function topbar(): HTMLElement {
  const home = h('a', { class: 'srbar-home', href: '/', 'aria-label': 'Home', title: 'Home', html: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="roof" d="M12 2 23 12H1z"/><path class="walls" d="M4 13h16v9h-5.5v-5.5h-5V22H4z"/></svg>' });
  return h('div', { class: 'srbar two' }, [
    home,
    h('a', { class: 'srbar-back', href: '/projects', title: 'Back to Projects' }, [h('span', { 'aria-hidden': 'true' }, ['←']), h('span', { class: 'word' }, ['Projects'])]),
    h('button', { class: 'srbar-name', type: 'button', onClick: () => go('overview') }, [h('span', {}, ['SCS pay'])]),
    tabsNav(),
    h('span', { class: 'srbar-gap' }),
    h('div', { class: 'srbar-tools' }, [h('button', { class: 'srbar-tool', type: 'button', onClick: copyLink }, ['Copy link'])]),
  ]);
}

const ROOM: Partial<Record<TabId, [string, string, string]>> = {
  roles: ['Similar roles', 'Describe a job. Every post that does it, wherever it sits, and what it pays.', 'olive'],
  compare: ['Compare', 'Organisations and professions side by side, and the civil service against everyone else.', 'orange'],
  posts: ['Posts', 'Every published post, one line each, with its pay history.', 'ink'],
  data: ['Data & method', 'What is in here, how it was read, and what it cannot tell you.', 'pale'],
};

function populationSeg(): HTMLElement {
  return h('div', { class: 'opts', role: 'group', 'aria-label': 'Population' }, [
    h('button', { class: 'opt', type: 'button', 'aria-pressed': String(!state.tierB), onClick: () => update({ tierB: false }) }, ['Senior civil service']),
    h('button', { class: 'opt', type: 'button', 'aria-pressed': String(state.tierB), onClick: () => update({ tierB: true }) }, ['With the wider sector']),
  ]);
}

/** The title band of an ordinary room: words on a ground, then paper. */
function roomHead(tab: TabId): HTMLElement {
  const [title, line, ground] = ROOM[tab] ?? [TABS.find(([id]) => id === tab)![1], '', 'olive'];
  return h('header', { class: 'room-head', 'data-ground': ground }, [
    h('h1', {}, [title]),
    h('div', { class: 'room-side' }, [h('p', {}, [line]), populationSeg()]),
  ]);
}

async function copyLink(): Promise<void> {
  try { await navigator.clipboard.writeText(location.href); toast('Link copied'); }
  catch { toast('Copy failed — use the URL bar'); }
}

function toast(msg: string): void {
  const t = h('div', { class: 'toast', role: 'status' }, [msg]);
  document.body.append(t);
  setTimeout(() => t.remove(), 1800);
}

/** Every active filter as a removable chip, on every tab: the filters scope
 *  the overview and compare charts too, not only Explore. */
function filterChips(): HTMLElement | null {
  const chips: HTMLElement[] = [];
  const chip = (label: string, clear: () => void) => h('span', { class: 'filter-chip' }, [
    label,
    h('button', { class: 'x', type: 'button', 'aria-label': `Remove filter: ${label}`, onClick: clear }, ['×']),
  ]);
  state.depts.forEach((i) => { const o = ds.meta.orgs[i]; if (o) chips.push(chip(o.id, () => update({ depts: state.depts.filter((x) => x !== i) }))); });
  state.profs.forEach((i) => { const p = ds.meta.profs[i]; if (p) chips.push(chip(p, () => update({ profs: state.profs.filter((x) => x !== i) }))); });
  state.grades.forEach((i) => { const g = ds.meta.grades[i]; if (g) chips.push(chip(g, () => update({ grades: state.grades.filter((x) => x !== i) }))); });
  if (state.fam) {
    const f = JOB_FAMILIES.find((x) => x.id === state.fam);
    if (f) chips.push(chip(`Job family: ${f.label}`, () => update({ fam: '' })));
  }
  if (state.ddat === 1) chips.push(chip('DDaT only', () => update({ ddat: 0 })));
  if (state.policy === 1) chips.push(chip('Policy only', () => update({ policy: 0 })));
  if (state.realTerms) chips.push(chip(`${facts.yearTo} prices`, () => update({ realTerms: false })));
  if (state.tierB) chips.push(chip('Wider sector included', () => update({ tierB: false })));
  if (state.basis !== 'raw') chips.push(chip(basisLabel(state.basis), () => update({ basis: 'raw' })));
  if (state.disclosure !== 'all') chips.push(chip(`${state.disclosure} pay only`, () => update({ disclosure: 'all' })));
  if (state.grain !== BASELINE.grain) chips.push(chip(`${GRAIN_LABEL[state.grain]} periods`, () => update({ grain: BASELINE.grain })));
  if (!chips.length) return null;
  return h('div', { class: 'wrap' }, [
    append(h('div', { class: 'filter-chips', role: 'region', 'aria-label': 'Active filters' }), [
      h('span', { class: 'label' }, ['Filtered:']),
      ...chips,
      h('button', {
        class: 'mini-link', type: 'button',
        onClick: () => update({ depts: [], profs: [], grades: [], ddat: 0, policy: 0, realTerms: false, tierB: false, basis: 'raw', disclosure: 'all', grain: BASELINE.grain, fam: '' }),
      }, ['clear all']),
    ]),
  ]);
}

function tabsNav(): HTMLElement {
  const cur = isTab(state.tab) ? state.tab : 'overview';
  const tabs = TABS.map(([id, label], i) => h('button', {
    class: 'srbar-cell tab' + (cur === id ? ' active' : ''),
    type: 'button', role: 'tab', id: `tab-${id}`,
    'aria-selected': String(cur === id), 'aria-controls': 'tab-panel',
    tabindex: cur === id ? '0' : '-1',
    onClick: () => go(id),
    onKeydown: (e: KeyboardEvent) => {
      const n = TABS.length;
      const to = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n
        : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
      if (to < 0) return;
      e.preventDefault();
      go(TABS[to][0]);
      requestAnimationFrame(() => document.getElementById(`tab-${TABS[to][0]}`)?.focus());
    },
  }, [label]));
  return h('div', { class: 'srbar-cells', role: 'tablist', 'aria-label': 'Rooms' }, tabs);
}

function footer(): HTMLElement {
  return h('footer', { class: 'footer' }, [
    h('div', { class: 'wrap' }, [
      h('p', { class: 'fs-disclaimer' }, [
        `Source: ${ds.meta.source.name} via ${ds.meta.source.via}, ${ds.meta.source.licence}. `
        + `${facts.posts} published senior post rows, ${facts.orgs} organisations, ${facts.snapshots} filings, `
        + `${facts.dateFrom} to ${facts.dateTo}. Built ${facts.generated}. Pay is published as a ${gbp(ds.binWidth)} band; no figure here is an exact salary.`,
      ]),
      h('p', { class: 'fs-disclaimer' }, [study.disclaimer]),
    ]),
  ]);
}

/** One studio state behind a chart card. */
function exploreButton(to: Partial<AppState>): HTMLElement {
  return h('button', {
    class: 'chip', type: 'button',
    onClick: () => { hiddenSeries.clear(); update({ ...to, tab: 'explore' }); window.scrollTo({ top: 0 }); },
  }, ['Open in the studio']);
}

/** A figure renderer written for the old study still takes a figure record;
 *  only `unit` is read now. */
const FIG = (data: string, unit = ''): StudyFigure => ({ no: '', caption: '', chart: 'A1', data, unit });
const subFor = (unit: string) => `${unit ? `${unit} · ` : ''}gov.uk organograms to ${facts.dateTo}`;

function withExplore(el: HTMLElement, to: Partial<AppState>): HTMLElement {
  el.querySelector('.card-tools')?.prepend(exploreButton(to));
  return el;
}

// ---------------------------------------------------------------------------
// Figures
// ---------------------------------------------------------------------------

function figMedianBand(fig: StudyFigure, sub: string): HTMLElement {
  const filter = toFilter({ constantScope: false });
  const res = series(ds, filter, 'medianPay', 'none');
  const g = res.groups[0];
  const fmt = measureFormat('medianPay');
  if (!g) return h('div', { class: 'rank-note' }, ['No published bands under the current filter.']);
  return card({
    title: 'Median pay band, all SCS',
    sub,
    build: (host) => fanChart(host, {
      labels: res.periods, lo: g.lo, mid: new Array(res.periods.length).fill(null), hi: g.hi,
      color: colorFor(0), yFormat: fmt, height: 320,
      title: 'The median published pay band over time',
      desc: `A channel between the lower and upper bound of the median band, ${res.periods[0]} to ${res.periods[res.periods.length - 1]}. The middle post sits inside the channel and the data cannot say where.`,
    }),
    table: bandTable(res, [g], fmt),
    legendItems: [{ key: 'band', label: `Median band — lower to upper bound (${gbp(ds.binWidth)} wide)`, color: colorFor(0) }],
    foot: [limitsLine(res, g)],
  });
}

function figHeadcount(fig: StudyFigure, sub: string): HTMLElement {
  const res = series(ds, toFilter({ constantScope: false }), 'headcount', 'none');
  const g = res.groups[0];
  const fmt = measureFormat('headcount');
  if (!g) return h('div', { class: 'rank-note' }, ['Nothing filed under the current filter.']);
  const s: Series = { key: 'all', label: 'Published senior posts', color: colorFor(0), values: g.values };
  return card({
    title: 'Published senior posts per period', sub,
    build: (host) => lineChart(host, {
      labels: res.periods, series: [s], yFormat: fmt, yZero: true, height: 260,
      title: 'Published senior posts per period',
      desc: 'A census of filed posts, not an estimate of posts in existence.',
    }),
    legendItems: [{ key: s.key, label: s.label, color: s.color }],
    foot: [limitsLine(res, g)],
  });
}

function figCoverage(fig: StudyFigure): HTMLElement {
  // Years across, organisations down. Three countable states: no filing, a
  // filing, more than one — never a continuous ramp, in which "did not file"
  // and "filed a handful" look identical.
  const years: string[] = [];
  for (const iso of ds.meta.dates) { const y = iso.slice(0, 4); if (!years.includes(y)) years.push(y); }
  years.sort();
  const counts = new Map<string, number[]>();
  for (const o of ds.meta.orgs) counts.set(o.id, new Array(years.length).fill(0));
  for (const snap of ds.meta.snapshots) {
    const row = counts.get(snap.org);
    if (!row) continue;
    const yi = years.indexOf(ds.meta.dates[snap.d].slice(0, 4));
    if (yi >= 0) row[yi] += 1;
  }
  const allRows = ds.meta.orgs
    .map((o) => ({ key: o.id, label: `${o.id} — ${o.name}`, tier: o.tier, total: (counts.get(o.id) ?? []).reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.total - a.total);
  const shown = allRows.filter((r) => r.tier === 'A').slice(0, 22);

  const value = (key: string, col: number): number | null => {
    const n = counts.get(key)?.[col] ?? 0;
    return n === 0 ? null : n === 1 ? 1 : 2;
  };
  // Drawn as a DOM grid rather than through heatmap(), deliberately. The
  // sequential ramp normalises its own minimum to seqColor(0) = #f0e6d6, which
  // composites to within a rounding error of the null cell over this surface:
  // with only two live states, "filed once" and "did not file" came out the
  // same colour — the single thing this matrix exists to show. Three states
  // need three flat swatches, not a ramp with two stops.
  const LIGHT = ordinalColor(0, 4);
  const HEAVY = ordinalColor(2, 4);

  const key = legend([
    { key: 'empty', label: 'Did not file', color: 'var(--surface-sunken)' },
    { key: 'one', label: 'Filed once in the year', color: LIGHT },
    { key: 'many', label: 'Filed twice or more', color: HEAVY },
  ]);
  const emptySwatch = key.querySelector('.sw') as HTMLElement | null;
  if (emptySwatch) emptySwatch.style.border = '1px solid var(--line-hair)';

  return card({
    title: 'Who filed, and when',
    sub: `${shown.length} Tier A organisations by filings; the table twin carries all ${facts.orgs}`,
    build: (host) => {
      const grid = h('div', {
        class: 'covmatrix',
        role: 'img',
        'aria-label': `Coverage matrix: ${shown.length} organisations down, ${years.length} years across. `
          + 'Three states — did not file, filed once in the year, filed twice or more. '
          + 'Empty cells are gaps in publication, not falls in headcount.',
        style: { gridTemplateColumns: `132px repeat(${years.length}, minmax(14px, 1fr))` },
      });
      grid.append(h('div', { class: 'cov-name' }, ['']));
      for (const y of years) grid.append(h('div', { class: 'cov-head' }, [y.slice(2)]));
      for (const r of shown) {
        grid.append(h('div', { class: 'cov-name', title: r.label }, [r.key]));
        for (let c = 0; c < years.length; c++) {
          const v = value(r.key, c);
          const n = counts.get(r.key)?.[c] ?? 0;
          if (v == null) {
            grid.append(h('div', { class: 'cov-cell empty', title: `${r.key} · ${years[c]} — did not file` }));
          } else {
            grid.append(h('div', {
              class: 'cov-cell',
              title: `${r.key} · ${years[c]} — ${num(n)} ${n === 1 ? 'filing' : 'filings'}`,
              style: { background: v === 1 ? LIGHT : HEAVY },
            }));
          }
        }
      }
      host.style.overflowX = 'auto';
      host.style.padding = '8px 0';
      host.append(grid);
      return null;
    },
    table: matrixTable(years, allRows.map((r) => ({ key: r.key, label: r.label })), (k, c) => counts.get(k)?.[c] ?? 0, (n) => num(n)),
    legendItems: undefined,
    foot: [
      key,
      h('div', { class: 'rank-note' }, [
        `${facts.filesFail} of ${facts.files} source files could not be read at all (${facts.failRate}); ${facts.undated} more carried no resolvable reference date and ${facts.rejectedSiblings} were older uploads of a filing already held.`,
      ]),
    ],
  });
}

function figDisclosureByGrade(fig: StudyFigure, sub: string): HTMLElement {
  const filter = toFilter({ constantScope: false });
  const res = series(ds, filter, 'disclosureRate', 'grade');
  const disp = buildDisplay(res, filter, 'grade', 'disclosureRate');
  const fmt = measureFormat('disclosureRate');
  return card({
    title: 'Disclosure rate by grade', sub,
    build: (host) => lineChart(host, {
      labels: res.periods, series: disp.drawn, yFormat: fmt, yZero: true, height: 300,
      title: 'Share of published senior posts that also publish a pay band, by grade',
      desc: disp.drawn.map((s) => `${s.label} ${fmt(lastOf(s.values))} at the latest filing`).join('; '),
    }),
    table: pointTable(res, disp.all, fmt),
    legendItems: disp.drawn.map((s) => ({ key: s.key, label: s.label, color: s.color })),
    foot: omittedNote(disp),
  });
}

/**
 * Fig 3.2 — the two threshold trackers, both drawn as ribbons.
 *
 * Two panels rather than one chart with four lines, and one shared y-domain
 * rather than two: a £5,000 band means neither count is a number, and drawing
 * each panel to its own scale would make two different counts look identical.
 * There is no line through the middle of either ribbon, because a line through
 * the middle would be a midpoint and this data has none.
 */
function figAbovePm(fig: StudyFigure, sub: string): HTMLElement {
  const filter = toFilter({ constantScope: false });
  const pm = countAbove(ds, filter, (p, res) => pmPayFor(res.periodEnds[p]));
  const k150 = countAbove(ds, filter, () => 150000);
  const fmt = (n: number | null) => num(n);

  // A period nobody filed into is a null, not a zero: "no filing" and "nobody
  // was paid that much" are different facts and only one of them is knowable.
  const nulled = (a: number[], total: number[]): (number | null)[] =>
    a.map((v, i) => (total[i] > 0 ? v : null));
  const pmLo = nulled(pm.certain, pm.total), pmHi = nulled(pm.possible, pm.total);
  const kLo = nulled(k150.certain, k150.total), kHi = nulled(k150.possible, k150.total);

  let dmax = 0;
  for (const a of [pmHi, kHi]) for (const v of a) if (v != null) dmax = Math.max(dmax, v);
  const domain: [number, number] = [0, dmax || 1];

  let li = -1;
  for (let i = pm.total.length - 1; i >= 0; i--) if (pm.total[i] > 0) { li = i; break; }
  const period = li >= 0 ? pm.periods[li] : '—';
  const pmEntry = pmPayEntry(li >= 0 ? pm.periods[li] : Number(facts.yearTo));
  const openNote = openPeriodNoteFor(pm.periods, filter.grain ?? BASELINE.grain);

  const pmColor = colorFor(0), kColor = colorFor(1);
  return card({
    title: 'Posts paid above the PM and £150,000', sub,
    build: (host) => {
      const grid = h('div', {
        class: 'cellgrid panelgrid',
        style: { gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' },
      });
      const pmHost = h('div', {});
      const kHost = h('div', {});
      grid.append(
        h('div', {}, [h('div', { class: 'metric-label' }, ['Paid more than the Prime Minister']), pmHost]),
        h('div', {}, [h('div', { class: 'metric-label' }, ['Paid £150,000 or more']), kHost]),
      );
      host.append(grid);
      // The DRAWN LINE is the certainly-above count and the shaded head-room
      // above it is the rest of what the band allows. It is not a midpoint —
      // it is a published bound, the one a reader can stand behind — and it has
      // to be drawn, because in most periods the two counts are equal and a
      // ribbon between two equal numbers has no height and renders as nothing.
      fanChart(pmHost, {
        labels: pm.periods, lo: pmLo, mid: pmLo, hi: pmHi,
        color: pmColor, yFormat: fmt, height: 220, yDomain: domain,
        title: 'Senior posts paid more than the Prime Minister',
        desc: 'The line counts the posts whose published pay floor is already above the Prime Minister\'s entitlement; '
          + 'the shaded head-room above it counts the posts whose published ceiling could be. Both panels share one axis.',
      });
      fanChart(kHost, {
        labels: k150.periods, lo: kLo, mid: kLo, hi: kHi,
        color: kColor, yFormat: fmt, height: 220, yDomain: domain,
        title: 'Senior posts paid £150,000 or more',
        desc: 'The line counts the posts whose published pay floor is already at or above £150,000; '
          + 'the shaded head-room above it counts the posts whose published ceiling could be. Both panels share one axis.',
      });
      return null;
    },
    // The fan's own twin is labelled p25/median/p75, which these bounds are
    // not. One correctly-named twin for both panels instead.
    table: seriesTable(pm.periods, [
      { key: 'pmc', label: 'More than the PM — certainly', color: pmColor, values: pmLo },
      { key: 'pmp', label: 'More than the PM — possibly', color: pmColor, values: pmHi },
      { key: 'kc', label: '£150,000+ — certainly', color: kColor, values: kLo },
      { key: 'kp', label: '£150,000+ — possibly', color: kColor, values: kHi },
      { key: 'tot', label: 'Posts with a published band', color: OTHER_COLOR, values: nulled(pm.total, pm.total) },
    ], fmt),
    legendItems: [
      { key: 'pm', label: 'Against the Prime Minister’s entitlement — line: certainly above, shading: possibly above', color: pmColor },
      { key: 'k150', label: 'Against £150,000 — line: certainly above, shading: possibly above', color: kColor },
    ],
    foot: [
      h('div', { class: 'rank-note' }, [
        `At ${period}: ${countRange(pm.certain[li] ?? null, pm.possible[li] ?? null)} posts out-earned the Prime Minister and `
        + `${countRange(k150.certain[li] ?? null, k150.possible[li] ?? null)} were at or above £150,000, out of `
        + `${num(li >= 0 ? pm.total[li] : null)} with a published band. Each pair is one answer, not two: the width between them is the width of the band.`,
      ]),
      h('div', { class: 'rank-note' }, [
        `Threshold: the Prime Minister's total pay entitlement for the year — ${gbp(pmEntry.value)} in ${pmEntry.year}`
        + `${pmEntry.published ? '' : `, carried forward from ${pmEntry.carriedForwardFrom} and drawn as an absence rather than a figure`}. `
        + `${PM_PAY_SOURCE.publisher}, “${PM_PAY_SOURCE.title}”, verified to ${PM_PAY_VERIFIED_TO}. `
        + `Entitlement, not receipt: prime ministers have repeatedly declined part of the ministerial element. `
        + `Posts published with one edge of the band only cannot be tested against a threshold and are in neither count.`,
      ]),
      ...(openNote ? [h('div', { class: 'rank-note' }, [openNote])] : []),
    ],
  });
}

function figDdatVsPolicy(fig: StudyFigure, sub: string): HTMLElement {
  const filter = toFilter({ constantScope: false });
  const res = series(ds, filter, 'medianPay', 'ddatPolicy');
  const disp = buildDisplay(res, filter, 'ddatPolicy', 'medianPay');
  const fmt = measureFormat('medianPay');
  return card({
    title: 'DDaT vs policy roles', sub,
    build: (host) => lineChart(host, {
      labels: res.periods, series: disp.drawn, yFormat: fmt, height: 300, 
      title: 'Lower bound of the median published pay band, digital and data against policy',
      desc: 'Each line is the lower bound of that group\'s median band. The upper bound is in the table twin; the band is never narrower than the £5,000 the publisher used.',
    }),
    table: bandTable(res, disp.all, fmt),
    legendItems: disp.drawn.map((s) => ({ key: s.key, label: s.label, color: s.color })),
    foot: [
      h('div', { class: 'rank-note' }, ['Lines are lower bounds. Switch to Table for both edges of every band.']),
      ...(omittedNote(disp) ?? []),
      ...((t) => t ? [t] : [])(thinNote(disp, res)),
      disclosureLine(res, disp.all),
    ],
  });
}

function figGradeMix(fig: StudyFigure, sub: string): HTMLElement {
  const filter = toFilter({ constantScope: false });
  const res = series(ds, filter, 'headcount', 'grade');
  const disp = buildDisplay(res, filter, 'grade', 'headcount');
  // Stack least senior at the base, so the ramp runs light at the bottom to
  // dark at the top and the SCS4 sliver is not buried under a mustard band.
  const stacked = [...disp.drawn].reverse();
  const fmt = measureFormat('headcount');
  return card({
    title: 'Grade mix of published senior posts', sub,
    build: (host) => stackedArea(host, {
      labels: res.periods, series: stacked, percent: true, valueFormat: fmt, height: 300,
      title: 'Grade mix of published senior posts, as a share',
      desc: stacked.map((s) => s.label).join(', '),
    }),
    table: pointTable(res, disp.all, fmt),
    legendItems: disp.drawn.map((s) => ({ key: s.key, label: s.label, color: s.color })),
    foot: omittedNote(disp),
  });
}

/** Header spec for the small tables the ported blocks build. */
interface TableHead { label: string; num?: boolean }

/** A plain study table. Cells may be nodes, so a pill or a sparkline can sit in one. */
function fsTable(
  head: TableHead[],
  rows: { cells: (string | Node)[]; cls?: string }[],
  opts: { sigma?: (string | Node)[]; maxHeight?: string } = {},
): HTMLElement {
  const table = h('table', { class: 'fs-table' });
  table.append(h('thead', {}, [h('tr', {}, head.map((c) =>
    h('th', { class: c.num ? 'num' : '', scope: 'col' }, [c.label])))]));
  const body = h('tbody', {});
  const row = (cells: (string | Node)[], cls = '') => h('tr', { class: cls }, cells.map((v, i) =>
    h('td', { class: head[i]?.num ? 'num' : '' }, [v])));
  for (const r of rows) body.append(row(r.cells, r.cls));
  if (opts.sigma) body.append(row(opts.sigma, 'sigma'));
  table.append(body);
  if (!opts.maxHeight) return scrollTable(table);
  return h('div', { class: 'table-scroll', style: { marginTop: '20px', maxHeight: opts.maxHeight, background: 'transparent' } }, [table]);
}

/**
 * Fig 5.4 — the four SCS rungs, each drawn as the range it actually is.
 *
 * One shared y-domain across all four panels, without which each rung rescales
 * to its own data and a £20,000 window is drawn beside a £90,000 one looking
 * identical. There is no median line in any panel, because there is no median:
 * the ribbon runs from the median of every published floor at that grade to the
 * median of every published ceiling, and the truth is somewhere inside it.
 */
function figPayLadder(fig: StudyFigure, sub: string): HTMLElement {
  const filter = toFilter({ constantScope: false, grades: null });
  const res = series(ds, filter, 'medianPay', 'grade');
  const isRanked = (label: string) => /^SCS[1-4]\b/.test(label);
  const ladder = ds.meta.grades.filter(isRanked).slice().reverse();   // junior first: the ramp direction
  const colorOf = (label: string) => gradeColor(label) ?? OTHER_COLOR;
  const rungs = ladder
    .map((label) => ({ label, g: res.groups.find((x) => x.label === label) }))
    .filter((r): r is { label: string; g: SeriesGroup } => !!r.g)
    .reverse();                                                       // senior panel first

  if (!rungs.length) return h('div', { class: 'rank-note' }, ['No SCS grade carries a published band under the current filter.']);

  let dmin = Infinity, dmax = -Infinity;
  for (const r of rungs) {
    for (const v of r.g.lo) if (v != null) dmin = Math.min(dmin, v);
    for (const v of r.g.hi) if (v != null) dmax = Math.max(dmax, v);
  }
  const domain: [number, number] | undefined =
    Number.isFinite(dmin) && Number.isFinite(dmax) ? [dmin, dmax] : undefined;
  const blank: (number | null)[] = new Array(res.periods.length).fill(null);

  return card({
    title: 'Median pay band by grade', sub,
    build: (host) => {
      const grid = h('div', {
        class: 'cellgrid panelgrid',
        style: { gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' },
      });
      host.append(grid);
      for (const r of rungs) {
        const chart = h('div', {});
        let peak = 0;
        for (const n of r.g.n) peak = Math.max(peak, n);
        let lp = -1;
        for (let i = r.g.lo.length - 1; i >= 0; i--) if (r.g.lo[i] != null) { lp = i; break; }
        grid.append(h('div', {}, [
          h('div', { class: 'metric-label' }, [r.label]),
          // The ribbon is £5,000 tall on a £150,000 axis, so it reads as a
          // line. The number goes beside it rather than being left to the eye.
          h('div', { class: 'metric-val', style: { fontSize: 'var(--fs-body)' } }, [
            lp >= 0 ? roundedBand(r.g.lo[lp], r.g.hi[lp]) : '—',
          ]),
          h('div', { class: 'metric-delta' }, [
            lp >= 0 ? `${res.periods[lp]} · n = ${num(r.g.n[lp])} · peak n = ${num(peak)}` : 'no published pay',
          ]),
          chart,
        ]));
        fanChart(chart, {
          labels: res.periods, lo: r.g.lo, mid: blank, hi: r.g.hi,
          color: colorOf(r.label), yFormat: (n) => gbp(n, { compact: true }),
          height: 190, yDomain: domain,
          title: `${r.label} median pay band`,
          desc: `Median published pay floor to median published ceiling for ${r.label}, `
            + `${res.periods[0]} to ${res.periods[res.periods.length - 1]}, on the axis shared by every rung.`,
        });
      }
      return null;
    },
    table: seriesTable(res.periods, rungs.flatMap((r) => [
      { key: `${r.label}-lo`, label: `${r.label} — median floor`, color: colorOf(r.label), values: r.g.lo },
      { key: `${r.label}-hi`, label: `${r.label} — median ceiling`, color: colorOf(r.label), values: r.g.hi },
    ]), (n) => gbp(n)),
    legendItems: rungs.map((r) => ({ key: r.label, label: r.label, color: colorOf(r.label) })),
    foot: [
      disclosureLine(res, rungs.map((r) => r.g)),
    ],
  });
}

function figUnclassified(fig: StudyFigure, sub: string): HTMLElement {
  const filter = toFilter({ constantScope: false });
  const res = series(ds, filter, 'headcount', 'profession');
  const soft = new Set(['Other', 'Not stated']);
  const softIdx = ds.meta.profs.map((p, i) => (soft.has(p) ? i : -1)).filter((i) => i >= 0);
  const vals: (number | null)[] = res.periods.map((_p, i) => {
    let total = 0, unclassified = 0;
    for (const g of res.groups) {
      const v = g.headcount[i] ?? 0;
      total += v;
      const pi = Number(splitKey(g.key).base.slice(1));
      if (softIdx.includes(pi)) unclassified += v;
    }
    return total > 0 ? unclassified / total : null;
  });
  const fmt = (n: number | null) => share(n);
  const s: Series = { key: 'soft', label: 'Other or Not stated', color: colorFor(2), values: vals };
  return card({
    title: 'Posts with no usable professional group', sub,
    build: (host) => lineChart(host, {
      labels: res.periods, series: [s], yFormat: fmt, yZero: true, height: 260,
      title: 'Share of published senior posts whose professional group is Other or Not stated',
      desc: 'The soft floor under every profession chart in this study.',
    }),
    legendItems: [{ key: s.key, label: s.label, color: s.color }],
  });
}

function figAgency(fig: StudyFigure): HTMLElement {
  const wrap = h('div', { class: 'card' });
  const tierA = ds.meta.orgs.filter((o) => o.tier === 'A');
  const ranked = [...ds.meta.coverage]
    .filter((c) => tierA.some((o) => o.id === c.org))
    .sort((a, b) => b.posts - a.posts);
  // Default to a body that actually decomposes. The number of CKAN packages
  // summed into one filing is the cheapest signal of that, and it is in
  // meta.json — so the default is chosen without fetching a single shard.
  const parts = new Map<string, number>();
  for (const s of ds.meta.snapshots) parts.set(s.org, Math.max(parts.get(s.org) ?? 0, s.parts.length));
  const decomposes = [...ranked].sort((a, b) =>
    (parts.get(b.org) ?? 0) - (parts.get(a.org) ?? 0) || b.posts - a.posts);
  const chosen = agencyOrg
    ?? (state.depts.length ? ds.meta.orgs[state.depts[0]]?.id : null)
    ?? decomposes[0]?.org ?? null;

  const picker = h('select', {
    'aria-label': 'Organisation to decompose',
    // A select sizes to its widest option, and a full department name inside a
    // 390px viewport took the whole page sideways. Cap it and truncate.
    style: { maxWidth: 'min(100%, 250px)' },
    onChange: (e: Event) => { agencyOrg = (e.target as HTMLSelectElement).value; render(); },
  }, ranked.map((c) => {
    const org = ds.meta.orgs.find((o) => o.id === c.org);
    const name = org?.name ?? c.org;
    const opt = h('option', { value: c.org }, [`${c.org} — ${name.length > 30 ? name.slice(0, 29) + '…' : name}`]);
    if (c.org === chosen) opt.setAttribute('selected', '');
    return opt;
  }));

  wrap.append(h('div', { class: 'card-head' }, [
    append(h('div', {}), [
      h('h3', {}, ['Inside one department']),
      h('div', { class: 'card-sub' }, ['The Organisation column of the published CSV, which most readings of this data discard']),
    ]),
    h('div', { class: 'card-tools' }, [picker]),
  ]));

  const slot = h('div', {}, [h('div', { class: 'rank-note' }, ['Loading the post shard…'])]);
  wrap.append(slot);

  if (chosen) {
    const token = renderToken;
    loadPosts(ds, chosen).then((rows) => {
      if (token !== renderToken) return;
      clear(slot).append(agencyChart(chosen, rows));
    }).catch((err) => {
      if (token !== renderToken) return;
      clear(slot).append(h('div', { class: 'rank-note' }, [`No post shard for ${chosen}: ${String(err)}`]));
    });
  } else {
    clear(slot).append(h('div', { class: 'rank-note' }, ['No organisation in scope.']));
  }
  return wrap;
}

function agencyChart(orgId: string, rows: PostRow[]): HTMLElement {
  const latest = rows.reduce((a, r) => (r.date > a ? r.date : a), '');
  const at = rows.filter((r) => r.date === latest && r.status !== 'eliminated');
  const byUnit = new Map<string, { posts: number; disclosed: number }>();
  for (const r of at) {
    const key = r.suborg ?? r.pkg ?? orgId;
    const cur = byUnit.get(key) ?? { posts: 0, disclosed: 0 };
    cur.posts += 1;
    if (r.disclosed) cur.disclosed += 1;
    byUnit.set(key, cur);
  }
  const allBars = [...byUnit.entries()]
    .map(([label, v]) => ({ key: label, label, value: v.posts, disclosed: v.disclosed }))
    .sort((a, b) => b.value - a.value);
  const bars = allBars.slice(0, 12);
  const groups = groupPosts(at);
  const withPur = groups.filter((g) => g.identity === 'pur').length;

  // ROWS and POSTS are different counts and the caption used to print one under
  // the other's name: 1,074 rows across five bodies, then "1,071 of 1,071 posts
  // carry a Post Unique Reference", which reads as an arithmetic slip. It is
  // not one — some filings repeat a reference inside the same file (MOD files
  // four rows as reference "0", titled "Not in Post") and those collapse into a
  // single post. The difference is now named rather than left to be spotted.
  const collapsed = at.length - groups.length;
  const worst = groups.reduce((a, g) => (g.points.length > (a?.points.length ?? 1) ? g : a), groups[0]);
  const collapseNote = collapsed > 0
    ? `${num(at.length)} published rows group into ${num(groups.length)} distinct posts: ${num(collapsed)} row${collapsed === 1 ? '' : 's'} `
      + `repeat a post reference already used in the same file`
      + `${worst && worst.points.length > 1 ? ` — “${worst.title || 'untitled'}” is filed ${num(worst.points.length)} times under one reference` : ''}, `
      + `and one reference filed twice is one post, not two. `
    : `${num(at.length)} published rows are ${num(groups.length)} distinct posts — no reference is repeated inside the file. `;
  const purNote = `${num(withPur)} of ${num(groups.length)} carry a Post Unique Reference, which is what makes a pay trajectory possible.`;
  const truncNote = allBars.length > bars.length
    ? ` Only the ${bars.length} largest of ${allBars.length} bodies inside the file are drawn, so the bars do not sum to the row count above.`
    : '';

  const note = byUnit.size < 3
    ? `${orgId} files as a single body: the Organisation column inside its own CSV names only itself, so there is nothing to decompose. `
      + `Pick a department that files under several bodies — the picker is ordered by how many published packages each one sums. `
      + collapseNote + purNote
    : `Disclosure inside this filing: ${bars.map((b) => `${b.label} ${shareRough(b.value ? b.disclosed / b.value : null)}`).slice(0, 4).join(' · ')}.${truncNote} `
      + collapseNote + purNote;

  return append(h('div', {}), [
    rankedOrValue({
      title: `${orgId} at ${dateLabel(latest)}`,
      sub: `${num(at.length)} published senior post rows across ${num(byUnit.size)} ${byUnit.size === 1 ? 'body' : 'bodies'} inside the file`,
      rows: bars,
      fmt: (n) => num(n),
      note,
    }),
  ]);
}

// ---------------------------------------------------------------------------
// Fig 5.5 — the Cabinet Office high-earner lists: two publications, one hole
//
// The only exact-figure accounting of the highest paid that government
// publishes, and the only layer in this study that is not a £5,000 band. It is
// NOT one series: the disclosure threshold moved from £150,000 to £174,000, and
// between the two publications there are two reference dates for which no list
// exists at all. The hole is left as a hole and the break is drawn as a break.
// highearners.json ships names and job functions; they are read for the leak
// check in the pipeline and nothing below ever touches them.
// ---------------------------------------------------------------------------

interface HePoint {
  editionId: string; editionIdx: number; year: number; refDate: string | null;
  listed: number; certain: number; possible: number; payNotPublished: number;
}
interface HeSeries {
  id: string; label?: string; era: string; scope: string; basis: string;
  thresholdGBP: number; note?: string; points: HePoint[];
}
interface HeEdition {
  idx: number; id: string; era: string; year: number; refDate: string | null;
  refConfidence: string; thresholdGBP: number; orgTypeAvailable: boolean;
  rows: number; civilService: number; payPublished: number; payNotPublished: number;
}
interface HeGap { afterEdition: string; beforeEdition: string; missing: string[]; interpolated: boolean; reason: string }
interface HeBreak { at: string; kind: string; from?: number; to?: number; note: string }

function figHighEarners(fig: StudyFigure): HTMLElement {
  const wrap = h('div', {});
  const slot = h('div', {}, [h('div', { class: 'rank-note' }, ['Loading the high-earner lists…'])]);
  wrap.append(slot);
  const token = renderToken;
  loadHighEarners(ds)
    .then((he) => { if (token !== renderToken) return; clear(slot).append(highEarnerBlock(fig, he)); })
    .catch((err) => {
      if (token !== renderToken) return;
      clear(slot).append(h('div', { class: 'rank-note' }, [`The high-earner lists could not be loaded: ${String(err)}`]));
    });
  return wrap;
}

function highEarnerBlock(fig: StudyFigure, he: HighEarners): HTMLElement {
  const allSeries = he.series as unknown as HeSeries[];
  const editions = he.editions as unknown as HeEdition[];
  const gaps = he.gaps as unknown as HeGap[];
  const breaks = he.breaks as unknown as HeBreak[];

  const cs = allSeries.filter((s) => s.scope === 'civil-service');
  const pub150 = cs.find((s) => s.id === 'published-150k-civil-service');
  const pub174 = cs.find((s) => s.id === 'published-174k-civil-service');
  const recomputed = cs.find((s) => s.id === 'recomputed-174k-civil-service');

  const years: number[] = [];
  for (const s of cs) for (const p of s.points) years.push(p.year);
  const gapYears = new Set<number>();
  for (const g of gaps) for (const d of g.missing) gapYears.add(Number(d.slice(0, 4)));
  const lo = Math.min(...years, ...gapYears), hi = Math.max(...years, ...gapYears);
  const labels: string[] = [];
  for (let y = lo; y <= hi; y++) labels.push(String(y));

  const toValues = (s: HeSeries | undefined): (number | null)[] => {
    const out: (number | null)[] = new Array(labels.length).fill(null);
    if (!s) return out;
    for (const p of s.points) {
      const at = labels.indexOf(String(p.year));
      if (at >= 0) out[at] = p.certain;
    }
    return out;
  };

  const drawn: Series[] = [
    { key: 'p150', label: 'As published, £150,000 threshold', color: colorFor(0), values: toValues(pub150) },
    { key: 'p174', label: 'As published, £174,000 threshold', color: colorFor(1), values: toValues(pub174) },
    { key: 'r174', label: 'Recomputed at £174,000 (derived)', color: colorFor(2), values: toValues(recomputed) },
  ];
  const thresholdBreak = breaks.find((b) => b.kind === 'threshold');
  const gap = gaps[0];

  const wrap = h('div', {});

  wrap.append(card({
    title: 'High-earner lists (Cabinet Office)',
    sub: 'Civil Service entries certainly at or above each publication’s own threshold · source [7]',
    build: (host) => {
      const chart = h('div', {});
      host.append(chart);
      lineChart(chart, {
        labels, series: drawn, yFormat: (n) => num(n), yZero: true, height: 300,
        title: 'Civil Service high earners by publication era',
        desc: `Civil Service entries at or above each publication's threshold, ${labels[0]} to ${labels[labels.length - 1]}, `
          + 'with no value at all for the years in which no list was published. Nothing is drawn across those years.',
      });

      // A line cannot draw a single point, and the £174,000 era has exactly one
      // edition — so the presence strip below carries what the line cannot: one
      // cell per publication per year, empty where no list exists. The two
      // empty columns ARE the hole, and the two rows ARE the threshold break.
      const strip = h('div', {
        class: 'covmatrix',
        role: 'img',
        'aria-label': `Which high-earner list exists in which year, ${labels[0]} to ${labels[labels.length - 1]}. `
          + 'The £150,000 publication runs to 2022 and the £174,000 publication begins in 2025; '
          + 'no list at all was published for 2023 or 2024.',
        style: { gridTemplateColumns: `172px repeat(${labels.length}, minmax(26px, 1fr))`, marginTop: '18px' },
      });
      strip.append(h('div', { class: 'cov-name' }, ['']));
      for (const y of labels) strip.append(h('div', { class: 'cov-head' }, [y.slice(2)]));
      const eras: { label: string; s: HeSeries | undefined; color: string }[] = [
        { label: '£150,000 threshold', s: pub150, color: colorFor(0) },
        { label: '£174,000 threshold', s: pub174, color: colorFor(1) },
      ];
      for (const era of eras) {
        strip.append(h('div', { class: 'cov-name', title: era.label }, [era.label]));
        for (const y of labels) {
          const p = era.s?.points.find((pt) => String(pt.year) === y);
          if (!p) {
            strip.append(h('div', { class: 'cov-cell empty', title: `${era.label} · ${y} — no list published at this threshold` }));
          } else {
            strip.append(h('div', {
              class: 'cov-cell',
              title: `${era.label} · ${y} — ${num(p.listed)} Civil Service entries, ${countRange(p.certain, p.possible)} certainly to possibly at or above the threshold`,
              style: { background: era.color },
            }));
          }
        }
      }
      // A third row carries the count itself, because a line cannot draw a
      // single point and the £174,000 era has exactly one edition: without this
      // the 2025 figure exists on the chart only as a label in the margin.
      strip.append(h('div', { class: 'cov-name' }, ['Certainly above']));
      for (const y of labels) {
        const p = eras.map((e) => e.s?.points.find((pt) => String(pt.year) === y)).find(Boolean);
        strip.append(h('div', {
          class: 'cov-head',
          title: p ? `${y} — ${countRange(p.certain, p.possible)} certainly to possibly at or above that year's threshold` : `${y} — no list published`,
        }, [p ? num(p.certain) : '—']));
      }
      host.style.overflowX = 'auto';
      host.append(strip);
      return null;
    },
    table: seriesTable(labels, drawn, (n) => num(n)),
    legendItems: [
      ...drawn.map((s) => ({ key: s.key, label: s.label, color: s.color })),
      { key: 'none', label: 'No list published that year', color: 'var(--surface-sunken)' },
    ],
    foot: [
      h('div', { class: 'rank-note' }, [
        'The presence strip under the chart is the same data as the line, drawn as existence rather than as level: '
        + 'a filled cell is an edition, an empty cell is a year with no publication.',
      ]),
      h('div', { class: 'rank-note' }, [
        `Cabinet Office high-earner publications [7], ${he.licence ?? 'Open Government Licence'}. `
        + 'The claret line is the only like-for-like comparison available — the earlier editions recounted at the later '
        + '£174,000 cutoff, which the published per-row floor and ceiling make possible. It is derived, not published, and says so.',
      ]),
    ],
  }));

  if (gap) {
    wrap.append(h('p', { class: 'rank-note' }, [
      `No list published for ${gap.missing.join(', ')}; not interpolated.${thresholdBreak ? ` ${thresholdBreak.note}` : ''}`,
    ]));
  }

  // Editions ledger, with the gap years present as rows rather than as silence.
  type Row = { year: number; cells: (string | Node)[]; gap?: boolean };
  const rows: Row[] = editions.map((e) => {
    const point = cs.flatMap((s) => s.points).find((p) => p.editionId === e.id);
    return {
      year: e.year,
      cells: [
        e.refDate ? dateLabel(e.refDate) : `${e.year} (year only)`,
        e.era === '150k' ? '£150,000' : '£174,000',
        e.orgTypeAvailable ? num(e.civilService) : 'not published',
        num(e.rows),
        point ? countRange(point.certain, point.possible) : (e.orgTypeAvailable ? '—' : 'no civil-service split'),
        e.refConfidence === 'declared' ? 'declared' : 'year only',
      ],
    };
  });
  for (const y of [...gapYears].sort((a, b) => a - b)) {
    rows.push({ year: y, gap: true, cells: [`${y} — no list published`, '—', '—', '—', '—', '—'] });
  }
  rows.sort((a, b) => a.year - b.year);

  wrap.append(h('h3', { class: 'fs-subhead' }, ['Every edition']));
  wrap.append(fsTable(
    [{ label: 'Reference date' }, { label: 'Threshold' }, { label: 'Civil Service rows', num: true },
      { label: 'All rows', num: true }, { label: 'Above threshold (range)', num: true }, { label: 'Date confidence' }],
    rows.map((r) => ({ cells: r.cells, cls: r.gap ? 'estimate' : '' })),
    { maxHeight: '340px' },
  ));
  wrap.append(h('p', { class: 'rank-note' }, [
    'The 2010–2014 editions have no "Type of organisation" column, so no civil-service figure exists for them and none is '
    + 'estimated. "All rows" is not a civil-service count: the 2025 list carries 565 rows of which 157 are Civil Service, '
    + 'the rest being other central government and commercial enterprises in the public sector. Entries are also not all '
    + 'above the threshold — part-time and fee-paid roles appear on both lists at published bands well below it.',
  ]));

  wrap.append(highEarnerRoll(he));
  return wrap;
}

// The named roll. Unlike the organograms, these publications give an exact
// figure rather than a £5,000 band for most rows, so this is the one place in
// the study where an individual's pay is a number rather than a range — which
// is exactly why it is worth showing as itself rather than as a total.
function highEarnerRoll(he: HighEarners): HTMLElement {
  const wrap = h('div', { style: { marginTop: '30px' } });
  const cols = he.rows.cols;
  const col = (n: string) => he.rows.data[n] ?? [];
  const d = (name: string, v: number | null): string | null =>
    (v == null || v < 0 ? null : (he.dict[name]?.[v] ?? null));
  const editions = he.editions as unknown as HeEdition[];

  if (!cols.includes('holder')) return wrap;

  const holder = col('holder'), title = col('title'), org = col('org'), parent = col('parent');
  const grade = col('rawGrade'), floor = col('floor'), ceil = col('ceil');
  const edition = col('edition'), orgType = col('orgType'), payKind = col('payKind');

  interface Entry {
    name: string; title: string; org: string; grade: string;
    lo: number | null; hi: number | null; exact: boolean;
    year: number; civil: boolean;
  }
  const all: Entry[] = [];
  for (let i = 0; i < he.rows.n; i++) {
    const name = d('holder', holder[i]);
    if (!name) continue;                       // the publisher withheld it
    const ed = editions[edition[i] ?? -1];
    all.push({
      name,
      title: d('title', title[i]) ?? '—',
      org: d('org', org[i]) ?? d('parent', parent[i]) ?? '—',
      grade: d('rawGrade', grade[i]) ?? '—',
      lo: floor[i], hi: ceil[i],
      exact: floor[i] != null && floor[i] === ceil[i],
      year: ed?.year ?? 0,
      civil: (he.orgTypes ?? [])[orgType[i] ?? -1] === 'Civil Service',
    });
  }
  all.sort((a, b) => (b.hi ?? b.lo ?? 0) - (a.hi ?? a.lo ?? 0) || a.name.localeCompare(b.name));

  const withheldNames = he.rows.n - all.length;
  wrap.append(h('h3', { class: 'fs-subhead' }, ['The named roll']));
  wrap.append(h('p', { class: 'rank-note' }, [
    `${num(all.length)} of ${num(he.rows.n)} rows name the post-holder${withheldNames ? `; ${num(withheldNames)} do not` : ''}. `
    + 'Pay here is often an exact figure rather than a £5,000 band. Cabinet Office, Open Government Licence.',
  ]));

  const controls = h('div', { class: 'beat-controls' });
  const search = h('input', {
    class: 'beat-field', type: 'search', placeholder: 'Search a name, job title or organisation…',
    'aria-label': 'Search the named high-earner roll', style: { flex: '1 1 240px' },
  }) as HTMLInputElement;
  const yearSel = h('select', { class: 'beat-field', 'aria-label': 'Edition year' }) as HTMLSelectElement;
  yearSel.append(new Option('All editions', ''));
  for (const y of [...new Set(all.map((e) => e.year))].sort((a, b) => b - a)) yearSel.append(new Option(String(y), String(y)));
  const csOnly = h('input', { type: 'checkbox', id: 'he-cs-only' }) as HTMLInputElement;
  csOnly.checked = false;
  controls.append(search, yearSel, h('label', { class: 'beat-check', for: 'he-cs-only' }, [csOnly, 'Civil Service only']));
  wrap.append(controls);

  const host = h('div', {});
  const foot = h('div', { class: 'rank-note' });
  wrap.append(host, foot);

  const PAGE = 60;
  let page = 0;
  const draw = () => {
    const q = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const yr = yearSel.value ? Number(yearSel.value) : null;
    const matched = all.filter((e) => {
      if (yr != null && e.year !== yr) return false;
      if (csOnly.checked && !e.civil) return false;
      if (!q.length) return true;
      const hay = `${e.name} ${e.title} ${e.org} ${e.grade}`.toLowerCase();
      return q.every((t) => hay.includes(t));
    });
    const shown = matched.slice(0, (page + 1) * PAGE);
    clear(host).append(fsTable(
      [{ label: 'Post-holder' }, { label: 'Job title' }, { label: 'Organisation' },
        { label: 'Grade' }, { label: 'Edition', num: true }, { label: 'Published pay', num: true }],
      shown.map((e) => ({
        cells: [
          e.name, e.title, e.org, e.grade, String(e.year),
          e.lo == null ? 'not published'
            : e.exact ? gbp(e.lo)
              : `${gbp(e.lo)}–${gbp(e.hi ?? e.lo)}`,
        ],
      })),
      { maxHeight: '560px' },
    ));
    clear(foot).append(h('span', {}, [
      `${num(shown.length)} of ${num(matched.length)} named rows`
      + `${matched.length !== all.length ? ` (filtered from ${num(all.length)})` : ''}. `
      + 'Sorted by the top of the published pay. An exact figure prints as one number; a band prints as two. '
      + 'A person appearing twice held a listed post in two editions — these are annual snapshots, not a career record.',
    ]));
    if (shown.length < matched.length) {
      const more = h('button', { class: 'chip', type: 'button', style: { marginTop: '10px' } }, ['Show more']);
      more.addEventListener('click', () => { page++; draw(); });
      foot.append(more);
    }
  };
  search.addEventListener('input', () => { page = 0; draw(); });
  yearSel.addEventListener('change', () => { page = 0; draw(); });
  csOnly.addEventListener('change', () => { page = 0; draw(); });
  draw();
  return wrap;
}

// ---------------------------------------------------------------------------
// Fig 6.2 — the deflator, in full, with the years it refuses to deflate
// ---------------------------------------------------------------------------

function figCpih(fig: StudyFigure): HTMLElement {
  const cpih = ds.meta.cpih;
  const years = Object.keys(cpih.index).map(Number).sort((a, b) => a - b);
  const baseYear = years.length ? years[years.length - 1] : null;
  const baseIdx = baseYear != null ? cpih.index[String(baseYear)] : null;
  const corpusYears = new Set<number>();
  for (const d of ds.meta.dates) corpusYears.add(Number(d.slice(0, 4)));
  const nominalOnly = [...corpusYears].filter((y) => cpih.index[String(y)] == null).sort((a, b) => a - b);

  const rows = years.map((y) => ({
    cells: [
      String(y),
      cpih.index[String(y)].toFixed(1),
      baseIdx != null ? `${(baseIdx / cpih.index[String(y)]).toFixed(3)}×` : '—',
      'published',
    ],
  }));
  for (const y of nominalOnly) {
    rows.push({ cells: [String(y), 'no published index', '1.000× — left nominal', 'nominal only'] });
  }
  rows.sort((a, b) => Number(a.cells[0]) - Number(b.cells[0]));

  return card({
    title: 'The real-terms deflator, in full',
    sub: `ONS CPIH annual index (2015 = 100) · ${cpih.source}${cpih.live ? '' : ' · fallback table in use'} · source [3]`,
    build: (host) => {
      host.append(fsTable(
        [{ label: 'Year' }, { label: 'CPIH index (2015 = 100)', num: true },
          { label: `Deflator to ${baseYear ?? '—'}`, num: true }, { label: 'Basis' }],
        rows,
        { maxHeight: '320px' },
      ));
      return null;
    },
    foot: [
      h('div', { class: 'rank-note' }, [
        nominalOnly.length
          ? `${nominalOnly.join(', ')} ${nominalOnly.length === 1 ? 'has' : 'have'} no published annual CPIH row, so `
            + `${nominalOnly.length === 1 ? 'that year is' : 'those years are'} left NOMINAL even when the real-terms control is on, `
            + 'and every affected series says so in its own notes. Carrying the previous year forward would put a fabricated index behind a real number — '
            + 'the previous pipeline did exactly that, and it is the worst thing this repository has done.'
          : 'Every year in the corpus has a published annual CPIH row.',
      ]),
      ...(cpih.live ? [] : [h('div', { class: 'rank-note' }, [cpih.warning ?? 'The live ONS series could not be read; the built-in table was used.'])]),
      h('div', { class: 'rank-note' }, [
        'Transposed on purpose: one row per year. Seventeen columns of index values is a table nobody can read, and every reader wanted to scan down a year.',
      ]),
    ],
  });
}

// ---------------------------------------------------------------------------
// Fig 6.3 — the outside comparison, and what it is allowed to say
//
// The one place this study touches a number it did not compute. src/benchmarks.ts
// exists so that a comparator cannot leave the module without its provenance,
// its staleness verdict and its comparability flag, and the most useful thing
// in benchmarks.json is the `contested` list: quantities where two respectable
// sources disagree by tens of per cent because they are matching on different
// things. Both readings are printed. Picking one would be the whole error this
// beat is about.
// ---------------------------------------------------------------------------

/** Says how many pay points the n-floor removed from a chart. Never silent. */
function thinNote(disp: Display, res: SeriesResult): HTMLElement | null {
  if (!disp.thinPoints) return null;
  return h('div', { class: 'rank-note' }, [
    `${num(disp.thinPoints)} point${disp.thinPoints === 1 ? '' : 's'} rest on fewer than ${res.notes.nFloor} published bands and are not drawn — they are in the table twin.`,
  ]);
}

/** The note that says which groups could not be merged into "Other". */
function omittedNote(disp: Display): (Node | string)[] | undefined {
  if (!disp.omitted.length) return undefined;
  return [h('div', { class: 'rank-note' }, [
    `${disp.omitted.length} further group${disp.omitted.length === 1 ? '' : 's'} are in the table but not on the chart, because merging them would mix Tier A with Tier B: ${disp.omitted.join(', ')}.`,
  ])];
}

function disclosureLine(res: SeriesResult, groups: SeriesGroup[]): HTMLElement {
  const li = lastPopulatedIdx(res);
  if (li < 0) return h('div', {});
  const parts = groups.slice(0, 6).map((g) => `${g.label} ${share(g.disclosureRate[li])}`);
  return h('div', { class: 'rank-note' }, [`Disclosure rate at ${res.periods[li]}: ${parts.join(' · ')}.`]);
}

/**
 * The newest period is usually still filling up: at quarter grain a handful of
 * bodies have filed into it and the rest have not, so every count ends on a
 * cliff that is publication rather than government. The series is not truncated
 * — a census does not hide its newest row — but the cliff is named wherever it
 * is drawn.
 */
function openPeriodNote(res: SeriesResult, g?: SeriesGroup): string {
  const li = lastPopulatedIdx(res);
  if (li < 0) return '';
  const end = res.periodEnds[li];
  if (!end || end <= ds.meta.stats.dateRange[1]) return '';
  const filed = g ? (g.orgsFiled[li] ?? 0) : 0;
  const prev = g && li > 0 ? (g.orgsFiled[li - 1] ?? 0) : 0;
  const counts = filed && prev ? ` — ${num(filed)} bodies have filed into it against ${num(prev)} in the period before` : '';
  return `${res.periods[li]} is still open${counts}: read its fall as publication, not headcount.`;
}

/**
 * Filing cadence, named on the axis it distorts.
 *
 * Until 2022 bodies filed twice a year; from 2022 they file quarterly to
 * monthly. At a fine grain that makes the right-hand half of every series
 * denser than the left — more filings behind each point, and more points that
 * are populated at all — and density reads as volatility. The study opens at
 * the year grain for exactly this reason, and wherever a series is drawn the
 * arithmetic is printed rather than left to be inferred from the wiggle.
 */
const CADENCE_YEAR = 2022;

function cadenceFacts(): { before: number; after: number } {
  const byYear = new Map<number, { snaps: number; orgs: Set<string> }>();
  for (const s of ds.meta.snapshots) {
    const y = Number((ds.meta.dates[s.d] ?? '').slice(0, 4));
    if (!Number.isFinite(y)) continue;
    const cur = byYear.get(y) ?? { snaps: 0, orgs: new Set<string>() };
    cur.snaps += 1; cur.orgs.add(s.org);
    byYear.set(y, cur);
  }
  const mean = (pred: (y: number) => boolean) => {
    const vals = [...byYear.entries()].filter(([y]) => pred(y)).map(([, v]) => v.snaps / Math.max(1, v.orgs.size));
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  };
  return { before: mean((y) => y < CADENCE_YEAR), after: mean((y) => y >= CADENCE_YEAR) };
}

const GRAIN_LABEL: Record<Grain, string> = {
  date: 'Every filing', quarter: 'Quarter', half: 'Half-year', year: 'Year',
};

function cadenceNote(grain: Grain): string {
  const c = cadenceFacts();
  const per = grain === 'year' ? 1 : grain === 'half' ? 2 : grain === 'quarter' ? 4 : 0;
  const head = `Filing cadence is not constant: a body filed about ${c.before.toFixed(1)} times a year before ${CADENCE_YEAR} `
    + `and about ${c.after.toFixed(1)} times a year since. `;
  if (grain === 'year') {
    return head + `At the year grain that is one drawn point per body per period at both ends of the series, which is why it is the `
      + `baseline: the extra filings since ${CADENCE_YEAR} change how much is known about a year, not how much the year moved.`;
  }
  if (!per) {
    return head + 'At the every-filing grain each point is one filing, so the series is at its densest on the right for reasons that '
      + 'are publication rather than pay. Coarsen the period lever to Year to compare like with like.';
  }
  return head + `At the ${grain} grain a point before ${CADENCE_YEAR} rests on about ${(c.before / per).toFixed(1)} filings per body `
    + `and a point since on about ${(c.after / per).toFixed(1)}, so the right-hand half of every series is denser and spikier for a `
    + 'reason that is publication frequency, not pay volatility. Coarsen the period lever to Year to compare like with like.';
}

/** The same caveat for anything that does not come back as a SeriesResult. */
function openPeriodNoteFor(periods: string[], grain: Grain): string {
  if (!periods.length) return '';
  const pi = periodIndex(ds, grain);
  const p = pi.periods.find((x) => x.key === periods[periods.length - 1] || x.label === periods[periods.length - 1]);
  if (!p || p.end <= ds.meta.stats.dateRange[1]) return '';
  return `${periods[periods.length - 1]} is still open — most bodies have not filed into it yet, so its final point is publication, not a change in the estate.`;
}

function limitsLine(res: SeriesResult, g: SeriesGroup): HTMLElement {
  const li = lastPopulatedIdx(res);
  const n = li >= 0 ? g.n[li] : 0;
  const floor = res.notes.nFloor ?? N_FLOOR;
  const thin = n > 0 && n < floor;

  // The latest n is not the whole story: the early years of this series rest on
  // a handful of filings, and a fan drawn edge to edge does not say so. Count
  // the thin periods and name the last one, so the spiky left-hand end of every
  // one of these charts is accounted for rather than left to be squinted at.
  const thinIdx: number[] = [];
  for (let i = 0; i < g.n.length; i++) {
    const ni = g.n[i] ?? 0;
    if (ni > 0 && ni < floor) thinIdx.push(i);
  }
  const thinNote = thinIdx.length
    ? ` · ${num(thinIdx.length)} of ${num(res.periods.length)} periods rest on fewer than ${floor} — up to ${res.periods[thinIdx[thinIdx.length - 1]]}`
    : '';

  return append(h('div', {}), [
    h('div', { class: 'rank-note' }, [
      `n = ${num(n)} at ${li >= 0 ? res.periods[li] : '—'}${thin ? ` — below the floor of ${floor}, so this is a reading rather than a trend` : ''}` +
      `${li >= 0 ? ` · disclosure ${share(g.disclosureRate[li])}` : ''}${thinNote} · ${res.notes.realTerms ? `real terms, ${res.notes.baseYear} £` : 'cash terms'}.`,
    ]),
  ]);
}

interface BuiltSurvey {
  columns: string[];
  /** indices of the columns that hold figures */
  numCols: number[];
  rows: { cells: (string | number)[]; pick?: boolean }[];
  sigma: (string | number)[];
  totals: { label: string; value: string; note?: string; accent?: boolean }[];
  arithmetic: string;
  provenance: string;
  asOf: string;
  cannotTellYou: string[];
}

/** Beat 02: the estate, accounted for by organisation family. */
function estateSurvey(): BuiltSurvey {
  const byFamily = new Map<string, { tier: string; posts: number; orgs: number; snapshots: number; disclosed: number }>();
  for (const o of ds.meta.orgs) {
    const cov = ds.meta.coverage.find((c) => c.org === o.id);
    const key = `${o.family} · Tier ${o.tier}`;
    const cur = byFamily.get(key) ?? { tier: o.tier, posts: 0, orgs: 0, snapshots: 0, disclosed: 0 };
    cur.orgs += 1;
    cur.posts += cov?.posts ?? 0;
    cur.snapshots += cov?.snapshots ?? 0;
    cur.disclosed += cov?.disclosed ?? 0;
    byFamily.set(key, cur);
  }
  const rows = [...byFamily.entries()].sort((a, b) => b[1].posts - a[1].posts);
  const totalPosts = rows.reduce((a, r) => a + r[1].posts, 0);
  return {
    columns: ['Family', 'Population', 'Bodies', 'Filings', 'Post rows', 'Share'],
    numCols: [2, 3, 4, 5],
    rows: rows.map(([key, v]) => ({
      cells: [
        key.split(' · ')[0],
        v.tier === 'A' ? 'Senior Civil Service' : 'SCS-equivalent (Tier B)',
        num(v.orgs), num(v.snapshots), num(v.posts),
        share(totalPosts ? v.posts / totalPosts : null),
      ],
      pick: v.tier === 'A',
    })),
    sigma: ['Σ all published rows', '', num(ds.meta.orgs.length), num(ds.meta.stats.snapshots), num(totalPosts), '100.0%'],
    totals: [
      { label: 'Organisations', value: facts.orgs, note: `${facts.orgsA} Tier A · ${facts.orgsB} Tier B` },
      { label: 'Filings', value: facts.snapshots, note: `${facts.dates} distinct reference dates` },
      { label: 'Published post rows', value: facts.posts, note: `${facts.headcount} in headcount` },
      { label: 'Pay withheld', value: facts.withheldRate, note: `of posts in headcount · ${facts.disclosureRate} publish a band`, accent: true },
    ],
    arithmetic: `Σ reconciles: the family rows sum to ${num(totalPosts)} published post rows, which is meta.stats.posts (${facts.posts}). Every row is a census count of filed rows, never an estimate.`,
    provenance: `Counted from the published organogram files themselves [1], one row per (organisation, reference date), summed across the sibling packages that make up one body.`,
    asOf: facts.dateTo,
    cannotTellYou: [
      'The salary of the {withheldShare} of posts whose department withheld it. Not recoverable from anywhere. The post, its grade, title, unit and hours are counted and the withholding rate is reported per grade — that withholding, and not the pay level, is this study\'s most important finding.',
      `Any exact salary. The bands are ${gbp(ds.binWidth)} wide throughout. ${ds.meta.source.note.split('.')[0]}.`,
      'Total remuneration. Organograms are base pay only: no bonus, no allowance, no London weighting, no employer pension — and the civil service alpha employer contribution is worth roughly 23.6 to 28 per cent of salary against a typical private defined-contribution scheme\'s 3 to 8 per cent [8].',
      'Anyone below the Senior Civil Service, junior organogram files (a different unit of analysis), local government, NHS trusts or the devolved administrations.',
      'Names. Published lawfully upstream under the Open Government Licence [2], deliberately not republished here: the name column is read to derive a post status and then discarded.',
    ],
  };
}

/** Beat 06: the published population, accounted for by what it says about pay. */
function populationSurvey(): BuiltSurvey {
  const s = ds.meta.stats;
  const fullBand = Math.max(0, s.disclosed - s.openBand);
  const total = fullBand + s.openBand + s.withheld + s.eliminated;
  const rows = [
    { cells: ['Pay published as a full band', 'census', num(fullBand), share(s.posts ? fullBand / s.posts : null), 'both edges published; the only rows any pay figure reads'], pick: true },
    { cells: ['Pay published with one edge only', 'census', num(s.openBand), share(s.posts ? s.openBand / s.posts : null), 'counted in headcount, excluded from every money total'] },
    { cells: ['Pay withheld', 'census', num(s.withheld), share(s.posts ? s.withheld / s.posts : null), 'in headcount, in the grade mix, in no pay statistic'] },
    { cells: ['Post eliminated', 'census', num(s.eliminated), share(s.posts ? s.eliminated / s.posts : null), 'the post no longer exists; outside headcount'] },
  ];
  return {
    columns: ['Row kind', 'Basis', 'Rows', 'Share', 'What it can answer'],
    numCols: [2, 3],
    rows,
    sigma: ['Σ published post rows', '', num(total), '100.0%', ''],
    totals: [
      { label: 'Published post rows', value: facts.posts },
      { label: 'In headcount', value: facts.headcount, note: 'published rows minus eliminated posts' },
      { label: 'With a published band', value: facts.disclosed },
      { label: 'Vacant posts', value: facts.vacant, note: 'in headcount, never in the pay bill', accent: true },
    ],
    arithmetic: `Σ reconciles: ${num(fullBand)} + ${num(s.openBand)} + ${num(s.withheld)} + ${num(s.eliminated)} = ${num(total)}, which is meta.stats.posts (${facts.posts}). Vacant posts are a subset of headcount, not a fifth row, so they are stated above rather than added in.`,
    provenance: 'Every row is a count from the published files [1]. A withheld row carries the reason the publisher\'s own cell gave: blank, zero, "N/A", implausible, or other.',
    asOf: facts.dateTo,
    cannotTellYou: [
      'Whether the withheld posts are paid like the published ones. Nothing in this corpus can settle that, and it is the single assumption every median here rests on.',
      'Whether a body that stopped filing shrank or stopped publishing. A gap in the coverage matrix is a gap in publication, not a fall in headcount.',
      'Whether a professional group is a classification or a template default. A large share of rows read "Policy Profession" because that is what the template says by default.',
      'How this compares with the market without holding pension in view: the alpha employer contribution is worth more than most of the gaps being argued about [5][8].',
    ],
  };
}

const basisLabel = (b: Basis): string =>
  b === 'reweighted' ? 'Grade-reweighted' : b === 'constant-scope' ? 'Constant scope' : 'As published';

const dimensionLabel = (d: Dimension): string => (({
  none: 'Total', department: 'Organisation', organisation: 'Organisation', profession: 'Profession',
  grade: 'Grade', ddatPolicy: 'DDaT vs Policy', family: 'Family', tier: 'Tier',
} as Record<string, string>)[d] ?? d);

// ---------------------------------------------------------------------------
// Studio — a stage and a panel
//
// The stage is a poster: a ground, one figure, a sentence that says what the
// figure is, and the chart. The panel holds every setting, in the order a
// question is asked: start from, what, split by, who, how, look. A single
// series is drawn straight on the ground in its mark colour. Two or more go on
// a sheet of paper, because the four series colours are only checked there.
// ---------------------------------------------------------------------------

const BLANK: Partial<AppState> = {
  dimension: 'none', depts: [], profs: [], grades: [], ddat: 0, policy: 0, realTerms: false,
  tierB: false, basis: 'raw', disclosure: 'all', grain: BASELINE.grain, fam: '',
};

function viewExplore(): HTMLElement {
  const stage = h('div', { class: 'stage', 'data-ground': state.ground });
  const root = h('section', { class: 'studio', 'aria-label': 'Studio' }, [stage, studioPanel()]);
  const fam = state.fam ? JOB_FAMILIES.find((f) => f.id === state.fam) : null;
  if (fam) { familyStage(stage, fam); return root; }
  const filter = toFilter();
  const res = sliceResult(series(ds, filter, state.measure, state.dimension), filter.periodRange);
  const disp = buildDisplay(res, filter, state.dimension, state.measure);
  const total = state.dimension === 'none' ? res : sliceResult(series(ds, filter, state.measure, 'none'), filter.periodRange);
  fillStage(stage, res, disp, total);
  return root;
}

const kBand = (lo: number | null | undefined, hi: number | null | undefined): string => {
  if (lo == null || hi == null) return '—';
  // A pay bill runs to hundreds of millions; pay itself never reaches one.
  const big = lo >= 1e6, of = (v: number) => (big ? `£${v >= 1e8 ? Math.round(v / 1e6) : (v / 1e6).toFixed(1)}m` : `£${Math.round(v / 1000)}k`);
  const a = of(lo), b = of(hi);
  return a === b ? a : `${a}–${b}`;
};

/** Who the stage is about, in words: "digital, data and technology directors at DWP". */
function whoWords(): string {
  const RANK: [RegExp, string][] = [[/^SCS1/, 'deputy directors'], [/^SCS2/, 'directors'], [/^SCS3/, 'directors general'], [/^SCS4/, 'permanent secretaries']];
  const names = state.grades.map((i) => ds.meta.grades[i]).filter(Boolean).map((g) => RANK.find(([re]) => re.test(g))?.[1] ?? g);
  const people = names.length ? names.join(' and ') : state.tierB ? 'senior public officials' : 'senior civil servants';
  const fam = state.fam ? JOB_FAMILIES.find((f) => f.id === state.fam) : null;
  const kind = fam ? `${fam.label.toLowerCase()} ` : state.ddat === 1 ? 'digital, data and technology ' : state.policy === 1 ? 'policy ' : '';
  const profs = state.profs.map((i) => ds.meta.profs[i]).filter(Boolean);
  const orgs = state.depts.map((i) => ds.meta.orgs[i]?.id).filter(Boolean);
  const list = (a: string[], noun: string) => (a.length > 3 ? `${a.length} ${noun}` : a.join(' and '));
  return `${kind}${people}${profs.length ? ` in ${list(profs, 'professions')}` : ''}${orgs.length ? ` at ${list(orgs, 'organisations')}` : ''}`;
}

/** The figure and its sentence. Always the whole selection, never the largest group. */
/** The first period solid enough to compare with: the chart does not draw a band
 *  that rests on fewer than nFloor posts, so no sentence may lean on one. */
function firstSolidIdx(res: SeriesResult): number {
  const g = res.groups[0], fi = firstPopulatedIdx(res);
  if (!g || fi < 0 || !isBandedMeasure(res.notes.measure)) return fi;
  for (let i = fi; i < res.periods.length; i++) if (g.lo[i] != null && (g.n[i] ?? 0) >= res.notes.nFloor) return i;
  return -1;
}

/** With a split on, the ends of it: which group is highest and which lowest.
 *  Some departments file the whole pay range as the band. That has a very low
 *  edge and says nothing about pay, so a band over £20,000 wide is left out. */
function splitWords(res: SeriesResult, li: number, say: (g: SeriesGroup, i: number) => string): string {
  const banded = isBandedMeasure(res.notes.measure);
  const at = (g: SeriesGroup) => (banded ? g.lo[li] : g.values[li]);
  const solid = res.groups.filter((g) => at(g) != null && !/^(other$|other \/|not stated)/i.test(g.label) && (g.n[li] ?? 0) >= res.notes.nFloor
    && (!banded || (g.hi[li] ?? 0) - (g.lo[li] ?? 0) <= 20_000))
    .sort((a, b) => (at(b) as number) - (at(a) as number));
  if (solid.length < 2) return '';
  const top = solid[0], low = solid[solid.length - 1];
  if (at(top) === at(low)) return ` ${top.label} and ${low.label} are level.`;
  return ` Highest is ${top.label}, at ${say(top, li)}. Lowest is ${low.label}, at ${say(low, li)}.`;
}

function stageWords(res: SeriesResult, split: SeriesResult): { figure: string; line: string; at: string } {
  const g = res.groups[0], li = lastPopulatedIdx(res), fi = firstSolidIdx(res);
  if (!g || li < 0) return { figure: '—', line: `Nothing was filed for ${whoWords()} with these settings.`, at: '' };
  const m = res.notes.measure, banded = isBandedMeasure(m), at = res.periods[li], who = whoWords();
  const say = (x: SeriesGroup, i: number) => (banded ? kBand(x.lo[i], x.hi[i]) : measureFormat(m)(x.values[i] ?? null));
  const thin = banded && (g.n[li] ?? 0) < res.notes.nFloor ? ` That rests on ${num(g.n[li] ?? 0)} posts, too few to trust.` : '';
  const was = thin || (state.dimension !== 'none' && splitWords(split, split.periods.indexOf(at), say))
    || (fi >= 0 && fi < li ? ` In ${res.periods[fi]} it was ${say(g, fi)}${g.orgsFiled[fi] < g.orgsFiled[li] / 2 ? `, but only ${num(g.orgsFiled[fi])} ${g.orgsFiled[fi] === 1 ? 'body' : 'bodies'} had filed, against ${num(g.orgsFiled[li])} now` : ''}.` : '');
  const says = ({
    medianPay: `is the middle pay band for ${who} in ${at}.`,
    p75: `is the pay band a quarter of ${who} reach in ${at}.`,
    p25: `is the pay band three quarters of ${who} reach in ${at}.`,
    paybill: `a year is the base pay of the ${num(g.n[li] ?? 0)} posts that publish it, in ${at}. The other ${num(Math.max(0, (g.headcount[li] ?? 0) - (g.n[li] ?? 0)))} are not in it.`,
    headcount: `posts were filed for ${who} in ${at}.`,
    disclosureRate: `of posts for ${who} say what they pay in ${at}.`,
  } as Record<string, string>)[m] ?? `${measureLabel(m).toLowerCase()} for ${who} in ${at}.`;
  return { figure: say(g, li), line: says + was, at };
}

/** Stage height left for the chart, so figure, chart and notes meet the fold together. */
const chartHeight = (): number => (window.innerWidth < 980 ? 320 : Math.max(300, Math.min(620, window.innerHeight - 470)));

function fillStage(stage: HTMLElement, res: SeriesResult, disp: Display, totalRes: SeriesResult): void {
  const measure = res.notes.measure;
  const banded = isBandedMeasure(measure);
  const fmt = measureFormat(measure);
  const li = lastPopulatedIdx(res);
  const words = stageWords(totalRes, res);
  const single = disp.all.length === 1;
  const label = `${measureLabel(measure)}${state.dimension === 'none' ? '' : ` by ${dimensionLabel(state.dimension).toLowerCase()}`}`;
  const how = `${measureUnit(measure)} · ${state.realTerms ? `${facts.yearTo} prices` : 'cash'} · ${basisLabel(state.basis).toLowerCase()}`;

  const host = h('div', { class: 'chart-host' });
  const tableSlot = h('div', { class: 'hidden' }, [banded ? bandTable(res, disp.all, fmt) : pointTable(res, disp.all, fmt)]);
  const plate = h('div', { class: single ? 'stage-chart' : 'stage-chart plate' }, [host, tableSlot]);
  const toggle = h('button', {
    class: 'pbtn', type: 'button', 'aria-pressed': 'false',
    onClick: () => {
      const showTable = tableSlot.classList.contains('hidden');
      tableSlot.classList.toggle('hidden', !showTable);
      host.classList.toggle('hidden', showTable);
      plate.classList.toggle('plate', showTable || !single);
      toggle.textContent = showTable ? 'Show the chart' : 'Show the table';
      toggle.setAttribute('aria-pressed', String(showTable));
    },
  }, ['Show the table']);
  const legendItems = disp.drawn.map((x) => ({ key: x.key, label: x.label, color: x.color }));
  const note = banded && state.dimension !== 'none' ? 'Lines are the lower edge of each band. The table has both edges.' : '';

  const save = h('button', {
    class: 'pbtn', type: 'button',
    onClick: async () => {
      save.setAttribute('disabled', '');
      try {
        const blob = await posterBlob({
          stage, svg: host.querySelector('svg'), plate: !single, label: `${label} · ${how}`, figure: words.figure, line: words.line, note,
          source: `Source: gov.uk organograms to ${facts.dateTo}, Open Government Licence v3.0`,
          legend: legendItems.filter((x) => !hiddenSeries.has(x.key)),
        });
        download(blob, `scs-pay-${measure}-${state.dimension}.png`);
      } catch (err) { toast(`The picture could not be made: ${String(err)}`); }
      save.removeAttribute('disabled');
    },
  }, ['Save as a picture']);
  const keep = h('button', {
    class: 'pbtn', type: 'button',
    onClick: () => { keepView({ hash: encodeState({ ...state, tab: 'explore' }), figure: words.figure, line: words.line, ground: state.ground }); toast('Kept in this browser'); render(); },
  }, ['Keep this view']);

  append(stage, [
    h('div', { class: 'stage-top' }, [h('span', { class: 'plabel' }, [label]), h('span', { class: 'plabel' }, [how])]),
    h('div', { class: 'stage-words' }, [
      h('p', { class: 'stage-fig' }, [words.figure]),
      h('h1', { class: 'stage-line' }, [words.line]),
    ]),
    plate,
  ]);

  const nothingDrawable = banded && disp.drawn.every((x) => x.values.every((v) => v == null));
  if (li < 0 || nothingDrawable) {
    host.append(append(h('div', { class: 'fs-warn' }), [
      h('div', { class: 'label' }, ['Nothing to draw with these settings']),
      h('p', { class: 'rank-note' }, [
        nothingDrawable && li >= 0
          ? `No group has ${res.notes.nFloor} or more posts with published pay in any period, so there is no trend to draw. The table has every band; posts and pay published can still be charted.`
          : res.notes.caveats[0] ?? 'No organisation in scope filed anything in the selected periods.',
        state.basis === 'constant-scope'
          ? ' Same bodies throughout keeps only bodies that filed in every period: use yearly periods, fewer bodies, or "As published".'
          : ' Widen the scope or clear a filter.',
      ]),
    ]));
  } else if (banded && single) {
    // A point resting on too few published bands is not drawn, in the
    // channel as on the lines.
    const g = disp.all[0];
    const keepAt = (i: number) => (g.n[i] ?? 0) >= res.notes.nFloor;
    fanChart(host, {
      labels: res.periods, lo: g.lo.map((v, i) => (keepAt(i) ? v : null)), mid: new Array(res.periods.length).fill(null), hi: g.hi.map((v, i) => (keepAt(i) ? v : null)),
      color: colorFor(0), yFormat: fmt, height: chartHeight(),
      title: `${measureLabel(measure)} over time, as bounds`,
      desc: 'The channel runs from the lower to the upper edge of the published band.',
    });
  } else {
    const nAtLatest = disp.all.reduce((a, g) => a + (g.n[li] ?? 0), 0);
    lineChart(host, {
      labels: res.periods, series: disp.drawn, yFormat: fmt, yZero: !banded, height: chartHeight(),
      hiddenKeys: hiddenSeries, sampleSize: nAtLatest, nFloor: res.notes.nFloor, title: label,
      desc: banded ? 'Each line is the lower edge of that group\'s band; the table carries both edges.' : `${disp.drawn.map((x) => x.label).join(', ')}.`,
    });
  }
  if (!single) {
    plate.append(legend(legendItems, {
      hidden: hiddenSeries,
      onToggle: (key, off) => { if (off) hiddenSeries.add(key); else hiddenSeries.delete(key); render(); },
    }));
    const rank = rankControl(disp);
    if (rank) plate.append(rank);
  }
  const small = [
    note,
    disp.thinPoints ? `${num(disp.thinPoints)} point${disp.thinPoints === 1 ? '' : 's'} rest on fewer than ${res.notes.nFloor} published bands and are not drawn; they are in the table.` : '',
    disp.omitted.length ? `Not drawn, in the table: ${disp.omitted.join(', ')}.` : '',
  ].filter(Boolean);
  if (small.length) plate.append(h('p', { class: 'rank-note' }, [small.join(' ')]));

  const lim = limitsStrip(res, disp, li);
  append(stage, [
    h('div', { class: 'stage-acts' }, [save, keep, toggle]),
    readoutHud(totalRes, banded, fmt),
    lim.strip, lim.notes,
  ]);
}

// ---------------------------------------------------------------------------
// Explore by job family — counted from the post rows
//
// The cubes aggregate away the job title, so a family cannot be a cube
// filter. With a family selected, Explore loads the post shards and counts
// the series itself: the same one-filing-per-organisation-per-period rule,
// the same filters, the family's default phrases. Medians are edge by edge,
// as in the cubes. The trend floor drops to FAMILY_N_FLOOR because a family
// is a small population; every point still carries its n.
// ---------------------------------------------------------------------------

const FAMILY_N_FLOOR = 10;

function familyResult(rows: PostRow[], fam: JobFamily, measure: RowMeasure, dimension: Dimension): SeriesResult {
  const filter = toFilter({ constantScope: false });
  const pi = periodIndex(ds, filter.grain ?? BASELINE.grain);
  const meta = ds.meta;
  const tiers: Tier[] = state.tierB ? ['A', 'B'] : ['A'];
  const split = tiers.length > 1;
  const spans = meta.orgs.map((o) => ({ id: o.id, successors: o.successors }));

  // which (org, dateIdx) is the chosen filing for which period
  const chosenAt = new Map<string, number>();
  pi.periods.forEach((_p, p) => {
    const filed = meta.orgs.filter((o, oi) => tiers.includes(o.tier) && pi.chosen[oi][p] >= 0).map((o) => o.id);
    const keep = new Set(dropSuperseded(filed, spans));
    meta.orgs.forEach((o, oi) => { if (keep.has(o.id)) chosenAt.set(`${o.id}|${pi.chosen[oi][p]}`, p); });
  });

  const terms = familyTerms(fam);
  const parentOf = parentTitleOf(rows);
  const cache = new Map<string, boolean>();
  const orgById = new Map(meta.orgs.map((o, i) => [o.id, { o, i }]));
  const labels = new Map<string, string>();
  const input: (PayRow & { group: string; period: number })[] = [];
  for (const r of rows) {
    const period = chosenAt.get(`${r.org}|${r.dateIdx}`);
    if (period == null) continue;
    const oi = orgById.get(r.org);
    if (!oi) continue;
    if (filter.orgs && !filter.orgs.has(oi.i)) continue;
    if (filter.grades ? !filter.grades.has(r.band) : NON_SCS_GRADES.includes(r.grade)) continue;
    if (filter.profs && !filter.profs.has(r.prof)) continue;
    if (filter.ddat === true && !r.ddat) continue;
    if (filter.policy === true && !r.pol) continue;
    const parentTitle = parentOf(r);
    const k = `${r.title}\u0000${r.unit ?? ''}\u0000${r.profession}\u0000${parentTitle ?? ''}`;
    let hit = cache.get(k);
    if (hit === undefined) { hit = !!matchPost({ title: r.title, unit: r.unit, profession: r.profession, parentTitle }, terms, fam.profs, fam.core); cache.set(k, hit); }
    if (!hit) continue;

    let key: string, label: string;
    switch (dimension) {
      case 'grade': key = `g${r.band}`; label = r.grade; break;
      case 'department': case 'organisation': key = r.org; label = oi.o.name; break;
      case 'profession': key = `p${r.prof}`; label = r.profession; break;
      case 'ddatPolicy': key = r.ddat ? 'ddat' : r.pol ? 'policy' : 'other'; label = r.ddat ? 'DDaT roles' : r.pol ? 'Policy roles' : 'Other roles'; break;
      case 'family': key = `f${oi.o.family}`; label = oi.o.family; break;
      default: key = 'all'; label = fam.label;
    }
    if (split) { key += `|${oi.o.tier}`; label += oi.o.tier === 'B' ? ' (wider sector)' : ' (SCS)'; }
    labels.set(key, label);
    input.push({ org: r.org, dateIdx: r.dateIdx, status: r.status, disclosed: r.disclosed, floor: r.floor, ceil: r.ceil, group: key, period });
  }

  const cpih = meta.cpih.index;
  const cpihYears = Object.keys(cpih).map(Number).sort((a, b) => a - b);
  const baseYear = cpihYears.length ? cpihYears[cpihYears.length - 1] : null;
  const nominalYears = new Set<number>();
  const deflator = (p: number) => {
    if (!state.realTerms || baseYear == null || measure === 'headcount' || measure === 'disclosureRate') return 1;
    const y = pi.periods[p].year;
    const idx = cpih[String(y)];
    if (idx == null) { nominalYears.add(y); return 1; }
    return cpih[String(baseYear)] / idx;
  };
  const groups: SeriesGroup[] = rowSeries({ rows: input, periods: pi.periods.length, measure, deflator }).map((g) => ({
    ...g,
    label: labels.get(g.key) ?? g.key,
    thin: g.n.map((n) => n < FAMILY_N_FLOOR),
  }));

  const notes = { ...series(ds, filter, isBandedMeasure(measure) ? 'medianPay' : measure, 'none').notes };
  return {
    periods: pi.periods.map((p) => p.label),
    periodKeys: pi.periods.map((p) => p.key),
    periodEnds: pi.periods.map((p) => p.end),
    groups,
    notes: {
      ...notes,
      measure, banded: isBandedMeasure(measure), nFloor: FAMILY_N_FLOOR,
      reweighted: false, reweightCoverage: [], constantScope: false, constantScopeRequested: false,
      realTerms: state.realTerms && isBandedMeasure(measure), baseYear,
      nominalYears: [...nominalYears].sort(),
      caveats: [
        `Job family "${fam.label}": counted from the post records, matched on the family's default phrases `
        + '(title, then unit, then the post reported to, then profession). Tune the phrases on the Similar roles tab.',
        `A point needs ${FAMILY_N_FLOOR} posts with published pay to be drawn — lower than the ${N_FLOOR} the whole-corpus views use, because a family is a small population.`,
        ...(state.basis !== 'raw' ? ['The grade-reweighted and constant-scope bases apply to whole-corpus views only; this view is as published.'] : []),
      ],
    },
  };
}

function familyStage(stage: HTMLElement, fam: JobFamily): void {
  const status = h('div', { class: 'beat-status' });
  stage.append(status);
  if (!(ROW_MEASURES as string[]).includes(state.measure)) {
    append(stage, [
      h('h1', { class: 'stage-line' }, [`${measureLabel(state.measure)} is not available for a job family.`]),
      h('p', { class: 'rank-note' }, ['It needs totals that are not kept by job title. Choose the middle band, a quartile, posts or pay published, or clear the job family.']),
    ]);
    return;
  }
  const measure = state.measure as RowMeasure;
  const token = renderToken;
  loadTierRows(state.tierB ? ['A', 'B'] : ['A'], status).then((rows) => {
    if (token !== renderToken) return;
    const filter = toFilter({ constantScope: false });
    const res = familyResult(rows, fam, measure, state.dimension);
    const total = state.dimension === 'none' ? res : familyResult(rows, fam, measure, 'none');
    fillStage(stage, res, buildDisplay(res, filter, state.dimension, measure, false), total);
  }).catch((err) => {
    if (token === renderToken) clear(status).append(h('span', {}, [`Could not load the post records: ${String(err)}`]));
  });
}

const MEASURES: [Measure, string, string][] = [
  ['medianPay', 'Middle pay band', 'The post in the middle, of those that publish pay.'],
  ['p75', 'Upper quartile', 'A quarter are paid this or more.'],
  ['p25', 'Lower quartile', 'A quarter are paid this or less.'],
  ['headcount', 'Posts', 'How many posts were filed.'],
  ['disclosureRate', 'Pay published', 'The share of posts that say what they pay.'],
  ['paybill', 'Published pay bill', 'Base pay added up, for the posts that publish it.'],
];
const DIMENSIONS: [Dimension, string][] = [
  ['none', 'Nothing'], ['grade', 'Grade'], ['department', 'Organisation'], ['profession', 'Profession'],
  ['ddatPolicy', 'Digital against policy'], ['family', 'Department family'],
];
const BASES: [Basis, string, string][] = [
  ['raw', 'As published', 'The bands exactly as filed.'],
  ['reweighted', 'Grade-reweighted', 'Corrects for junior posts hiding their pay more often.'],
  ['constant-scope', 'Same bodies throughout', 'Only bodies that filed in every period.'],
];
const GROUND_NAME: Record<Ground, string> = { ink: 'Night', cream: 'Cream', orange: 'Orange', petrol: 'Petrol', pale: 'Pale blue', olive: 'Olive', sky: 'Deep sky' };

const gradeIdx = (re: RegExp): number[] => ds.meta.grades.map((g, i) => (re.test(g) ? i : -1)).filter((i) => i >= 0);

/** Questions worth starting from. Each one sets the whole panel. */
function presets(): { label: string; to: Partial<AppState> }[] {
  return [
    { label: 'What digital directors are paid', to: { measure: 'medianPay', ddat: 1, grades: gradeIdx(/^SCS2/), ground: 'petrol' } },
    { label: 'Digital against policy', to: { measure: 'medianPay', dimension: 'ddatPolicy', ground: 'sky' } },
    { label: 'Pay at each grade', to: { measure: 'medianPay', dimension: 'grade', ground: 'olive' } },
    { label: 'What pay is worth after inflation', to: { measure: 'medianPay', realTerms: true, ground: 'orange' } },
    { label: 'Who publishes their pay', to: { measure: 'disclosureRate', dimension: 'department', ground: 'ink' } },
    { label: 'The pay that is published, added up', to: { measure: 'paybill', ground: 'pale' } },
  ];
}

const sameView = (to: Partial<AppState>): boolean => {
  const want = { ...BLANK, ...to } as Record<string, unknown>, have = state as unknown as Record<string, unknown>;
  return Object.keys(want).every((key) => JSON.stringify(want[key]) === JSON.stringify(have[key]));
};

function studioPanel(): HTMLElement {
  const set = (to: Partial<AppState>) => { hiddenSeries.clear(); update(to); };
  const opt = (k: string, label: string, on: boolean, act: () => void, hint?: string, title?: string) => h('button', {
    class: `opt${hint ? ' opt-wide' : ''}`, type: 'button', 'aria-pressed': String(on), 'data-k': k, title, onClick: act,
  }, hint ? [h('b', {}, [label]), h('span', {}, [hint])] : [label]);
  const group = (id: string, name: string, value: string, body: (Node | null)[]) => {
    const d = h('details', { class: 'pgroup', open: openGroups.has(id) }, [
      h('summary', { 'data-k': `g-${id}` }, [h('span', { class: 'pg-name' }, [name]), h('span', { class: 'pg-value' }, [value])]),
      append(h('div', { class: 'pg-body' }), body),
    ]);
    d.addEventListener('toggle', () => { if (d.open) openGroups.add(id); else openGroups.delete(id); });
    return d;
  };
  const opts = (kids: HTMLElement[], cls = '') => h('div', { class: `opts ${cls}` }, kids);
  const sub = (t: string) => h('p', { class: 'pg-sub' }, [t]);

  const start = presets(), current = start.find((p) => sameView(p.to));
  const kept = keptViews();
  const count = [state.depts, state.profs, state.grades].reduce((a, b) => a + b.length, 0) + (state.ddat ? 1 : 0) + (state.policy ? 1 : 0) + (state.fam ? 1 : 0) + (state.tierB ? 1 : 0);
  const fam = JOB_FAMILIES.find((f) => f.id === state.fam);
  const GRAINS: Grain[] = ['year', 'half', 'quarter', 'date'];

  return h('aside', { class: 'panel', 'aria-label': 'Settings' }, [
    ...(kept.length ? [group('kept', 'Kept', `${kept.length}`, [
      h('div', { class: 'tray' }, kept.map((v) => h('div', { class: 'kept', 'data-ground': v.ground }, [
        h('button', { class: 'kept-open', type: 'button', onClick: () => { const to = decodeState(v.hash); if (to) set({ ...to, tab: 'explore' }); } }, [h('b', {}, [v.figure]), h('span', {}, [v.line])]),
        h('button', { class: 'kept-x', type: 'button', 'aria-label': `Remove: ${v.line}`, onClick: () => { dropView(v.hash); render(); } }, ['×']),
      ]))),
    ])] : []),
    group('start', 'Start from', current?.label ?? 'Your own', [opts(start.map((p, i) => opt(`start-${i}`, p.label, p === current, () => set({ ...BLANK, ...p.to }))), 'opts-col')]),
    group('what', 'Show', MEASURES.find(([m]) => m === state.measure)?.[1] ?? measureLabel(state.measure), [
      opts(MEASURES.map(([m, l, hint]) => opt(`m-${m}`, l, state.measure === m, () => update({ measure: m }), hint)), 'opts-col'),
    ]),
    group('split', 'Split by', DIMENSIONS.find(([d]) => d === state.dimension)?.[1] ?? '', [
      opts(DIMENSIONS.map(([d, l]) => opt(`d-${d}`, l, state.dimension === d, () => set({ dimension: d })))),
    ]),
    group('who', 'Who', count ? `${count} chosen` : 'Everyone', [
      sub('Role'),
      opts([
        opt('r-all', 'Every role', !state.ddat && !state.policy, () => update({ ddat: 0, policy: 0 })),
        opt('r-ddat', 'Digital, data and technology', state.ddat === 1, () => update({ ddat: 1, policy: 0 })),
        opt('r-pol', 'Policy', state.policy === 1, () => update({ policy: 1, ddat: 0 })),
      ]),
      sub('Grade'),
      opts(ds.meta.grades.map((g, i) => opt(`gr-${i}`, g, state.grades.includes(i), () => update({ grades: toggleIn(state.grades, i) })))),
      sub('Population'), populationSeg(),
      count ? h('button', { class: 'opt-clear', type: 'button', 'data-k': 'who-clear', onClick: () => update({ depts: [], profs: [], grades: [], ddat: 0, policy: 0, fam: '', tierB: false }) }, ['Back to everyone']) : null,
    ]),
    group('orgs', 'Organisations', state.depts.length ? `${state.depts.length} chosen` : 'All', [
      opts(ds.meta.orgs.filter((o) => state.tierB || o.tier === 'A').map((o) => { const i = ds.orgIdx.get(o.id)!; return opt(`o-${i}`, o.id, state.depts.includes(i), () => update({ depts: toggleIn(state.depts, i) }), undefined, o.name); })),
    ]),
    group('profs', 'Professions', state.profs.length ? `${state.profs.length} chosen` : 'All', [
      opts(ds.meta.profs.map((p, i) => opt(`p-${i}`, p, state.profs.includes(i), () => update({ profs: toggleIn(state.profs, i) })))),
    ]),
    group('fam', 'Job family', fam?.label ?? 'All', [
      sub('Counted from job titles, so it loads every post first.'),
      opts([opt('f-none', 'All', !state.fam, () => set({ fam: '' })), ...JOB_FAMILIES.map((f) => opt(`f-${f.id}`, f.label, state.fam === f.id, () => set({ fam: f.id })))], 'opts-col'),
    ]),
    group('how', 'How', `${state.realTerms ? `${facts.yearTo} prices` : 'Cash'} · ${GRAIN_LABEL[state.grain].toLowerCase()}`, [
      sub('Money'),
      opts([opt('c-cash', 'Cash', !state.realTerms, () => update({ realTerms: false })), opt('c-real', `${facts.yearTo} prices`, state.realTerms, () => update({ realTerms: true }))]),
      sub('Basis'),
      opts(BASES.map(([b, l, hint]) => opt(`b-${b}`, l, state.basis === b, () => update({ basis: b }), hint)), 'opts-col'),
      sub('One point for each'),
      opts(GRAINS.map((g) => opt(`t-${g}`, GRAIN_LABEL[g], state.grain === g, () => update({ grain: g })))),
    ]),
    group('look', 'Colour', GROUND_NAME[state.ground], [
      h('div', { class: 'swatches' }, GROUNDS.map((g) => h('button', { class: 'swatch', type: 'button', 'data-ground': g, 'data-k': `l-${g}`, 'aria-pressed': String(state.ground === g), 'aria-label': GROUND_NAME[g], title: GROUND_NAME[g], onClick: () => update({ ground: g }) }))),
    ]),
  ]);
}

/** Beside the figure: how far it has moved, and how much of the population it rests on. */
function readoutHud(totalRes: SeriesResult, banded: boolean, fmt: (n: number | null) => string): HTMLElement {
  const g = totalRes.groups[0];
  const tli = lastPopulatedIdx(totalRes), tfi = firstSolidIdx(totalRes);
  const change = g && tfi >= 0
    ? banded
      ? pctBand(pctChange(g.lo[tfi], g.lo[tli]), pctChange(g.hi[tfi], g.hi[tli]))
      : pct(pctChange(g.values[tfi] ?? null, g.values[tli] ?? null))
    : '—';

  // A pay bill that "grew 1,586%" grew because one body filed in 2010 and
  // eleven file now. The percentage is arithmetically right and materially
  // meaningless, so the tile never prints it without the membership beside it;
  // the constant-scope basis is the lever that actually removes the effect.
  const filedFrom = g && tfi >= 0 ? (g.orgsFiled[tfi] ?? 0) : 0;
  const filedTo = g && tli >= 0 ? (g.orgsFiled[tli] ?? 0) : 0;
  const tile = (label: string, value: string, note?: string) => append(h('div', {}), [
    h('div', { class: 'plabel' }, [label]), h('b', {}, [value]), note ? h('p', {}, [note]) : null,
  ]);
  const isRate = state.measure === 'disclosureRate';
  return h('div', { class: 'stage-facts' }, [
    tile(`Change since ${tfi >= 0 ? totalRes.periods[tfi] : '—'}`, change,
      filedFrom > 0 && filedTo > 0 && filedFrom !== filedTo ? `${num(filedFrom)} ${filedFrom === 1 ? 'body' : 'bodies'} filed then and ${num(filedTo)} now, so who is counted moved too.` : undefined),
    isRate ? tile('Posts filed', num(g ? g.headcount[tli] : null)) : tile('Pay published', share(g ? g.disclosureRate[tli] : null), `of ${num(g ? g.headcount[tli] : null)} posts filed`),
    banded && g ? tile('Rests on', `${num(g.n[tli])} posts`, 'with a published band') : tile('Highest', g ? fmt(Math.max(...g.values.filter((v): v is number => v != null))) : '—', 'in any period shown'),
  ]);
}

function limitsStrip(res: SeriesResult, disp: Display, li: number): { strip: HTMLElement; notes: HTMLElement } {
  const notes = res.notes;
  const n = li >= 0 ? disp.all.reduce((a, g) => a + (g.n[li] ?? 0), 0) : 0;
  const hc = li >= 0 ? disp.all.reduce((a, g) => a + (g.headcount[li] ?? 0), 0) : 0;
  const thin = n > 0 && n < notes.nFloor;

  // Disclosure is the share of the published population that published a band,
  // and it must not be read off `n`: for a point measure n IS the headcount,
  // which would print a confident 100% over a population two thirds of which
  // withheld its pay.
  const disclosed = li >= 0
    ? disp.all.reduce((a, g) => a + (g.disclosureRate[li] ?? 0) * (g.headcount[li] ?? 0), 0)
    : 0;
  const trueDisclosure = hc > 0 ? disclosed / hc : null;

  const strip = h('div', { class: 'fs-transport fs-limits', role: 'note', 'aria-label': 'Limits' });
  strip.append(h('div', { class: 'row' }, [
    h('span', {}, [h('b', {}, [`n = ${num(n)}`]), ` ${notes.banded ? 'posts with a published band' : 'posts'} under this filter${thin ? ` — below the floor of ${notes.nFloor}` : ''}`]),
    // NOT "± £2,500". A tolerance about a midpoint is precisely the invented
    // figure beat 03 refuses: there is no midpoint in this data, only edges.
    notes.banded ? h('span', {}, [`${gbp(ds.binWidth)} band, floor and ceiling — no midpoint`]) : h('span', {}, ['counts, not pay: no band uncertainty']),
    h('span', {}, [`disclosure ${share(trueDisclosure)}`]),
    h('span', {}, [notes.realTerms ? `real terms, ${notes.baseYear} £` : 'cash terms']),
    h('span', {}, [`${notes.tier === 'AB' ? 'Tier A + B' : 'Tier A'} · ${notes.scsOnly ? 'SCS grades only' : 'all published grades'}`]),
    h('span', {}, [`source: gov.uk organograms [1] · as at ${facts.dateTo} · built ${facts.generated}`]),
  ]));

  const extra: string[] = [];
  const openNote = openPeriodNote(res, disp.all.length === 1 ? disp.all[0] : undefined);
  if (openNote) extra.push(openNote);
  if (notes.reweighted) {
    const cov = notes.reweightCoverage[li];
    extra.push(`Grade-reweighted: the disclosed distribution projected onto the published grade mix, covering ${share(cov)} of published headcount at this period.`);
  }
  if (notes.constantScope) {
    if (state.basis === 'constant-scope' && res.periods.length) {
      extra.push(
        `Constant scope narrows the range to ${res.periods[0]}–${res.periods[res.periods.length - 1]}: the window that keeps the most bodies filing in every single period at this grain. Outside it no body files without a gap, so a total either changes composition or does not exist.`,
      );
    }
  }
  if (notes.tierSplit) extra.push('Tier B is grouped separately and never summed into an SCS figure.');
  if (notes.lineageDrops.length) extra.push(`${notes.lineageDrops.length} predecessor/successor overlaps were refused rather than double-counted.`);
  if (notes.nominalYears.length) extra.push(`No published CPIH for ${notes.nominalYears.join(', ')}, so ${notes.nominalYears.length === 1 ? 'that year is' : 'those years are'} left nominal rather than deflated against a fabricated index.`);
  if (notes.droppedSnapshots) extra.push(`${num(notes.droppedSnapshots)} filings sit behind the chosen one for their period at this grain; coarsen or refine the period lever to reach them.`);
  if (notes.cpihWarning) extra.push(notes.cpihWarning);
  const rn = rankNote(disp);
  if (rn) extra.push(rn);
  extra.push(cadenceNote(notes.grain));
  extra.push(...notes.caveats);

  // The prose does NOT live inside the strip. The strip is absolutely
  // positioned at a fixed 84px inside a fixed-height instrument, so every
  // caveat longer than two lines was ending mid-sentence behind an invisible
  // internal scroll — on the one surface whose whole point is that you cannot
  // avoid seeing the caveat. It goes in normal flow underneath instead, where
  // nothing can clip it.
  const notesBlock = h('div', { class: 'fs-instrument-notes' });
  if (extra.length) {
    notesBlock.append(h('details', {}, [
      h('summary', { class: 'metric-label' }, [`Notes on this view (${extra.length})`]),
      h('ul', { class: 'limits-list' }, extra.map((t) => h('li', {}, [t]))),
    ]));
  }

  return { strip, notes: notesBlock };
}

// ---------------------------------------------------------------------------
// The post ledger — one row per post, not one row per snapshot
//
// The retired notable.json rendered one row per snapshot per post, so the
// Cabinet Secretary appeared about twenty times and read as twenty people.
// Everything here groups to a post identity first — (organisation, Post Unique
// Reference, job title), falling back to (organisation, title, unit) where the
// publisher gave no usable reference — so a post appears once, with a pay
// trajectory. It is behind a button because the shards are ~15 MB in total and
// none of it is first paint.
// ---------------------------------------------------------------------------

const LEDGER_PAGE = 40;

function postLedger(): HTMLElement {
  const wrap = h('div', { class: 'card' });
  wrap.append(h('div', { class: 'card-head' }, [append(h('div', {}), [
    h('h3', {}, ['Post ledger']),
    h('div', { class: 'card-sub' }, ['One row per post with its pay trajectory. Ranked on the published pay floor; posts in the same band are tied.']),
  ])]));
  const selected = state.depts.length
    ? state.depts.map((i) => ds.meta.orgs[i]).filter(Boolean).map((o) => o.id)
    : ds.meta.orgs.filter((o) => o.tier === 'A').map((o) => o.id);
  const rowsExpected = ds.meta.coverage
    .filter((c) => selected.includes(c.org))
    .reduce((a, c) => a + c.posts, 0);

  const controls = h('div', { class: 'beat-controls' });
  const status = h('div', { class: 'beat-status' });
  const body = h('div', {});
  wrap.append(controls, status, body);

  const loadBtn = h('button', { class: 'chip', type: 'button' }, [
    `Load post records — ${selected.length} organisation${selected.length === 1 ? '' : 's'}, about ${num(rowsExpected)} rows`,
  ]);
  controls.append(loadBtn);
  status.append(h('span', {}, [
    state.depts.length
      ? 'Covers the organisations in the filter.'
      : 'No organisation filter is set, so this covers every Tier A organisation.',
  ]));

  loadBtn.addEventListener('click', async () => {
    const token = renderToken;
    loadBtn.remove();
    const rows: PostRow[] = [];
    const failed: string[] = [];
    let done = 0;
    const tick = () => {
      clear(status).append(
        h('span', { class: 'spin' }),
        h('span', {}, [`Loading post records… ${done} of ${selected.length} organisations`]),
      );
    };
    tick();
    const queue = [...selected];
    const worker = async () => {
      for (;;) {
        const id = queue.shift();
        if (!id) return;
        try { rows.push(...await loadPosts(ds, id)); } catch { failed.push(id); }
        done++; tick();
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, selected.length) }, worker));
    if (token !== renderToken) return;

    const groups = groupPosts(rows);
    const openEdge = rows.filter((r) => r.disclosed && ((r.floor == null) !== (r.ceil == null))).length;
    clear(status).append(h('span', {}, [
      `${num(groups.length)} distinct posts from ${num(rows.length)} published rows across `
      + `${selected.length - failed.length} organisation${selected.length - failed.length === 1 ? '' : 's'}`
      + `${failed.length ? `; ${failed.length} shard${failed.length === 1 ? '' : 's'} failed to load (${failed.join(', ')})` : ''}. `
      + `${num(openEdge)} rows publish one edge of their band only and carry no comparable pay figure.`,
    ]));
    clear(body).append(ledgerTable(groups));
  });

  // The Posts tab exists to show this; loading is no longer a separate step.
  loadBtn.click();
  return wrap;
}

function ledgerTable(groups: PostGroup[]): HTMLElement {
  const orgName = (id: string) => ds.meta.orgs.find((o) => o.id === id)?.name ?? id;
  const orgIds = [...new Set(groups.map((g) => g.org))].sort((a, b) => orgName(a).localeCompare(orgName(b)));
  const gradeNames = [...new Set(groups.map((g) => g.grade))]
    .sort((a, b) => ds.meta.grades.indexOf(a) - ds.meta.grades.indexOf(b));

  // A grade chosen elsewhere (Explore, Similar roles) opens the ledger on it.
  let text = '', org = '', disclosedOnly = true, scsOnly = true;
  let grade = state.grades.length === 1 ? ds.meta.grades[state.grades[0]] ?? '' : '';
  let famId = state.fam;
  const famHit = new Map<string, boolean>();
  const inFamily = (g: PostGroup): boolean => {
    const f = JOB_FAMILIES.find((x) => x.id === famId);
    if (!f) return true;
    let v = famHit.get(g.key);
    if (v === undefined) {
      v = !!matchPost({ title: g.title, unit: g.unit, profession: g.profession }, familyTerms(f), f.profs, f.core);
      famHit.set(g.key, v);
    }
    return v;
  };
  let sort: PostSort = 'latestFloor';
  let page = 0;

  const controls = h('div', { class: 'beat-controls' });
  const search = h('input', {
    class: 'beat-field', type: 'search', placeholder: 'Search a name, job title, unit or organisation…',
    'aria-label': 'Search by post-holder name, job title, unit or organisation', style: { flex: '1 1 220px' },
  }) as HTMLInputElement;
  const orgSel = h('select', { class: 'beat-field', 'aria-label': 'Organisation' }) as HTMLSelectElement;
  orgSel.append(new Option('All organisations', ''));
  for (const id of orgIds) orgSel.append(new Option(orgName(id), id));
  const gradeSel = h('select', { class: 'beat-field', 'aria-label': 'Grade' }) as HTMLSelectElement;
  gradeSel.append(new Option('All grades', ''));
  for (const g of gradeNames) gradeSel.append(new Option(g, g));
  const sortSel = h('select', { class: 'beat-field', 'aria-label': 'Sort by' }) as HTMLSelectElement;
  for (const [v, l] of [
    ['latestFloor', 'Sort: latest pay floor'],
    ['peakCeil', 'Sort: highest ceiling ever'],
    ['snapshots', 'Sort: most filings'],
    ['title', 'Sort: job title'],
  ] as [PostSort, string][]) sortSel.append(new Option(l, v));
  const discChip = h('button', { class: 'chip on', type: 'button', 'aria-pressed': 'true' }, ['Pay published only']);
  const scsChip = h('button', { class: 'chip on', type: 'button', 'aria-pressed': 'true' }, ['SCS grades only']);
  gradeSel.value = grade;
  const famSel = h('select', { class: 'beat-field', 'aria-label': 'Job family' }) as HTMLSelectElement;
  famSel.append(new Option('All job families', ''));
  for (const f of JOB_FAMILIES) famSel.append(new Option(f.label, f.id, f.id === famId, f.id === famId));
  famSel.addEventListener('change', () => { famId = famSel.value; famHit.clear(); page = 0; draw(); });
  controls.append(search, famSel, orgSel, gradeSel, sortSel, discChip, scsChip);

  const host = h('div', {});
  const foot = h('div', { class: 'rank-note' });

  const draw = () => {
    const matched = searchPosts(groups, { text, orgs: org ? [org] : null, bands: null, disclosedOnly, scsOnly, sort })
      .filter((g) => (!grade || g.grade === grade) && inFamily(g));
    const shown = matched.slice(0, (page + 1) * LEDGER_PAGE);

    // One scale for every sparkline on screen, so two rows can be compared.
    let smin = Infinity, smax = -Infinity;
    for (const g of shown) {
      for (const p of g.points) {
        if (p.floor != null) { smin = Math.min(smin, p.floor); smax = Math.max(smax, p.floor); }
        if (p.ceil != null) { smin = Math.min(smin, p.ceil); smax = Math.max(smax, p.ceil); }
      }
    }
    if (!Number.isFinite(smin)) { smin = 0; smax = 1; }

    const table = h('table', { class: 'records-table' });
    table.append(h('thead', {}, [h('tr', {}, [
      h('th', { scope: 'col' }, ['Job title']),
      h('th', { scope: 'col' }, ['Post-holder']),
      h('th', { scope: 'col' }, ['Organisation']),
      h('th', { scope: 'col' }, ['Grade']),
      h('th', { scope: 'col' }, ['Profession']),
      h('th', { scope: 'col' }, ['Filings']),
      h('th', { scope: 'col' }, ['Trajectory (shared scale)']),
      h('th', { scope: 'col', style: { textAlign: 'right' } }, ['Latest published band']),
    ])]));
    const tb = h('tbody', {});
    for (const g of shown) {
      const flags = h('span', {}, [
        ...(g.ddat ? [h('span', { class: 'pill ddat' }, ['DDaT'])] : []),
        ...(g.pol ? [h('span', { class: 'pill policy' }, ['Policy'])] : []),
        ...(g.identity === 'title-unit'
          ? [h('span', { class: 'pill', title: 'No usable Post Unique Reference was published; identity falls back to title and unit.' }, ['no PUR'])]
          : []),
      ]);
      tb.append(h('tr', {}, [
        h('td', {}, [
          h('div', {}, [g.title || '—', ' ', flags]),
          ...(g.unit ? [h('div', { class: 'metric-delta' }, [g.unit])] : []),
        ]),
        // A post outlives the people in it: show who holds it now, and say how
        // many held it before rather than implying the current holder is the
        // only one the record knows about.
        h('td', {}, [
          h('div', {}, [g.holder ?? h('span', { class: 'metric-delta' }, [
            g.last.status === 'vacant' ? 'vacant' : g.last.status === 'eliminated' ? 'post eliminated' : 'name not published',
          ])]),
          ...(g.holders.length > 1
            ? [h('div', { class: 'metric-delta', title: g.holders.join(' → ') }, [`${num(g.holders.length)} holders since ${g.first.date.slice(0, 4)}`])]
            : []),
        ]),
        h('td', {}, [g.suborg && g.suborg !== orgName(g.org) ? `${orgName(g.org)} — ${g.suborg}` : orgName(g.org)]),
        h('td', {}, [g.grade + (g.variant ? ` · ${g.variant}` : '')]),
        h('td', {}, [g.profession]),
        h('td', {}, [num(g.snapshots)]),
        h('td', {}, [sparkline(g, smin, smax)]),
        h('td', { class: 'money' }, [
          g.latest ? `${gbp(g.latest.lo)}–${gbp(g.latest.hi)}` : 'withheld',
          ...(g.latestDate ? [h('div', { class: 'metric-delta' }, [g.latestDate])] : []),
        ]),
      ]));
    }
    table.append(tb);
    clear(host).append(h('div', { class: 'table-scroll', style: { maxHeight: '620px' } }, [table]));

    clear(foot).append(h('span', {}, [
      `${num(shown.length)} of ${num(matched.length)} matching posts, from ${num(groups.length)} loaded. `
      + 'Bands print exactly as the department published them — nothing in this table is rounded. '
      + 'Posts sharing a floor are tied, not ranked. '
      + 'Post-holder names are published by the department in the same release as the pay band, '
      + 'under the Open Government Licence; about a quarter of senior posts are filed with one. '
      + 'A blank name is the department declining to publish it, not an empty post.',
    ]));
    if (shown.length < matched.length) {
      const more = h('button', { class: 'chip', type: 'button', style: { marginTop: '10px' } }, ['Show more']);
      more.addEventListener('click', () => { page++; draw(); });
      foot.append(more);
    }
  };

  search.addEventListener('input', () => { text = search.value.trim(); page = 0; draw(); });
  orgSel.addEventListener('change', () => { org = orgSel.value; page = 0; draw(); });
  gradeSel.addEventListener('change', () => { grade = gradeSel.value; page = 0; draw(); });
  sortSel.addEventListener('change', () => { sort = sortSel.value as PostSort; page = 0; draw(); });
  discChip.addEventListener('click', () => {
    disclosedOnly = !disclosedOnly;
    discChip.classList.toggle('on', disclosedOnly);
    discChip.setAttribute('aria-pressed', String(disclosedOnly));
    page = 0; draw();
  });
  scsChip.addEventListener('click', () => {
    scsOnly = !scsOnly;
    scsChip.classList.toggle('on', scsOnly);
    scsChip.setAttribute('aria-pressed', String(scsOnly));
    page = 0; draw();
  });
  draw();

  return h('div', {}, [
    controls, host, foot,
    h('p', { class: 'rank-note' }, [
      'Sparklines share one vertical scale across the rows on screen, so two posts can be compared; a flat line means the '
      + 'published band did not move. Where a filing withheld the pay there is a break in the ribbon, not a straight line '
      + `through it. "SCS grades only" drops ${NON_SCS_GRADES.join(', ')} — the four SCS bands and an unstated SCS band are `
      + 'what this study calls Senior Civil Service.',
    ]),
  ]);
}

// ---------------------------------------------------------------------------
// Similar roles — "what does a job like this pay, and how has that moved?"
//
// The matching rules live in roles.ts. This block reads a described role,
// shows the job family it was mapped to as switchable phrases with their match
// counts, then averages the published bands of every matching post: now (each
// organisation's latest filing) and year by year (one filing per organisation
// per year, the same most-complete-filing rule every other series uses).
// ---------------------------------------------------------------------------

const ROLE_CURRENT_MONTHS = 18;
const ROLE_N_FLOOR = 5;
const ROLE_PAGE = 40;

interface RoleHit { row: PostRow; term: string; basis: MatchBasis }

/** Load every post shard for the given tiers, reporting progress into `status`. */
async function loadTierRows(tiers: Tier[], status: HTMLElement): Promise<PostRow[]> {
  const ids = ds.meta.orgs.filter((o) => tiers.includes(o.tier)).map((o) => o.id);
  const out: PostRow[] = [];
  const failed: string[] = [];
  let done = 0;
  const tick = () => clear(status).append(
    h('span', { class: 'spin' }),
    h('span', {}, [`Loading post records… ${done} of ${ids.length} organisations`]),
  );
  tick();
  const queue = [...ids];
  const worker = async () => {
    for (;;) {
      const id = queue.shift();
      if (!id) return;
      try { out.push(...await loadPosts(ds, id)); } catch { failed.push(id); }
      done++; tick();
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker));
  clear(status);
  if (failed.length) status.append(h('span', {}, [`${failed.length} shard${failed.length === 1 ? '' : 's'} failed to load (${failed.join(', ')}); figures exclude them.`]));
  return out;
}

/** The title of the post each row reports to, from the same filing. */
function parentTitleOf(rows: PostRow[]): (r: PostRow) => string | null {
  const byPur = new Map<string, string>();
  for (const r of rows) if (r.pur) byPur.set(`${r.org}|${r.dateIdx}|${r.pur}`, r.title);
  return (r) => (r.reportsTo ? byPur.get(`${r.org}|${r.dateIdx}|${r.reportsTo}`) ?? null : null);
}

const familyTerms = (f: JobFamily) => [...f.core, ...f.related];

/** Similar-roles choices survive a re-render (the topbar toggle re-renders the page). */
const roleUi: { familyId: string | null; own: string; off: Set<string>; grade: string } = {
  familyId: null, own: '', off: new Set(), grade: '',
};

const ROLE_TRIES = ['Chief data officer', 'Director of digital', 'Chief technology officer', 'Cyber security deputy director', 'Finance director', 'Commercial director'];

function roleFinder(): HTMLElement {
  const wrap = h('div', { class: 'card' });
  wrap.append(h('div', { class: 'card-head' }, [append(h('div', {}), [
    h('h3', {}, ['Similar roles']),
    h('div', { class: 'card-sub' }, [
      'Describe a role, e.g. "data governance deputy director". Grade words set the grade; the rest maps to a job family of the names departments use for it.'
      + (state.tierB ? ' Core departments and the wider sector are shown separately.' : ' Choose “With the wider sector” above to add it alongside.'),
    ]),
  ])]));
  const controls = h('div', { class: 'beat-controls' });
  const input = h('input', {
    class: 'beat-field', type: 'search', placeholder: 'Describe a role, e.g. data governance deputy director',
    'aria-label': 'Describe a role', style: { flex: '1 1 260px' }, value: state.role,
  }) as HTMLInputElement;
  const go = h('button', { class: 'chip', type: 'button' }, ['Find similar roles']);
  const gradeSel = h('select', { class: 'beat-field', 'aria-label': 'Grade' }) as HTMLSelectElement;
  gradeSel.append(new Option('Any SCS grade', ''));
  for (const g of ds.meta.grades) {
    const m = /^(SCS\d)/.exec(g);
    if (m) gradeSel.append(new Option(g, m[1]));
  }
  gradeSel.value = roleUi.grade;
  controls.append(input, go, gradeSel);

  const tries = h('div', { class: 'opts tries', role: 'group', 'aria-label': 'Examples' }, ROLE_TRIES.map((t) => h('button', { class: 'opt', type: 'button', onClick: () => { input.value = t; search(); } }, [t])));
  const familyRow = h('div', { class: 'beat-controls' });
  const termRow = h('div', { class: 'beat-controls' });
  const status = h('div', { class: 'beat-status' });
  const body = h('div', {});
  wrap.append(controls, tries, familyRow, termRow, status, body);

  const tiers: Tier[] = state.tierB ? ['A', 'B'] : ['A'];
  let families: JobFamily[] = [];
  const family = () => JOB_FAMILIES.find((f) => f.id === roleUi.familyId) ?? null;
  let rows: PostRow[] | null = null;
  let parentOf: ((r: PostRow) => string | null) | null = null;

  const allTermsOf = () => {
    const f = family();
    return [...new Set([...(f ? [...familyTerms(f), ...(f.wider ?? [])] : []), ...(roleUi.own ? [roleUi.own] : [])])];
  };

  const drawFamilies = () => {
    clear(familyRow);
    if (!families.length && !roleUi.own) return;
    familyRow.append(h('span', { class: 'metric-label', style: { alignSelf: 'center' } }, ['Job family']));
    const cur = family();
    for (const f of [...families.slice(0, 4), null]) {
      const on = f === cur || (!f && !cur);
      const b = h('button', { class: `chip${on ? ' on' : ''}`, type: 'button', 'aria-pressed': String(on) },
        [f ? f.label : 'None — my words only']);
      b.addEventListener('click', () => {
        roleUi.familyId = f?.id ?? null;
        roleUi.off = new Set(f?.wider ?? []);
        drawFamilies(); run();
      });
      familyRow.append(b);
    }
  };

  const drawTerms = (allTerms: string[], counts: Map<string, number>) => {
    clear(termRow);
    if (!allTerms.length) return;
    const f = family();
    termRow.append(h('span', { class: 'metric-label', style: { alignSelf: 'center' } }, ['Phrases matched (post-filings)']));
    for (const t of allTerms) {
      const on = !roleUi.off.has(t);
      const b = h('button', {
        class: `chip${on ? ' on' : ''}`, type: 'button', 'aria-pressed': String(on),
        title: f?.wider?.includes(t) ? 'A looser phrase: finds real examples and false friends. Off by default.'
          : f?.profs.includes(t) ? 'Published profession — counts only where the title and unit are both silent.' : '',
      }, [`${f?.profs.includes(t) ? 'profession: ' : ''}${t} · ${num(counts.get(t) ?? 0)}`]);
      b.addEventListener('click', () => { if (roleUi.off.has(t)) roleUi.off.delete(t); else roleUi.off.add(t); run(); });
      termRow.append(b);
    }
  };

  const run = async () => {
    const token = renderToken;
    if (!rows) {
      rows = await loadTierRows(tiers, status);
      parentOf = parentTitleOf(rows);
    }
    if (token !== renderToken) return;
    const grade = gradeSel.value;
    roleUi.grade = grade;
    const f = family();
    const allTerms = allTermsOf();
    const terms = allTerms.filter((t) => !roleUi.off.has(t));
    const allProfs = f?.profs ?? [];
    const profs = allProfs.filter((p) => !roleUi.off.has(p));
    const core = f ? f.core.filter((t) => !roleUi.off.has(t)) : [];

    // Matched twice: against the whole family, so a switched-off phrase still
    // shows what it would add, and against the phrases left on, which decide.
    const byTier = new Map<Tier, { hits: RoleHit[]; pool: PostRow[] }>(tiers.map((t) => [t, { hits: [], pool: [] }]));
    const termCount = new Map<string, number>();
    const countCache = new Map<string, MatchResult | null>();
    const keepCache = new Map<string, MatchResult | null>();
    const tierOf = new Map(ds.meta.orgs.map((o) => [o.id, o.tier]));
    for (const r of rows) {
      if (NON_SCS_GRADES.includes(r.grade)) continue;
      if (grade && !r.grade.startsWith(grade)) continue;
      const bucket = byTier.get(tierOf.get(r.org) as Tier);
      if (!bucket) continue;
      bucket.pool.push(r);
      const parentTitle = parentOf!(r);
      const k = `${r.title}\u0000${r.unit ?? ''}\u0000${r.profession}\u0000${parentTitle ?? ''}`;
      const p = { title: r.title, unit: r.unit, profession: r.profession, parentTitle };
      let c = countCache.get(k);
      if (c === undefined) { c = matchPost(p, allTerms, allProfs, f?.core ?? []); countCache.set(k, c); }
      if (!c) continue;
      termCount.set(c.term, (termCount.get(c.term) ?? 0) + 1);
      let m = keepCache.get(k);
      if (m === undefined) { m = matchPost(p, terms, profs, core); keepCache.set(k, m); }
      if (m) bucket.hits.push({ row: r, term: m.term, basis: m.basis });
    }
    drawTerms([...allTerms, ...allProfs], termCount);
    if (token !== renderToken) return;
    clear(body);
    if (f) {
      const gi = grade ? ds.meta.grades.findIndex((g) => g.startsWith(grade)) : -1;
      body.append(h('div', { class: 'beat-controls' }, [
        h('button', {
          class: 'chip', type: 'button',
          onClick: () => { hiddenSeries.clear(); update({ fam: f.id, grades: gi >= 0 ? [gi] : [], dimension: 'none', measure: 'medianPay', tab: 'explore' }); window.scrollTo({ top: 0 }); },
        }, ['Chart this family in the studio']),
        h('button', {
          class: 'chip', type: 'button',
          onClick: () => { update({ fam: f.id, grades: gi >= 0 ? [gi] : [], tab: 'posts' }); window.scrollTo({ top: 0 }); },
        }, ['Show these posts in the ledger →']),
        h('span', { class: 'rank-note' }, ['The studio and the ledger use the family\'s default phrases, not the switches above.']),
      ]));
    }
    for (const t of tiers) {
      const sect = h('div', {});
      if (tiers.length > 1) {
        sect.append(h('h3', { class: 'fs-subhead', style: { marginTop: '26px' } }, [t === 'A' ? 'Core departments (Senior Civil Service)' : 'Wider public sector (SCS-equivalent grades)']));
      }
      body.append(sect);
      const b = byTier.get(t)!;
      renderRoleResults(sect, b.hits, b.pool, grade);
    }
  };

  const search = () => {
    const q = input.value.trim();
    if (!q) return;
    const pq = parseQuery(q);
    if (pq.grade) gradeSel.value = pq.grade;
    families = pq.families;
    roleUi.familyId = pq.families[0]?.id ?? null;
    // Words that no family phrase covers stay as a phrase of their own, so a
    // role the taxonomy does not know still finds its exact name.
    roleUi.own = roleUi.familyId ? '' : pq.functionTokens.join(' ');
    roleUi.off = new Set(pq.families[0]?.wider ?? []);
    drawFamilies();
    if (state.role !== q) { state = { ...state, role: q }; writeHash(state); }
    if (!roleUi.familyId && !roleUi.own) {
      clear(body); clear(termRow);
      clear(status).append(h('span', {}, ['That reads as a grade only. Add what the role does — "data governance", "finance", "commercial".']));
      return;
    }
    run();
  };

  go.addEventListener('click', search);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); });
  gradeSel.addEventListener('change', () => { if (roleUi.familyId || roleUi.own) run(); });

  // Reopen the last search: a shared link, or the page re-rendering after the
  // population toggle. The family and phrase switches are kept as they were.
  if (state.role) {
    families = parseQuery(state.role).families;
    if (!roleUi.familyId && !roleUi.own) { search(); } else { drawFamilies(); run(); }
  }
  return wrap;
}

/** Posts whose filing withholds pay may lend themselves their own last
 *  published band, if it is recent: see roles.ts lastBand(). */
const CARRY_YEARS = 3;

function renderRoleResults(body: HTMLElement, hits: RoleHit[], pool: PostRow[], grade: string): void {
  const meta = ds.meta;
  const status = h('div', { class: 'beat-status' });
  body.append(status);
  const hist = bandHistory(pool);
  const carriedOf = (r: PostRow): CarriedBand | null =>
    (r.status === 'eliminated' || (r.disclosed && r.floor != null && r.ceil != null)) ? null : lastBand(hist, r.org, r.pur, r.date, CARRY_YEARS);
  /** rows with a withheld band replaced by the post's own last published band */
  const withCarry = (rows: PostRow[]): PayRow[] => rows.map((r) => {
    const b = carriedOf(r);
    return b ? { org: r.org, dateIdx: r.dateIdx, status: r.status, disclosed: true, floor: b.floor, ceil: b.ceil } : r;
  });
  const newest = meta.dates[meta.dates.length - 1];
  const cutoff = new Date(newest);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - ROLE_CURRENT_MONTHS);
  const cutoffIso = cutoff.toISOString().slice(0, 10);

  const byOrgDate = new Map<string, RoleHit[]>();
  for (const x of hits) {
    const k = `${x.row.org}|${x.row.dateIdx}`;
    const list = byOrgDate.get(k);
    if (list) list.push(x); else byOrgDate.set(k, [x]);
  }

  // The same grade, every role: senior pay is set by grade far more than by
  // job, and it is published far more often, so it is the reference line.
  const poolByOrgDate = new Map<string, PostRow[]>();
  for (const r of pool) {
    const k = `${r.org}|${r.dateIdx}`;
    const list = poolByOrgDate.get(k);
    if (list) list.push(r); else poolByOrgDate.set(k, [r]);
  }

  // Now: each organisation still in existence, at its latest filing, if that
  // filing is recent enough to call current.
  const latestOf = new Map<string, number>();
  for (const s of meta.snapshots) {
    const cur = latestOf.get(s.org);
    if (cur == null || s.d > cur) latestOf.set(s.org, s.d);
  }
  const current: RoleHit[] = [];
  const currentPool: PostRow[] = [];
  const currentOrgs: { org: string; date: string }[] = [];
  for (const o of meta.orgs) {
    const d = latestOf.get(o.id);
    if (d == null || o.validTo || meta.dates[d] < cutoffIso) continue;
    currentPool.push(...(poolByOrgDate.get(`${o.id}|${d}`) ?? []));
    const list = byOrgDate.get(`${o.id}|${d}`);
    if (list?.length) { current.push(...list); currentOrgs.push({ org: o.id, date: meta.dates[d] }); }
  }
  const now = payStats(current.map((x) => x.row));
  const nowCarry = payStats(withCarry(current.map((x) => x.row)));
  const nowGrade = payStats(currentPool);

  // Over time: one filing per organisation per year, successors win.
  const pi = periodIndex(ds, 'year');
  const spans = meta.orgs.map((o) => ({ id: o.id, successors: o.successors }));
  const years: string[] = [];
  const yearStats: PayStats[] = [];
  const carryStats: PayStats[] = [];
  const gradeStats: PayStats[] = [];
  pi.periods.forEach((p, pIdx) => {
    const filed: { org: string; d: number }[] = [];
    meta.orgs.forEach((o, oi) => { const d = pi.chosen[oi][pIdx]; if (d >= 0) filed.push({ org: o.id, d }); });
    const keep = new Set(dropSuperseded(filed.map((f) => f.org), spans));
    const rowsAt: PostRow[] = [];
    const poolAt: PayRow[] = [];
    for (const f of filed) {
      if (!keep.has(f.org)) continue;
      for (const x of byOrgDate.get(`${f.org}|${f.d}`) ?? []) rowsAt.push(x.row);
      poolAt.push(...(poolByOrgDate.get(`${f.org}|${f.d}`) ?? []));
    }
    years.push(p.label);
    yearStats.push(payStats(rowsAt));
    carryStats.push(payStats(withCarry(rowsAt)));
    gradeStats.push(payStats(poolAt));
  });
  const first = yearStats.findIndex((s) => s.posts > 0);
  const lbl = first < 0 ? [] : years.slice(first);
  const st = first < 0 ? [] : yearStats.slice(first);
  const gs = first < 0 ? [] : gradeStats.slice(first);
  const cs = first < 0 ? [] : carryStats.slice(first);
  const gradeName = grade || 'SCS';

  const cpih = meta.cpih.index;
  const cpihYears = Object.keys(cpih).map(Number).sort((a, b) => a - b);
  const base = cpihYears[cpihYears.length - 1];
  const thin = (s: PayStats) => s.disclosed < ROLE_N_FLOOR;
  const mid = st.map((s) => (thin(s) ? null : s.meanMid));
  const median = st.map((s) => (thin(s) ? null : s.medianMid));
  const real = st.map((s, i) => {
    const idx = cpih[lbl[i]];
    return thin(s) || s.meanMid == null || idx == null ? null : s.meanMid * (cpih[String(base)] / idx);
  });

  const orgName = (id: string) => meta.orgs.find((o) => o.id === id)?.name ?? id;
  const bases: Record<MatchBasis, number> = { title: 0, unit: 0, 'reports-to': 0, profession: 0 };
  for (const x of hits) bases[x.basis]++;

  status.append(h('span', {}, [
    `${num(hits.length)} matching post-filings (${num(bases.title)} on the job title, ${num(bases.unit)} on the unit, `
    + `${num(bases['reports-to'])} on the post they report to, ${num(bases.profession)} on the profession) `
    + `${grade ? `at ${grade}` : 'across the SCS grades'}.`,
  ]));
  if (!hits.length) {
    body.append(h('p', { class: 'rank-note' }, ['No post matched. Switch a phrase back on, choose another family, or widen the grade.']));
    return;
  }

  // Readout
  const dates = currentOrgs.map((c) => c.date).sort();
  const tiles = h('div', { class: 'cellgrid panelgrid', style: { gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', marginTop: '18px' } });
  const tile = (label: string, val: string, sub: string) => h('div', {}, [
    h('div', { class: 'metric-label' }, [label]),
    h('div', { class: 'metric-val' }, [val]),
    h('div', { class: 'metric-delta' }, [sub]),
  ]);
  tiles.append(
    tile('Current average pay', now.disclosed ? gbpRounded(now.meanMid) : '—',
      now.disclosed ? `mean of band midpoints · ${num(now.disclosed)} posts with pay published` : 'no current post published its pay'),
    tile('Average published band', now.disclosed ? `${gbpRounded(now.meanFloor)}–${gbpRounded(now.meanCeil)}` : '—',
      'mean floor to mean ceiling'),
    tile('Middle half', now.disclosed >= ROLE_N_FLOOR ? `${gbpRounded(now.p25)}–${gbpRounded(now.p75)}` : '—',
      now.disclosed >= ROLE_N_FLOOR ? `median ${gbpRounded(now.medianMid)}` : `fewer than ${ROLE_N_FLOOR} posts`),
    tile('Including last published band', nowCarry.disclosed > now.disclosed ? gbpRounded(nowCarry.meanMid) : '—',
      nowCarry.disclosed > now.disclosed
        ? `${num(nowCarry.disclosed - now.disclosed)} withheld posts use their own band from the last ${CARRY_YEARS} years · ${num(nowCarry.disclosed)} posts in all`
        : `no withheld post published a band in the last ${CARRY_YEARS} years`),
    tile(`Every ${gradeName} post now`, nowGrade.disclosed ? gbpRounded(nowGrade.meanMid) : '—',
      `same filings, every role · ${num(nowGrade.disclosed)} of ${num(nowGrade.posts)} published pay`),
    tile('Coverage now', `${num(now.posts)} posts`,
      `${num(now.orgs)} organisations · pay withheld on ${num(now.posts - now.disclosed)} · filed ${dates.length ? `${dates[0]} to ${dates[dates.length - 1]}` : '—'}`),
  );
  body.append(tiles);
  if (now.disclosed < ROLE_N_FLOOR) {
    body.append(h('p', { class: 'rank-note' }, [
      `${now.disclosed ? `Only ${num(now.disclosed)} current post${now.disclosed === 1 ? '' : 's'} published pay` : 'No current post published pay'}, `
      + `so the role figure is those posts, not a going rate. Senior pay is set by grade, within a published range, far more than by job title: `
      + `the "Every ${gradeName} post" figure is the better guide to what this role pays now.`,
    ]));
  }
  const bandHost = h('p', { class: 'rank-note' });
  body.append(bandHost);
  if (grade) {
    loadBenchmarks().then((bm) => {
      const latest = scsPayBands(bm).filter((p) => p.value).sort((a, b) => b.year - a.year)[0];
      const b = latest?.value?.bands.find((x) => `SCS${x.band}` === grade);
      if (!latest?.value || !b) return;
      bandHost.textContent = `The official ${grade} pay range for ${latest.value.payYear} is ${gbp(b.min)}–${gbp(b.max)} `
        + `(Cabinet Office SCS pay practitioner guide, effective ${latest.value.effectiveFrom}). A few posts are paid outside it.`;
    }).catch(() => { /* the range is context, not a figure the block depends on */ });
  }

  // Trend
  const series: Series[] = [
    { key: 'mean', label: 'Mean of band midpoints', color: colorFor(0), values: mid },
    { key: 'median', label: 'Median band midpoint', color: colorFor(1), values: median },
    { key: 'real', label: `Mean in ${base} prices`, color: colorFor(2), values: real },
    { key: 'carry', label: 'Mean incl. last published band', color: colorFor(3), values: cs.map((s) => (s.disclosed < ROLE_N_FLOOR ? null : s.meanMid)) },
    { key: 'grade', label: `Every ${gradeName} post, mean`, color: OTHER_COLOR, values: gs.map((s) => (thin(s) ? null : s.meanMid)) },
  ];
  const twin = h('table', { class: 'records-table' });
  twin.append(h('thead', {}, [h('tr', {}, ['Year', 'Posts', 'Pay published', 'Organisations', 'Mean band', 'Mean midpoint', 'Median midpoint', `Mean, ${base} prices`, 'Incl. last band', `Every ${gradeName} post`]
    .map((t) => h('th', { scope: 'col' }, [t])))]));
  const tb = h('tbody', {});
  st.forEach((s, i) => tb.append(h('tr', {}, [
    h('td', {}, [lbl[i]]),
    h('td', {}, [num(s.posts)]),
    h('td', {}, [num(s.disclosed)]),
    h('td', {}, [num(s.orgs)]),
    h('td', { class: 'money' }, [s.disclosed ? `${gbpRounded(s.meanFloor)}–${gbpRounded(s.meanCeil)}` : '—']),
    h('td', { class: 'money' }, [thin(s) ? '—' : gbpRounded(s.meanMid)]),
    h('td', { class: 'money' }, [thin(s) ? '—' : gbpRounded(s.medianMid)]),
    h('td', { class: 'money' }, [real[i] == null ? '—' : gbpRounded(real[i])]),
    h('td', { class: 'money' }, [cs[i].disclosed < ROLE_N_FLOOR ? '—' : `${gbpRounded(cs[i].meanMid)} (n ${num(cs[i].disclosed)})`]),
    h('td', { class: 'money' }, [thin(gs[i]) ? '—' : `${gbpRounded(gs[i].meanMid)} (n ${num(gs[i].disclosed)})`]),
  ])));
  twin.append(tb);
  const firstDrawn = mid.findIndex((v) => v != null);
  let lastDrawn = -1;
  for (let i = mid.length - 1; i >= 0; i--) if (mid[i] != null) { lastDrawn = i; break; }
  const change = firstDrawn >= 0 && lastDrawn > firstDrawn ? pctChange(mid[firstDrawn], mid[lastDrawn]) : null;
  const realChange = (() => {
    let a = -1, b = -1;
    for (let i = 0; i < real.length; i++) if (real[i] != null) { if (a < 0) a = i; b = i; }
    return a >= 0 && b > a ? { from: lbl[a], to: lbl[b], v: pctChange(real[a], real[b]) } : null;
  })();
  body.append(card({
    title: 'Average pay for these roles, year by year',
    sub: change != null
      ? `${lbl[firstDrawn]} to ${lbl[lastDrawn]}: ${pct(change)} cash${realChange ? `; ${pct(realChange.v)} in ${base} prices, ${realChange.from} to ${realChange.to}` : ''}`
      : 'Too few years with published pay to draw a change.',
    build: (host) => lineChart(host, {
      labels: lbl, series, yFormat: (n) => gbp(n, { compact: true }), height: 280,
      title: 'Average pay for similar roles by year',
      desc: 'Mean and median of published pay-band midpoints for the matched posts, one filing per organisation per year.',
    }),
    table: scrollTable(twin),
    legendItems: series.map((s) => ({ key: s.key, label: s.label, color: s.color })),
    foot: [
      `A year needs ${ROLE_N_FLOOR} posts with published pay to be drawn. Each organisation counts once a year, at its most `
      + 'complete filing; where a department and its successor both filed in a year only the successor counts. '
      + 'The mix of departments changes from year to year, so a step can be a department starting or stopping '
      + `publication rather than a pay change — the Organisations column shows when. There is no annual CPIH for years after ${base}, `
      + 'so those years are cash only.',
    ],
  }));

  // The posts behind "now"
  const sorted = current.slice().sort((a, b) =>
    (b.row.floor ?? -1) - (a.row.floor ?? -1) || orgName(a.row.org).localeCompare(orgName(b.row.org)));
  let page = 0;
  const listHost = h('div', {});
  const drawList = () => {
    const shown = sorted.slice(0, (page + 1) * ROLE_PAGE);
    const table = h('table', { class: 'records-table' });
    table.append(h('thead', {}, [h('tr', {}, [
      h('th', { scope: 'col' }, ['Job title']),
      h('th', { scope: 'col' }, ['Organisation']),
      h('th', { scope: 'col' }, ['Grade']),
      h('th', { scope: 'col' }, ['Matched on']),
      h('th', { scope: 'col' }, ['Filed']),
      h('th', { scope: 'col', style: { textAlign: 'right' } }, ['Published band']),
    ])]));
    const body2 = h('tbody', {});
    for (const x of shown) {
      const r = x.row;
      body2.append(h('tr', {}, [
        h('td', {}, [h('div', {}, [r.title || '—']), ...(r.unit ? [h('div', { class: 'metric-delta' }, [r.unit])] : [])]),
        h('td', {}, [orgName(r.org)]),
        h('td', {}, [r.grade]),
        h('td', {}, [`${x.basis}: ${x.term}`]),
        h('td', {}, [r.date]),
        h('td', { class: 'money' }, [
          r.status === 'eliminated' ? 'post eliminated'
            : r.disclosed && r.floor != null && r.ceil != null ? `${gbp(r.floor)}–${gbp(r.ceil)}` : 'withheld',
          ...((b) => (b ? [h('div', { class: 'metric-delta' }, [`last published ${gbp(b.floor)}–${gbp(b.ceil)} (${b.date})`])] : []))(carriedOf(r)),
        ]),
      ]));
    }
    table.append(body2);
    clear(listHost).append(h('div', { class: 'table-scroll', style: { maxHeight: '520px' } }, [table]));
    if (shown.length < sorted.length) {
      const more = h('button', { class: 'chip', type: 'button', style: { marginTop: '10px' } }, [`Show more (${num(sorted.length - shown.length)} left)`]);
      more.addEventListener('click', () => { page++; drawList(); });
      listHost.append(more);
    }
  };
  drawList();
  body.append(
    h('h4', { class: 'fs-margin-label', style: { marginTop: '22px' } }, ['The posts behind the current figure']),
    listHost,
    h('p', { class: 'rank-note' }, [
      `"Current" is each organisation's latest filing, if it is no older than ${ROLE_CURRENT_MONTHS} months before the newest `
      + `filing in the corpus (${newest}); departments publish on their own cadence. The average is over posts whose pay band `
      + 'was published, using each band\'s midpoint — the true salary sits somewhere in a £5,000 band, so derived figures '
      + 'are rounded to £1,000. Withheld pay is the department declining to say, not a zero, and it is not evenly spread: '
      + `Deputy Directors withhold far more often than Directors. "Including last published band" lends a withheld post its own `
      + `most recent band from the last ${CARRY_YEARS} years, matched on its Post Unique Reference; pay awards since then are not added, so it reads low.`,
    ]),
  );
}

/** Pay trajectory for one post: the published band over its filings. */
function sparkline(g: PostGroup, smin: number, smax: number): SVGSVGElement {
  const W = 104, H = 24, PAD = 2;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'sparkline');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  const first = g.points[0], last = g.points[g.points.length - 1];
  const filings = `${g.points.length} filing${g.points.length === 1 ? '' : 's'}`;
  svg.setAttribute('aria-label',
    g.latest
      ? `Pay trajectory over ${filings}, ${first.date} to ${last.date}, latest published band `
        + `${gbp(g.latest.lo)} to ${gbp(g.latest.hi)}.`
      : `No pay was published for this post in any of its ${filings}.`);

  const n = Math.max(1, g.points.length - 1);
  const x = (i: number) => PAD + (g.points.length <= 1 ? W / 2 : (i / n) * (W - PAD * 2));
  const span = smax - smin || 1;
  const y = (v: number) => H - PAD - ((v - smin) / span) * (H - PAD * 2);

  // Contiguous runs of disclosed filings: a gap in disclosure is a gap in the
  // ribbon, never a straight line drawn through it.
  let run: { i: number; floor: number; ceil: number }[] = [];
  const flush = () => {
    if (run.length === 0) return;
    if (run.length === 1) {
      const p = run[0];
      const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      r.setAttribute('x', String(x(p.i) - 1));
      r.setAttribute('y', String(Math.min(y(p.ceil), y(p.floor))));
      r.setAttribute('width', '2');
      r.setAttribute('height', String(Math.max(1.5, Math.abs(y(p.floor) - y(p.ceil)))));
      r.setAttribute('fill', 'var(--accent)');
      r.setAttribute('opacity', '0.55');
      svg.append(r);
    } else {
      const up = run.map((p) => `${x(p.i).toFixed(1)},${y(p.ceil).toFixed(1)}`);
      const dn = run.slice().reverse().map((p) => `${x(p.i).toFixed(1)},${y(p.floor).toFixed(1)}`);
      const ribbon = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      ribbon.setAttribute('d', `M${up.join(' L')} L${dn.join(' L')} Z`);
      ribbon.setAttribute('fill', 'var(--accent)');
      ribbon.setAttribute('opacity', '0.22');
      svg.append(ribbon);
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      line.setAttribute('d', `M${run.map((p) => `${x(p.i).toFixed(1)},${y(p.floor).toFixed(1)}`).join(' L')}`);
      line.setAttribute('fill', 'none');
      line.setAttribute('stroke', 'var(--accent)');
      line.setAttribute('stroke-width', '1.5');
      svg.append(line);
    }
    run = [];
  };
  g.points.forEach((p, i) => {
    if (p.disclosed && p.floor != null && p.ceil != null) run.push({ i, floor: p.floor, ceil: p.ceil });
    else flush();
  });
  flush();
  return svg;
}

// ---------------------------------------------------------------------------
// Beat 07 — the changelog
// ---------------------------------------------------------------------------

function changelogPanel(): HTMLElement {
  const wrap = h('div', { class: 'card' });
  wrap.append(h('div', { class: 'card-head' }, [append(h('div', {}), [h('h3', {}, ['Data refresh history'])])]));
  const slot = h('div', {}, [h('div', { class: 'rank-note' }, ['Loading the changelog…'])]);
  wrap.append(slot);
  const token = renderToken;
  loadChangelog(ds).then((entries: ChangelogEntry[]) => {
    if (token !== renderToken) return;
    clear(slot);
    if (!entries.length) { slot.append(h('div', { class: 'rank-note' }, ['No run has changed anything yet.'])); return; }
    const table = h('table', { class: 'fs-table' });
    table.innerHTML =
      '<thead><tr><th scope="col">Run</th><th scope="col" class="num">Filings</th><th scope="col" class="num">Post rows</th><th scope="col" class="num">Bodies</th><th scope="col">Dates added</th><th scope="col">Deflator</th></tr></thead>' +
      `<tbody>${entries.slice(0, 12).map((e) => `<tr>` +
        `<td>${esc(e.run.slice(0, 10))}</td>` +
        `<td class="num">${esc(num(e.snapshotsBefore))} → ${esc(num(e.snapshotsAfter))}</td>` +
        `<td class="num">${esc(num(e.postsBefore))} → ${esc(num(e.postsAfter))}</td>` +
        `<td class="num">${esc(num(e.orgsBefore))} → ${esc(num(e.orgsAfter))}</td>` +
        `<td>${esc(e.datesAdded.length ? `${e.datesAdded.length}: ${e.datesAdded.slice(0, 3).join(', ')}${e.datesAdded.length > 3 ? '…' : ''}` : 'none')}</td>` +
        `<td>${esc(e.cpihSource)}</td></tr>`).join('')}</tbody>`;
    slot.append(scrollTable(table));
    slot.append(h('p', { class: 'rank-note' }, [
      'One entry per run that actually changed something: a run that finds nothing appends nothing, so this is a record of real change rather than a record of cron.',
    ]));
  }).catch(() => {
    if (token !== renderToken) return;
    clear(slot).append(h('div', { class: 'rank-note' }, ['No changelog has been published for this build yet.']));
  });
  return wrap;
}

// ---------------------------------------------------------------------------
// Overview — the headline figures and the six charts that carry the corpus
// ---------------------------------------------------------------------------

/** What the wall says, read from the whole senior civil service whatever the studio is set to. */
function wallFacts(): WallFacts {
  const f = stateToFilter({ ...defaultState(), ...BASELINE }, { constantScope: false });
  const med = series(ds, f, 'medianPay', 'none'), g = med.groups[0];
  const floor = med.notes.nFloor ?? N_FLOOR;
  const median = med.periods.map((period, i) => ({ period, lo: g?.lo[i], hi: g?.hi[i], n: g?.n[i] ?? 0, orgs: g?.orgsFiled[i] ?? 0 }))
    .filter((x): x is { period: string; lo: number; hi: number; n: number; orgs: number } => x.lo != null && x.hi != null && x.n >= floor);
  const at = lastPopulatedIdx(med);
  const byGrade = series(ds, f, 'disclosureRate', 'grade'), gi = lastPopulatedIdx(byGrade);
  const NAME: [RegExp, string][] = [[/^SCS1/, 'Deputy Director'], [/^SCS2/, 'Director'], [/^SCS3/, 'Director General'], [/^SCS4/, 'Permanent Secretary']];
  const publishedByGrade = NAME.flatMap(([re, label]) => {
    const x = byGrade.groups.find((y) => re.test(y.label)), rate = x && gi >= 0 ? x.values[gi] : null;
    return rate == null ? [] : [{ label, rate }];
  });
  const pm = countAbove(ds, f, (p, res) => pmPayFor(res.periodEnds[p]));
  let p = pm.total.length - 1;
  while (p > 0 && !pm.total[p]) p--;
  return {
    posts: facts.posts, orgs: facts.orgs, yearFrom: facts.yearFrom, dateTo: facts.dateTo, median,
    published: g && at >= 0 ? g.disclosureRate[at] : null, publishedYear: med.periods[at] ?? '', publishedByGrade,
    pm: { pay: pmPayEntry(pm.periods[p]).value, year: pm.periods[p], certain: pm.certain[p], possible: pm.possible[p] },
  };
}

/** The official pay range for a grade in the newest year held. */
function officialRange(bm: Benchmarks | null, name: string): { min: number; max: number } | null {
  const newest = bm ? scsPayBands(bm).filter((x) => x.value).sort((a, b) => b.year - a.year)[0] : null;
  const b = newest?.value?.bands.find((x) => x.band === name);
  return b ? { min: b.min, max: b.max } : null;
}

function viewOverview(): HTMLElement {
  const root = h('div', {});
  if (insights) {
    root.append(viewWall(wallFacts(), insights, officialRange(bench, '2'), {
      go, studio: (to) => { hiddenSeries.clear(); update({ ...BLANK, ...to, tab: 'explore' }); window.scrollTo({ top: 0 }); },
    }));
  } else root.append(roomHead('overview'));
  const more = h('section', { class: 'wrap more', 'aria-labelledby': 'more-t' }, [
    h('h2', { id: 'more-t' }, ['The same figures as charts']),
    h('p', { class: 'more-sub' }, ['Each has a table behind it. These follow the studio’s filters; the posters above do not.']),
  ]);
  const chips = filterChips();
  if (chips) more.append(chips);
  const grid = h('div', { class: 'ov-grid' });
  grid.append(
    withExplore(figMedianBand(FIG('medianBandTotal'), subFor('£ a year, base pay')), { measure: 'medianPay', dimension: 'none' }),
    withExplore(figPayLadder(FIG('payLadder'), subFor('£ a year, base pay')), { measure: 'medianPay', dimension: 'grade' }),
    withExplore(figDisclosureByGrade(FIG('disclosureByGrade'), subFor('share of posts')), { measure: 'disclosureRate', dimension: 'grade' }),
    withExplore(figDdatVsPolicy(FIG('ddatVsPolicy'), subFor('£ a year, lower edge')), { measure: 'medianPay', dimension: 'ddatPolicy' }),
    withExplore(figGradeMix(FIG('gradeMix'), subFor('share of posts')), { measure: 'headcount', dimension: 'grade' }),
    withExplore(figHeadcount(FIG('headcountTotal'), subFor('posts')), { measure: 'headcount', dimension: 'none' }),
  );
  more.append(grid, figAbovePm(FIG('abovePm'), subFor('posts')));
  root.append(more);
  return root;
}

// ---------------------------------------------------------------------------
// Compare — league tables by organisation and profession, then the external
// comparators
// ---------------------------------------------------------------------------

type LeagueSort = 'posts' | 'pay' | 'disclosure' | 'change' | 'name';

function leagueTable(dimension: 'department' | 'profession', title: string): HTMLElement {
  const f = toFilter({ constantScope: false });
  const res = series(ds, f, 'medianPay', dimension);
  const floor = res.notes.nFloor ?? N_FLOOR;
  const rows = res.groups.map((g) => {
    let li = -1, pi = -1, fi = -1;
    for (let i = g.headcount.length - 1; i >= 0; i--) if (g.headcount[i] > 0) { li = i; break; }
    for (let i = 0; i < g.lo.length; i++) if (g.lo[i] != null && (g.n[i] ?? 0) >= floor) { if (fi < 0) fi = i; pi = i; }
    const base = splitKey(g.key).base;
    return {
      g, base, label: g.label,
      period: li >= 0 ? res.periods[li] : '—',
      posts: li >= 0 ? g.headcount[li] : 0,
      disc: li >= 0 ? g.disclosureRate[li] : null,
      lo: pi >= 0 ? g.lo[pi] : null, hi: pi >= 0 ? g.hi[pi] : null,
      payPeriod: pi >= 0 ? res.periods[pi] : null,
      change: fi >= 0 && pi > fi ? pctChange(g.lo[fi], g.lo[pi]) : null,
      since: fi >= 0 && pi > fi ? res.periods[fi] : null,
    };
  }).filter((r) => r.posts > 0 || r.lo != null);

  let lo = Infinity, hi = -Infinity;
  for (const r of rows) { if (r.lo != null) lo = Math.min(lo, r.lo); if (r.hi != null) hi = Math.max(hi, r.hi); }
  const rangeBar = (a: number | null, b: number | null) => {
    const el = h('span', { class: 'rangebar', 'aria-hidden': 'true' });
    if (a != null && b != null && hi > lo) {
      el.append(h('span', { style: { left: `${((a - lo) / (hi - lo)) * 100}%`, width: `${Math.max(2, ((b - a) / (hi - lo)) * 100)}%` } }));
    }
    return el;
  };

  let sort: LeagueSort = 'posts';
  const host = h('div', {});
  const open = (base: string) => {
    if (dimension === 'department') {
      const i = ds.orgIdx.get(base);
      if (i != null) { hiddenSeries.clear(); update({ depts: [i], dimension: 'grade', measure: 'medianPay', tab: 'explore' }); }
    } else {
      const i = Number(base.slice(1));
      if (Number.isFinite(i)) { hiddenSeries.clear(); update({ profs: [i], dimension: 'grade', measure: 'medianPay', tab: 'explore' }); }
    }
    window.scrollTo({ top: 0 });
  };
  const draw = () => {
    const by: Record<LeagueSort, (a: typeof rows[number], b: typeof rows[number]) => number> = {
      posts: (a, b) => b.posts - a.posts,
      pay: (a, b) => (b.lo ?? -1) - (a.lo ?? -1),
      disclosure: (a, b) => (b.disc ?? -1) - (a.disc ?? -1),
      change: (a, b) => (b.change ?? -Infinity) - (a.change ?? -Infinity),
      name: (a, b) => a.label.localeCompare(b.label),
    };
    const sorted = rows.slice().sort(by[sort]);
    const th = (label: string, key: LeagueSort | null, numCol = false) => h('th', {
      scope: 'col', class: numCol ? 'num' : '', 'aria-sort': key && key === sort ? 'descending' : 'none',
    }, [key ? h('button', { class: 'th-sort' + (key === sort ? ' on' : ''), type: 'button', onClick: () => { sort = key; draw(); } }, [label]) : label]);
    const table = h('table', { class: 'fs-table league' });
    table.append(h('thead', {}, [h('tr', {}, [
      th(dimension === 'department' ? 'Organisation' : 'Profession', 'name'),
      th('Latest filing', null),
      th('Posts', 'posts', true),
      th('Pay published', 'disclosure', true),
      th('Median band', 'pay', true),
      th('', null),
      th('Floor change', 'change', true),
    ])]));
    const tb = h('tbody', {});
    for (const r of sorted) {
      tb.append(h('tr', {}, [
        h('td', {}, [h('button', { class: 'link-btn', type: 'button', title: 'Open in the studio, by grade', onClick: () => open(r.base) }, [r.label])]),
        h('td', {}, [r.period]),
        h('td', { class: 'num' }, [num(r.posts)]),
        h('td', { class: 'num' }, [share(r.disc)]),
        h('td', { class: 'num' }, [r.lo != null ? band(r.lo, r.hi, gbp) : 'too few']),
        h('td', {}, [rangeBar(r.lo, r.hi)]),
        h('td', { class: 'num' }, [r.change != null ? `${pct(r.change)} since ${r.since}` : '—']),
      ]));
    }
    table.append(tb);
    clear(host).append(h('div', { class: 'table-scroll', style: { maxHeight: '560px' } }, [table]));
  };
  draw();
  return h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [append(h('div', {}), [
      h('h3', {}, [title]),
      h('div', { class: 'card-sub' }, [
        `Median band at each one's latest filing with at least ${floor} published bands · ${rows.length} rows · click a name to see it by grade in the studio`,
      ]),
    ])]),
    host,
  ]);
}

/** The external figures the benchmark build carries, as tables: official pay
 *  ranges, the SSRB market comparison and Civil Service Statistics. */
function benchmarkCards(): HTMLElement {
  const wrap = h('div', { class: 'view' }, [h('div', { class: 'rank-note' }, ['Loading the comparators…'])]);
  const token = renderToken;
  loadBenchmarks().then((bm) => {
    if (token !== renderToken) return;
    clear(wrap);
    const tableCard = (title: string, sub: string, head: TableHead[], rows: (string | Node)[][], note?: string) => {
      const c = h('div', { class: 'card' }, [
        h('div', { class: 'card-head' }, [append(h('div', {}), [h('h3', {}, [title]), h('div', { class: 'card-sub' }, [sub])])]),
        fsTable(head, rows.map((cells) => ({ cells })), { maxHeight: '420px' }),
      ]);
      if (note) c.append(h('p', { class: 'rank-note' }, [note]));
      return c;
    };
    const money = (n: number | null | undefined) => (n == null ? '—' : gbp(n));

    const bands = scsPayBands(bm).filter((p) => p.value).sort((a, b) => b.year - a.year);
    if (bands.length) {
      const names = [...new Set(bands.flatMap((p) => p.value!.bands.map((b) => b.band)))];
      wrap.append(tableCard('Official SCS pay ranges', 'Cabinet Office SCS pay practitioner guides · minimum to maximum by pay band',
        [{ label: 'Pay year' }, ...names.map((n) => ({ label: `Band ${n}`, num: true }))],
        bands.map((p) => [p.value!.payYear, ...names.map((n) => {
          const b = p.value!.bands.find((x) => x.band === n);
          return b ? `${gbp(b.min)}–${gbp(b.max)}` : '—';
        })])));
    }

    const mc = ssrbMarketComparison(bm);
    const live = mc.value as Record<string, Record<string, number | null>> | null;
    if (live?.civilService) {
      const grades: [string, string][] = [['deputyDirector', 'Deputy Director (SCS1)'], ['director', 'Director (SCS2)'], ['directorGeneral', 'Director General (SCS3)']];
      wrap.append(tableCard('Market comparison', 'Median base salary by grade, civil service against wider public and private sectors · SSRB evidence (Korn Ferry)',
        [{ label: 'Grade' }, { label: 'Civil Service', num: true }, { label: 'Wider public', num: true }, { label: 'Private', num: true }, { label: 'Private gap', num: true }],
        grades.map(([k, label]) => {
          const cs = live.civilService?.[k] ?? null, pr = live.private?.[k] ?? null;
          return [label, money(cs), money(live.public?.[k]), money(pr), cs != null && pr != null ? pct(((cs - pr) / pr) * 100, 0) : '—'];
        }),
        'One year, base pay only. The civil service pension (alpha) is worth roughly 23.6–28% of salary in employer contributions and is not in these figures.'));
    }

    const acses = bm.acses?.tables as Record<string, { title?: string; rows?: unknown[] }> | undefined;
    const levels = (acses?.levelMedians?.rows ?? []) as { level: string; median: number | null }[];
    if (levels.length) {
      wrap.append(tableCard('Civil Service Statistics: median salary by responsibility level', `ACSES, as at ${bm.acses?.asOf ?? '—'} · whole civil service`,
        [{ label: 'Level' }, { label: 'Median salary', num: true }],
        levels.map((r) => [r.level, money(r.median)])));
    }
    const profs = (acses?.professionQuartiles?.rows ?? []) as { profession: string; p25: number | null; median: number | null; p75: number | null }[];
    if (profs.length) {
      wrap.append(tableCard('Civil Service Statistics: salary by profession', `ACSES, as at ${bm.acses?.asOf ?? '—'} · all grades, not only the SCS`,
        [{ label: 'Profession' }, { label: 'Lower quartile', num: true }, { label: 'Median', num: true }, { label: 'Upper quartile', num: true }],
        profs.slice().sort((a, b) => (b.median ?? 0) - (a.median ?? 0)).map((r) => [r.profession, money(r.p25), money(r.median), money(r.p75)])));
    }
    const t25 = acses?.scsMedianByOrg as { rows?: [number, string, number | null, string | null][]; parents?: string[] } | undefined;
    const byOrg = t25?.rows ?? [];
    const orgRows = byOrg.filter((r) => r[2] != null);
    if (orgRows.length) {
      wrap.append(tableCard('Civil Service Statistics: SCS median salary by organisation', `ACSES, as at ${bm.acses?.asOf ?? '—'} · the official control total for the medians in this corpus`,
        [{ label: 'Organisation' }, { label: 'Department group' }, { label: 'SCS median salary', num: true }],
        orgRows.slice().sort((a, b) => (b[2] ?? 0) - (a[2] ?? 0)).map((r) => [r[1], t25?.parents?.[r[0]] ?? '', money(r[2])]),
        `${byOrg.length - orgRows.length} organisations are suppressed because they have fewer than ten SCS, not none.`));
    }
  }).catch(() => { if (token === renderToken) clear(wrap).append(h('div', { class: 'rank-note' }, ['The comparator file could not be loaded.'])); });
  return wrap;
}

function viewCompare(): HTMLElement {
  const root = h('div', { class: 'view' });
  root.append(
    leagueTable('department', 'Organisations'),
    leagueTable('profession', 'Professions'),
    benchmarkCards(),
    figSsrbRestatement(FIG('ssrbRestatement')),
    figAgency(FIG('agencyDecomposition')),
  );
  return root;
}

function viewPosts(): HTMLElement {
  return h('div', { class: 'view' }, [postLedger(), orgStructureBlock(), figHighEarners(FIG('highEarners'))]);
}

function viewRoles(): HTMLElement {
  return h('div', { class: 'view' }, [roleFinder()]);
}

// ---------------------------------------------------------------------------
// Data & method — what the corpus holds, how it was read, what it cannot say
// ---------------------------------------------------------------------------

function surveyCard(title: string, s: BuiltSurvey): HTMLElement {
  const cells = h('div', { class: 'cellgrid kpis' });
  for (const t of s.totals) {
    cells.append(append(h('div', {}), [
      h('div', { class: 'metric-label' }, [t.label]),
      h('div', { class: 'metric-val' + (t.accent ? ' accent' : '') }, [t.value]),
      t.note ? h('div', { class: 'metric-delta' }, [t.note]) : null,
    ]));
  }
  const isNum = (i: number) => s.numCols.includes(i);
  const table = h('table', { class: 'fs-table' });
  table.innerHTML =
    `<thead><tr>${s.columns.map((c, i) => `<th scope="col"${isNum(i) ? ' class="num"' : ''}>${esc(c)}</th>`).join('')}</tr></thead>` +
    `<tbody>${s.rows.map((r) => `<tr>${r.cells.map((c, i) => `<td${isNum(i) ? ' class="num"' : ''}>${esc(String(c))}</td>`).join('')}</tr>`).join('')}` +
    `<tr class="sigma">${s.sigma.map((c, i) => `<td${isNum(i) ? ' class="num"' : ''}>${esc(String(c))}</td>`).join('')}</tr></tbody>`;
  return h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [append(h('div', {}), [h('h3', {}, [title]), h('div', { class: 'card-sub' }, [`as at ${s.asOf}`])])]),
    cells, scrollTable(table),
  ]);
}

function viewData(): HTMLElement {
  const estate = estateSurvey();
  const pop = populationSurvey();
  const limits = h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [append(h('div', {}), [h('h3', {}, ['What the data cannot tell you'])])]),
    h('ul', { class: 'limits-list' }, [...estate.cannotTellYou, ...pop.cannotTellYou].map((c) => rich('li', {}, fill(c)))),
  ]);
  const posters = h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [append(h('div', {}), [h('h3', {}, ['How the posters and Next move are counted'])])]),
    h('ul', { class: 'limits-list' }, [
      'The cover, the ladder and the range count each core department’s newest filing, so they are not one date. The other posters and the charts count a year, by the last filing in it.',
      'A post is digital if it was filed under a digital profession or its title says so. Policy posts about technology are left out. Titles are read by rule and some will be wrong.',
      'The digital gap compares the lower edge of the middle band on each side. It is shown only for years with at least 15 digital directors who publish their pay.',
      'Pay outside the civil service is copied by hand from the sources listed at the foot of Next move, each with a date. Nothing there refreshes by itself, apart from the posts.',
      'What you type into Next move and the views you keep stay in your browser. They are not sent anywhere and are not in the link.',
    ].map((t) => h('li', {}, [t]))),
  ]);
  const sources = h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [append(h('div', {}), [h('h3', { id: 'sources' }, ['Sources'])])]),
    h('ol', { class: 'fs-sources' }, study.sources.map((src) => h('li', {}, [
      h('span', { class: 'n' }, [`[${src.n}]`]),
      append(h('span', {}), [
        h('b', {}, [src.org]), ' — ', fill(src.what), ' ',
        h('a', { href: src.url, rel: 'noopener', target: '_blank' }, ['link']),
        src.asOf ? h('span', { class: 'metric-label', style: { display: 'block', marginTop: '4px' } }, [`as of ${fill(src.asOf)} · ${src.kind}`]) : null,
        src.caveat ? h('span', { style: { display: 'block', color: 'var(--text-muted)' } }, [src.caveat]) : null,
      ]),
    ]))),
  ]);
  return h('div', { class: 'view' }, [
    surveyCard('The corpus, by organisation family', estate),
    surveyCard('What each post row says about pay', pop),
    figCoverage(FIG('coverageMatrix')),
    figUnclassified(FIG('unclassifiedShare'), subFor('share of posts')),
    figCpih(FIG('cpihTable')),
    limits,
    posters,
    changelogPanel(),
    sources,
  ]);
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

/** The cube dimension a tab needs loaded before it can call series(). */
function tabDimension(tab: TabId): Dimension {
  switch (tab) {
    case 'explore': return state.dimension;
    case 'overview': return 'ddatPolicy';
    case 'compare': case 'data': return 'profession';
    default: return 'none';
  }
}

/** Files a room needs before it can be drawn. A poster that cannot load its
 *  file is left off; the room still opens. */
async function extrasFor(tab: TabId): Promise<void> {
  if (tab !== 'overview' && tab !== 'move') return;
  await Promise.all([
    insights ? null : loadInsights().then((x) => { insights = x; }).catch((e) => console.warn(e)),
    bench ? null : loadBenchmarks().then((x) => { bench = x; }).catch((e) => console.warn(e)),
  ]);
}

let drawnTab: TabId | null = null;

function render(): void {
  const app = document.getElementById('app')!;
  const tab: TabId = isTab(state.tab) ? state.tab : 'overview';
  const token = ++renderToken;
  const full = FULL_WIDTH.includes(tab);
  const main = h('main', { class: full ? 'room' : 'wrap view-main', id: 'tab-panel', role: 'tabpanel', 'aria-labelledby': `tab-${tab}`, tabindex: '-1' });

  // Changing a setting must not move the page or the panel, or lose the
  // button that was just pressed, so the old page stays until the new one is
  // built and then all three are put back.
  const show = () => {
    const same = drawnTab === tab;
    const y = window.scrollY, panelY = document.querySelector('.panel')?.scrollTop ?? 0;
    const key = (document.activeElement as HTMLElement | null)?.dataset?.k;
    clear(app).append(topbar());
    if (!full) {
      app.append(roomHead(tab));
      const chips = filterChips();
      if (chips) app.append(chips);
    }
    app.append(main, footer());
    if (same) {
      window.scrollTo({ top: y });
      const panel = document.querySelector('.panel');
      if (panel) panel.scrollTop = panelY;
      if (key) document.querySelector<HTMLElement>(`[data-k="${key}"]`)?.focus({ preventScroll: true });
    }
    document.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    drawnTab = tab;
  };
  if (drawnTab !== tab) { main.append(h('p', { class: 'rank-note loading' }, ['Reading the data…'])); show(); }

  const warn = (label: string, err: unknown) => clear(main).append(h('div', { class: 'fs-warn' }, [h('div', { class: 'label' }, [label]), h('p', { class: 'rank-note' }, [String(err)])]));
  // Every tab draws a total as well as its own breakdown, so load both.
  Promise.all([ensureFor(ds, toFilter(), 'none'), ensureFor(ds, toFilter(), tabDimension(tab)), extrasFor(tab)])
    .then(() => {
      if (token !== renderToken) return;
      clear(main);
      try {
        const VIEW: Record<TabId, () => HTMLElement> = {
          overview: viewOverview, explore: viewExplore, compare: viewCompare, roles: viewRoles, posts: viewPosts, data: viewData,
          move: () => viewMove({ insights, bench, go }),
        };
        main.append(VIEW[tab]());
      } catch (err) {
        console.error(err);
        warn('This view could not be drawn', err);
      }
      show();
    })
    .catch((err) => { if (token === renderToken) { warn('Could not load that layer', err); show(); } });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

/** Links written against the study's beats, or the six-tab version before
 *  it, still land somewhere sensible. */
const LEGACY_TAB: Record<string, TabId> = {
  front: 'overview', problem: 'overview', estate: 'data', reading: 'explore', finding: 'explore',
  'who-wins': 'posts', trust: 'data', next: 'overview',
  professions: 'compare', structure: 'posts', records: 'posts', method: 'data',
};

async function boot(): Promise<void> {
  ds = await loadData('./data/');
  facts = computeFacts();
  const fromHash = readHash();
  if (fromHash) {
    state = { ...state, ...fromHash };
    if (!isTab(state.tab)) state.tab = LEGACY_TAB[state.tab] ?? 'overview';
  } else {
    state.tab = 'overview';
  }
  render();
}

boot().catch((err) => {
  console.error(err);
  document.getElementById('app')!.innerHTML =
    `<div class="wrap" style="padding:60px 20px"><h2>Could not load the data</h2>` +
    `<p>${esc(String(err))}</p></div>`;
});

// ---------------------------------------------------------------------------
// The reporting structure — the one thing in the corpus that describes SHAPE
// ---------------------------------------------------------------------------
//
// Every senior organogram carries the post above in a "Reports to" column, and
// where a department files completely the result is a real tree. That answers a
// question no pay figure can: how many layers of senior management a department
// runs, and whether the senior estate has been getting flatter or simply bigger.
//
// One organisation's shard at a time, because the answer is per-department and
// loading all 78 to show one tree would be indefensible.
function orgStructureBlock(): HTMLElement {
  const wrap = h('div', { class: 'card' });
  wrap.append(h('div', { class: 'card-head' }, [append(h('div', {}), [
    h('h3', {}, ['Department structure']),
    h('div', { class: 'card-sub' }, ['The senior reporting tree as each department filed it. Spans count senior direct reports only.']),
  ])]));
  const tierA = ds.meta.orgs.filter((o) => o.tier === 'A');
  const preferred = tierA.find((o) => o.id === 'DWP') ?? tierA[0];
  const controls = h('div', { class: 'beat-controls' });
  const sel = h('select', { class: 'beat-field', 'aria-label': 'Organisation' }) as HTMLSelectElement;
  for (const o of tierA) sel.append(new Option(o.name, o.id));
  if (preferred) sel.value = preferred.id;
  const loadBtn = h('button', { class: 'chip', type: 'button' }, ['Load the reporting tree']);
  controls.append(sel, loadBtn);
  const status = h('div', { class: 'beat-status' });
  const body = h('div', {});
  wrap.append(controls, status, body);

  const run = async () => {
    const id = sel.value;
    const token = renderToken;
    clear(status).append(h('span', { class: 'spin' }), h('span', {}, [`Loading ${orgLabel(id)}…`]));
    clear(body);
    let rows;
    try { rows = await loadPosts(ds, id); } catch (err) {
      if (token !== renderToken) return;
      clear(status).append(h('span', {}, [`Could not load ${orgLabel(id)}: ${String(err)}`]));
      return;
    }
    if (token !== renderToken) return;

    const dates = [...new Set(rows.map((r) => r.date))].sort();
    const detail = structureSeriesDetailed(rows, dates);
    const seriesAll = detail.kept;
    if (!seriesAll.length) {
      clear(status).append(h('span', {}, [
        `${orgLabel(id)} has filed no return whose reporting lines fully resolve, so no tree can be drawn for it. `
        + 'That is a filing gap, not a flat organisation — the two look identical and are not the same thing.',
      ]));
      return;
    }
    const latest = seriesAll[seriesAll.length - 1];
    clear(status).append(h('span', {}, [
      `${num(seriesAll.length)} of ${num(dates.length)} filings resolve into a complete tree. `
      + 'The rest are left out, because a partial return looks exactly like a flatter organisation: '
      + Object.entries(detail.rejected.reduce((a: Record<string, number>, x) => {
        a[x.reason] = (a[x.reason] ?? 0) + 1; return a;
      }, {})).sort((a, b) => b[1] - a[1]).map(([why, n]) => `${num(n)} ${why}`).join('; ') + '.',
    ]));

    // ---- the latest tree, as a layer profile
    const gradeOrder = ds.meta.grades;
    const layerRows = latest.layers.map((L) => {
      const parts = Object.entries(L.byGrade).sort((a, b) => gradeOrder.indexOf(a[0]) - gradeOrder.indexOf(b[0]));
      return {
        cells: [
          `Layer ${L.depth}`,
          num(L.posts),
          pct((L.posts / latest.posts) * 100, 1, false),
          parts.map(([g, n]) => `${g} ${num(n)}`).join(' · ') || '—',
        ],
      };
    });
    body.append(card({
      title: `${orgLabel(id)} — the senior hierarchy at ${dateLabel(latest.date)}`,
      sub: `${num(latest.posts)} senior posts · ${num(latest.edges)} reporting lines · `
        + `${latest.depth} layer${latest.depth === 1 ? '' : 's'} · median span ${num(latest.medianSpan)} · source [1]`,
      caption: `Layer 1 is the post nobody in the return reports to. Each layer counts the senior posts at that `
        + `distance below it. Grades are shown per layer because a layer is not a grade: `
        + `${orgLabel(id)} files senior posts of more than one grade at the same distance from the top.`,
      table: fsTable(
        [{ label: 'Layer' }, { label: 'Senior posts', num: true }, { label: 'Share', num: true }, { label: 'Grades present' }],
        layerRows,
      ),
      build: (host) => {
        const maxPosts = Math.max(...latest.layers.map((L) => L.posts), 1);
        const bars = h('div', { class: 'layer-profile' });
        for (const L of latest.layers) {
          bars.append(h('div', { class: 'layer-row' }, [
            h('span', { class: 'metric-label' }, [`Layer ${L.depth}`]),
            h('div', { class: 'layer-bar' }, [
              h('span', { style: { width: `${Math.max(2, (L.posts / maxPosts) * 100)}%` } }),
            ]),
            h('span', { class: 'num' }, [num(L.posts)]),
          ]));
        }
        host.append(bars);
        return null;
      },
      foot: [
        `${num(latest.managers)} of ${num(latest.posts)} senior posts have at least one senior post reporting to them; `
        + `${num(latest.leaves)} have none. Widest span ${num(latest.maxSpan)}. `
        + (latest.rootCount > 1 ? `${num(latest.rootCount)} posts report to nobody in this return, so the department filed more than one top. ` : '')
        + 'Counted over live posts only; posts recorded as eliminated are excluded.',
      ],
    }));

    // ---- has it flattened?
    if (seriesAll.length >= 4) {
      const labels = seriesAll.map((s) => s.date);
      body.append(card({
        title: `${orgLabel(id)} — layers and span over time`,
        sub: `${num(seriesAll.length)} complete filings, ${dateLabel(seriesAll[0].date)} to ${dateLabel(latest.date)} · source [1]`,
        caption: 'Whether the senior estate has been flattening, or simply growing. Layers count the deepest chain in '
          + 'the return; median span is the middle number of senior direct reports among posts that have any. Only '
          + 'filings whose reporting lines fully resolve are plotted, so the line is not continuous in time.',
        build: (host) => {
          return lineChart(host, {
              labels,
              series: [
                { key: 'depth', label: 'Layers (deepest chain)', color: colorFor(0), values: seriesAll.map((s) => s.depth) },
                { key: 'span', label: 'Median senior span', color: colorFor(1), values: seriesAll.map((s) => s.medianSpan) },
              ],
              yFormat: (n) => (n == null ? '—' : String(Math.round(n))),
              yZero: true,
              height: 240,
              title: `${orgLabel(id)} layers and median span`,
              desc: 'Two flat-ish series: the number of management layers and the median number of senior direct reports.',
          });
        },
        foot: [
          `Senior posts in this department went from ${num(seriesAll[0].posts)} at ${dateLabel(seriesAll[0].date)} `
          + `to ${num(latest.posts)} at ${dateLabel(latest.date)}, while the median span moved from `
          + `${num(seriesAll[0].medianSpan)} to ${num(latest.medianSpan)} and the deepest chain from `
          + `${num(seriesAll[0].depth)} to ${num(latest.depth)} layers. `
          + 'A senior estate that grows without changing shape is being scaled, not restructured.',
        ],
      }));
    }

    // ---- the tree itself
    body.append(orgTreeFigure(rows, latest.date, orgLabel(id)));

    // ---- who supervises the most
    const top = latest.spans.slice(0, 12);
    body.append(card({
      title: `The widest spans at ${dateLabel(latest.date)}`,
      sub: `${orgLabel(id)} · senior direct reports only · source [1]`,
      caption: 'The posts with the most senior posts reporting directly to them. A wide span at the top of a '
        + 'department is a flat structure; a wide span in the middle is usually a directorate that has grown '
        + 'without adding a layer.',
      build: (host) => {
        return barChart(host, {
          rows: top.map((s) => ({
            key: s.pur,
            label: `${s.title.slice(0, 46)}${s.title.length > 46 ? '…' : ''}`,
            value: s.reports,
            color: 'var(--accent)',
          })),
          valueFormat: (n) => num(n) + (n === 1 ? ' report' : ' reports'),
          title: 'Widest senior spans of control',
        });
      },
      foot: [
        'Titles are as published. A post appearing here with a small span is not under-employed — the organogram '
        + 'records only senior reports, and most of a department reports to somebody below this boundary.',
      ],
    }));
  };

  loadBtn.remove();
  sel.addEventListener('change', run);
  run();
  return wrap;
}

function orgLabel(id: string): string {
  return ds.meta.orgs.find((o) => o.id === id)?.name ?? id;
}

// ---------------------------------------------------------------------------
// Fig 6.4 — the same year, published twice, with different numbers
// ---------------------------------------------------------------------------
//
// This is the sharpest available answer to "how far behind the market is SCS
// pay", and the answer is that the published figure moved by 17 percentage
// points for an unchanged year between two consecutive reports by the same
// body. It belongs in the trust beat rather than the finding beat, because what
// it establishes is not a gap but the width of the uncertainty around one.
function figSsrbRestatement(fig: StudyFigure): HTMLElement {
  const wrap = h('div', {});
  const slot = h('div', {}, [h('div', { class: 'rank-note' }, ['Reading the Review Body’s reports…'])]);
  wrap.append(slot);
  const token = renderToken;
  loadSsrbGap(ds)
    .then((g) => { if (token === renderToken) clear(slot).append(ssrbRestatementBlock(fig, g)); })
    .catch((err) => {
      if (token !== renderToken) return;
      clear(slot).append(h('div', { class: 'rank-note' }, [`The SSRB series could not be loaded: ${String(err)}`]));
    });
  return wrap;
}

function ssrbRestatementBlock(fig: StudyFigure, g: SsrbGap): HTMLElement {
  const wrap = h('div', {});
  const rs = g.restatements.slice().sort((a, b) => b.spreadPoints - a.spreadPoints);
  const editions = [...new Set(g.figures.map((f) => f.edition))].sort();

  if (!rs.length) {
    wrap.append(h('div', { class: 'rank-note' }, [
      `No restatement found across the ${num(editions.length)} edition(s) whose market-gap chart could be read. `
      + 'That is a finding in itself and it may not survive the next edition.',
    ]));
    return wrap;
  }

  const worst = rs[0];
  const bandName = (b: string) => b.replace(/\b\w/g, (c) => c.toUpperCase());

  wrap.append(card({
    title: 'The gap, as published twice',
    sub: `Senior Salaries Review Body, ${editions.join(' and ')} reports · per cent below the comparator median · source [9]`,
    table: fsTable(
      [{ label: 'Pay band' }, { label: 'Against' }, { label: 'Year', num: true },
        { label: 'As published' }, { label: 'Edition' }, { label: 'Figure' }, { label: 'Page', num: true }],
      rs.flatMap((x) => x.readings.map((rd) => ({
        cells: [bandName(x.band), bandName(x.sector), String(x.year), `${rd.pct}%`,
          `${rd.edition} report`, `Figure ${rd.figureNo}`, String(rd.page)],
      }))),
    ),
    build: (host) => {
      // A dumbbell: one row per restated quantity, a rule between the two
      // published readings. The distance IS the finding, so it is what the mark
      // encodes — not the level, which is what a bar would say.
      const all = rs.flatMap((x) => x.readings.map((rd) => rd.pct));
      const lo = Math.min(...all, 0), hi = Math.max(...all, 0);
      const grid = h('div', { class: 'restate' });
      for (const x of rs) {
        const sorted = x.readings.slice().sort((a, b) => a.edition - b.edition);
        const first = sorted[0], last = sorted[sorted.length - 1];
        const at = (v: number) => ((v - lo) / (hi - lo || 1)) * 100;
        const a = Math.min(at(first.pct), at(last.pct));
        const b = Math.max(at(first.pct), at(last.pct));
        grid.append(h('div', { class: 'restate-row' }, [
          h('span', { class: 'metric-label' }, [`${bandName(x.band)} v ${x.sector} · ${x.year}`]),
          h('div', { class: 'restate-track' }, [
            h('span', { class: 'restate-link', style: { left: `${a}%`, width: `${Math.max(1, b - a)}%` } }),
            h('span', { class: 'restate-dot old', style: { left: `${at(first.pct)}%` }, title: `${first.pct}% — ${first.edition} report, Figure ${first.figureNo}, page ${first.page}` }),
            h('span', { class: 'restate-dot new', style: { left: `${at(last.pct)}%` }, title: `${last.pct}% — ${last.edition} report, Figure ${last.figureNo}, page ${last.page}` }),
          ]),
          h('span', { class: 'num' }, [`${first.pct}% → ${last.pct}%`]),
        ]));
      }
      grid.append(h('div', { class: 'restate-key' }, [
        h('span', {}, [h('span', { class: 'restate-dot old' }), ` as first published`]),
        h('span', {}, [h('span', { class: 'restate-dot new' }), ` as restated`]),
      ]));
      host.append(grid);
      return null;
    },
    foot: [
      `The largest restatement is ${bandName(worst.band)} against the ${worst.sector} sector for ${worst.year}: `
      + `${worst.readings[0].pct}% in the ${worst.readings[0].edition} report and `
      + `${worst.readings[worst.readings.length - 1].pct}% in the ${worst.readings[worst.readings.length - 1].edition} report, `
      + `a movement of ${num(worst.spreadPoints)} percentage points in a year that had already happened.`,
      'Korn Ferry changed its civil service reference levels in October 2023; both readings remain published.',
    ],
  }));
  return wrap;
}

// ---------------------------------------------------------------------------
// Fig 5.11 — the reporting tree, drawn
// ---------------------------------------------------------------------------
//
// A department's senior hierarchy as the department itself drew it. 341 posts
// over five layers does not fit on a screen, and a tree that does not fit is a
// picture of a tree rather than a thing you can read, so this one collapses:
// it opens two layers deep and every post with reports beneath it can be
// expanded. Subtree size travels on the collapsed node, so a closed branch
// still says how much is inside it.
//
// Grade drives colour, on the ORDINAL ramp, because grade is a ladder. Pay does
// not drive anything visual: two thirds of these posts have no published band,
// and encoding a quantity that most of the marks do not have would draw a
// picture of who discloses rather than of who earns.
const TREE_ROW = 22;
const TREE_INDENT = 26;

function orgTreeFigure(rows: PostRow[], date: string, orgName: string): HTMLElement {
  const { roots, nodes, orphans } = orgTree(rows, date);
  const open = new Set<string>();

  // Open the top two layers by default: enough to see the shape, small enough
  // to read without scrolling into a wall of titles.
  const seedOpen = (n: OrgNode) => {
    if (n.depth <= 2 && n.children.length) open.add(n.pur);
    for (const c of n.children) seedOpen(c);
  };
  for (const r of roots) seedOpen(r);

  const host = h('div', { class: 'orgtree-host' });
  const controls = h('div', { class: 'beat-controls' });
  const filter = h('input', {
    class: 'beat-field', type: 'search',
    placeholder: 'Reveal a post or a name…',
    'aria-label': 'Find a post or post-holder in the tree',
    style: { flex: '1 1 220px' },
  }) as HTMLInputElement;
  const expandAll = h('button', { class: 'chip', type: 'button' }, ['Expand all']);
  const collapseAll = h('button', { class: 'chip', type: 'button' }, ['Collapse to the top']);
  controls.append(filter, expandAll, collapseAll);

  const draw = () => {
    const q = filter.value.trim().toLowerCase();
    // A search reveals rather than filters: hiding the unmatched would leave a
    // hit with no line of report above it, which is the one thing this chart
    // exists to show.
    const matched = new Set<string>();
    if (q) {
      const walk = (n: OrgNode, chain: OrgNode[]): void => {
        const hay = `${n.title} ${n.holder ?? ''} ${n.unit ?? ''} ${n.grade}`.toLowerCase();
        if (hay.includes(q)) {
          matched.add(n.pur);
          for (const a of chain) open.add(a.pur);
        }
        for (const c of n.children) walk(c, [...chain, n]);
      };
      for (const r of roots) walk(r, []);
    }

    // Flatten to the visible rows, in reading order.
    const rowsOut: { n: OrgNode; y: number }[] = [];
    let y = 0;
    const push = (n: OrgNode) => {
      rowsOut.push({ n, y });
      y += TREE_ROW;
      if (open.has(n.pur)) for (const c of n.children) push(c);
    };
    for (const r of roots) push(r);

    const maxDepth = Math.max(...rowsOut.map((r) => r.n.depth), 1);
    // Two columns: titles indent by depth, metadata sits in a fixed gutter on
    // the right. Right-aligning the metadata instead let a long grade-plus-name
    // -plus-band string run back under the title it belonged to.
    // Size the metadata gutter to the longest string it has to hold, rather
    // than guessing: a fixed 330px clipped "£205,000–£209,999" mid-figure on
    // the Permanent Secretary, which is the one row everybody looks at first.
    const metaOf = (n: OrgNode) => [
      n.grade,
      n.holder ?? '',
      n.disclosed && n.floor != null ? `${gbp(n.floor)}–${gbp(n.ceil ?? n.floor)}` : 'pay withheld',
    ].filter(Boolean).join(' · ');
    const longestMeta = rowsOut.reduce((a, r2) => Math.max(a, metaOf(r2.n).length), 0);
    const META_W = Math.ceil(longestMeta * 6.4) + 24;   // JetBrains Mono at 0.75rem
    const titleRight = 34 + maxDepth * TREE_INDENT + 300;
    const W = titleRight + META_W;
    const H = Math.max(TREE_ROW, y) + 12;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('width', String(W));
    svg.setAttribute('height', String(H));
    svg.setAttribute('preserveAspectRatio', 'xMinYMin meet');
    svg.setAttribute('role', 'tree');
    svg.setAttribute('aria-label', `${orgName} senior reporting hierarchy at ${dateLabel(date)}`);
    const mkEl = (t: string, attrs: Record<string, string>, parent: Element) => {
      const e = document.createElementNS('http://www.w3.org/2000/svg', t);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      parent.append(e);
      return e;
    };

    const xOf = (n: OrgNode) => 8 + (n.depth - 1) * TREE_INDENT;
    const byPur = new Map(rowsOut.map((r) => [r.n.pur, r]));

    // elbows first, so nodes sit on top of their lines
    for (const { n, y: yy } of rowsOut) {
      if (!open.has(n.pur) || !n.children.length) continue;
      const kids = n.children.map((c) => byPur.get(c.pur)).filter(Boolean) as { n: OrgNode; y: number }[];
      if (!kids.length) continue;
      const x = xOf(n) + 5;
      const lastY = kids[kids.length - 1].y;
      mkEl('line', {
        x1: String(x), y1: String(yy + 14), x2: String(x), y2: String(lastY + 11),
        stroke: 'rgba(26,16,8,0.20)', 'stroke-width': '1',
      }, svg);
      for (const k of kids) {
        mkEl('line', {
          x1: String(x), y1: String(k.y + 11), x2: String(xOf(k.n) + 2), y2: String(k.y + 11),
          stroke: 'rgba(26,16,8,0.20)', 'stroke-width': '1',
        }, svg);
      }
    }

    const gradeCount = Math.max(1, ds.meta.grades.length);
    for (const { n, y: yy } of rowsOut) {
      const x = xOf(n);
      const g = mkEl('g', {
        role: 'treeitem',
        'aria-level': String(n.depth),
        'aria-expanded': n.children.length ? String(open.has(n.pur)) : '',
        tabindex: n.children.length ? '0' : '-1',
        class: 'orgtree-node' + (matched.has(n.pur) ? ' is-match' : ''),
      }, svg);

      // the marker: filled when the post has a published band, hollow when not
      mkEl('rect', {
        x: String(x), y: String(yy + 6), width: '10', height: '10',
        fill: n.disclosed ? ordinalColor(Math.max(0, n.gradeIdx), gradeCount) : 'transparent',
        stroke: ordinalColor(Math.max(0, n.gradeIdx), gradeCount),
        'stroke-width': '1.5',
      }, g);

      if (n.children.length) {
        const t = mkEl('text', {
          x: String(x + 14), y: String(yy + 15),
          style: 'font-family: var(--font-mono); font-size: var(--fs-label-xs); fill: var(--accent); cursor: pointer',
        }, g);
        t.textContent = open.has(n.pur) ? '–' : '+';
      }

      const label = mkEl('text', {
        x: String(x + 26), y: String(yy + 15),
        style: `font-family: var(--font-body); font-size: var(--fs-label); fill: ${matched.has(n.pur) ? 'var(--accent-hover)' : 'var(--text-primary)'}`,
      }, g);
      // Truncate to the space actually available at this depth, not to a fixed
      // character count: a post five layers down has 130px less room than one
      // at the top, and a constant limit overprints the metadata column.
      const budgetPx = titleRight - (x + 26) - 10;
      const maxChars = Math.max(10, Math.floor(budgetPx / 7));
      const suffix = open.has(n.pur) || !n.children.length ? '' : `  (${num(n.size - 1)} below)`;
      const room = Math.max(8, maxChars - suffix.length);
      const shownTitle = n.title.length > room ? n.title.slice(0, room - 1) + '…' : n.title;
      label.textContent = shownTitle + suffix;

      const meta = mkEl('text', {
        x: String(titleRight + 8), y: String(yy + 15),
        style: 'font-family: var(--font-mono); font-size: var(--fs-label-xs); fill: var(--text-muted)',
      }, g);
      meta.textContent = metaOf(n);

      const title = mkEl('title', {}, g);
      title.textContent = `${n.title}\n${n.grade}${n.unit ? ` · ${n.unit}` : ''}`
        + `\n${n.holder ? n.holder : 'no name published'}`
        + `\n${n.disclosed && n.floor != null ? `${gbp(n.floor)}–${gbp(n.ceil ?? n.floor)}` : 'pay withheld'}`
        + (n.children.length ? `\n${num(n.children.length)} direct senior report${n.children.length === 1 ? '' : 's'}, ${num(n.size - 1)} in the subtree` : '\nno senior reports');

      if (n.children.length) {
        const toggle = () => { open.has(n.pur) ? open.delete(n.pur) : open.add(n.pur); draw(); };
        g.addEventListener('click', toggle);
        g.addEventListener('keydown', (e) => {
          const ev = e as KeyboardEvent;
          if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); }
        });
      }
    }

    clear(host).append(svg);

    // The gutter was sized from an estimated character width, which is close
    // but not exact — six labels still ran past the edge and were clipped.
    // Now that the tree is in the document its text can be measured, so the
    // viewBox is widened to whatever it actually needs. Measuring is cheap and
    // it cannot be wrong, which an estimate always eventually is.
    const fit = () => {
      if (!svg.isConnected) return;
      let rightMost = W;
      for (const t of Array.from(svg.querySelectorAll('text'))) {
        try {
          const bb = (t as SVGGraphicsElement).getBBox();
          rightMost = Math.max(rightMost, bb.x + bb.width);
        } catch { /* not rendered: leave the estimate */ }
      }
      const w2 = Math.max(W, Math.ceil(rightMost) + 10);
      svg.setAttribute('viewBox', `0 0 ${w2} ${H}`);
      svg.setAttribute('width', String(w2));
    };
    // Measured on the next frame AND again once the webfonts have landed:
    // getBBox on a text node whose font has not loaded returns a near-zero
    // width, so measuring synchronously silently agrees with whatever estimate
    // it was meant to correct.
    requestAnimationFrame(fit);
    const fonts = (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts;
    if (fonts?.ready) fonts.ready.then(fit).catch(() => {});

    if (q && !matched.size) {
      host.append(h('div', { class: 'rank-note' }, [`Nothing in this filing matches “${filter.value.trim()}”.`]));
    }
  };

  filter.addEventListener('input', draw);
  expandAll.addEventListener('click', () => {
    const all = (n: OrgNode) => { if (n.children.length) open.add(n.pur); n.children.forEach(all); };
    roots.forEach(all); draw();
  });
  collapseAll.addEventListener('click', () => { open.clear(); for (const r of roots) if (r.children.length) open.add(r.pur); draw(); });
  draw();

  return card({
    title: `${orgName} — the reporting tree at ${dateLabel(date)}`,
    sub: (orphans > 0
      ? `${num(nodes)} of ${num(nodes + orphans)} senior posts placed in the hierarchy`
      : `${num(nodes)} senior posts, as filed`)
      + ' · click a post to open or close it · source [1]',
    caption: 'The hierarchy as the department drew it. A filled marker is a post with a published pay band; a hollow '
      + 'one is a post whose pay was withheld, which is most of them. Colour is grade, on the ordinal ramp. Nothing '
      + 'here is scaled by pay: two thirds of these posts have no published figure, and sizing marks by a quantity '
      + 'most of them lack would draw a picture of who discloses rather than of who earns.',
    table: fsTable(
      [{ label: 'Post' }, { label: 'Grade' }, { label: 'Layer', num: true }, { label: 'Direct reports', num: true },
        { label: 'Post-holder' }, { label: 'Published band', num: true }],
      (() => {
        const out: { cells: string[] }[] = [];
        const walk = (n: OrgNode) => {
          out.push({
            cells: [
              `${'— '.repeat(Math.max(0, n.depth - 1))}${n.title}`,
              n.grade, String(n.depth), num(n.children.length),
              n.holder ?? '—',
              n.disclosed && n.floor != null ? `${gbp(n.floor)}–${gbp(n.ceil ?? n.floor)}` : 'withheld',
            ],
          });
          n.children.forEach(walk);
        };
        roots.forEach(walk);
        return out;
      })(),
      { maxHeight: '520px' },
    ),
    build: (h2) => { h2.append(controls, host); return null; },
    foot: [
      orphans > 0
        ? `${num(orphans)} post${orphans === 1 ? '' : 's'} could not be placed — no usable reference, a duplicated one, `
          + 'or a reporting line pointing outside this filing. They are shown at the top level rather than dropped.'
        : 'Every post in this filing resolved to a place in the hierarchy.',
      'The tree stops at the senior boundary. Almost every post here also manages staff below the SCS, and none of '
      + 'that is in the organogram, so a post with no children is not a post with no team.',
    ],
  });
}
