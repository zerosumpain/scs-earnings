// Next move — what digital, data and technology leaders are paid in the civil
// service, next door and outside, and what an offer is worth against staying.
//
// Three kinds of number meet here and are never blended: pay as filed (a £5,000
// band), pay as published by other public bodies, and what guides and adverts
// say. Each row says which it is. What a reader types in stays in this browser:
// it is never put in the link, sent anywhere or written to the console.
import { h, append, clear } from './dom';
import { fetchJson } from './data';
import { gbp, num, dateLabel } from './format';
import { type Insights, type Kind } from './insights';
import { type Benchmarks, type ItjwFile, loadItjwLayer, scsPayBands } from './benchmarks';
import {
  type Level, type Range, type Package, placeWords, placeIn, against, onPromotion, inside, outside, breakEven,
  addMonths, isMonth, monthsBetween, searchPlan, demand, type Step, stepWords,
} from './move-calc';

interface Source { publisher: string; title: string; url: string; date: string }
interface Guide { level: Level; role: string; who: string; lo: number; mid: number | null; midIs: 'median' | 'average' | null; hi: number; src: string; more?: boolean }
interface Post { role: string; body: string; lo: number; hi: number; src: string; note?: string }
interface Advert { level: Level; role: string; body: string; lo: number | null; hi: number; src: string; note?: string }
interface Market {
  schema: number; reviewed: string; note: string; sources: Record<string, Source>;
  sectorMedians: { src: string; asOf: string; caveat: string; rows: { level: Level; civil: number; public: number; private: number }[] };
  official: { src: string; asOf: string; rows: { level: Level; digital: number; all: number }[] };
  outside: Guide[];
  sectors: { src: string; role: string; rows: [string, number, number][] };
  package: { src: string; people: number; bonus: number; equity: number; cashMedian: number; equityMedian: number };
  nextdoor: Post[]; nextdoorNote: string; adverts: Advert[];
  pension: { src: string; now: number; next: number; nextFrom: string; accrual: number; member: number };
  progression: { src: string; page: string; from: string; bands: Step[]; note: string };
  rules: { id: string; head: string; text: string; src: string; page: string | null; src2?: string; page2?: string }[];
  turnover: { src: string; years: string; post: number; grade: number; minimum: number; external: number; digitalResign: number; digitalTurnover: number; allTurnover: number; caveat: string };
  timing: { searchWeeks: [number, number]; topWeeks: [number, number]; src: string; noticeMonths: number };
  signals: { id: string; way: 'for' | 'against' | 'wait'; head: string; text: string; src: string }[];
}

export interface MoveDeps { insights: Insights | null; bench: Benchmarks | null; go: (tab: string) => void }

const LEVELS: Level[] = [1, 2, 3];
const GRADE: Record<Level, string> = { 1: 'Deputy Director', 2: 'Director', 3: 'Director General' };
const KIND: Record<Kind, string> = { data: 'Data', digital: 'Digital', technology: 'Technology', cyber: 'Cyber', other: 'Other' };
const k = (n: number) => `£${Math.round(n / 1000)}k`;
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthWords = (ym: string) => `${MONTH[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
const span = (a: string, b: string) => (a === b ? monthWords(a) : a.slice(0, 4) === b.slice(0, 4) ? `${MONTH[Number(a.slice(5)) - 1]} to ${monthWords(b)}` : `${monthWords(a)} to ${monthWords(b)}`);

// ---------------------------------------------------------------------------
// What the reader types. This browser only.
// ---------------------------------------------------------------------------
interface Mine {
  level: Level; pay: number | null; bonus: number; since: string; from: string;
  offer: number | null; offerBonus: number; offerPension: number; offerExtra: number; pension: 'now' | 'next';
}
const KEY = 'scs-move-v1';
const nowMonth = () => new Date().toISOString().slice(0, 7);
const blank = (): Mine => ({ level: 2, pay: null, bonus: 0, since: '', from: addMonths(nowMonth(), 1), offer: null, offerBonus: 15, offerPension: 8, offerExtra: 0, pension: 'now' });
function readMine(): Mine {
  const b = blank();
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!v || typeof v !== 'object') return b;
    const n = (x: unknown, or: number, most: number) => (typeof x === 'number' && x >= 0 && x <= most ? x : or);
    const money = (x: unknown) => (typeof x === 'number' && x > 0 && x <= 5_000_000 ? x : null);
    return {
      level: LEVELS.includes(v.level) ? v.level : b.level, pay: money(v.pay), offer: money(v.offer),
      bonus: n(v.bonus, 0, 1e6), offerBonus: n(v.offerBonus, 15, 500), offerPension: n(v.offerPension, 8, 100), offerExtra: n(v.offerExtra, 0, 1e7),
      since: isMonth(v.since) ? v.since : '', from: isMonth(v.from) && v.from >= nowMonth() ? v.from : b.from,
      pension: v.pension === 'next' ? 'next' : 'now',
    };
  } catch { return b; }
}
const saveMine = (m: Mine) => { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* storage off */ } };

let mine: Mine | null = null;
let kind: Kind | 'all' = 'all';
let market: Market | null = null;
let itjw: ItjwFile | null = null;

// ---------------------------------------------------------------------------

export function viewMove(deps: MoveDeps): HTMLElement {
  mine ??= readMine();
  const root = h('div', { class: 'move' });
  const start = () => draw(root, deps);
  if (market) { start(); return root; }
  root.append(h('section', { class: 'mv-cover', 'data-ground': 'petrol' }, [h('h1', { class: 'cover-title' }, ['Next move']), h('p', { class: 'plabel' }, ['Loading the market…'])]));
  Promise.all([
    fetchJson<Market>('./data/market.json').then((m) => { market = m; }),
    loadItjwLayer().then((f) => { itjw = f; }).catch(() => { itjw = null; }),
  ]).then(start).catch((err) => { root.append(h('p', { class: 'rank-note' }, [`The market file could not be loaded: ${String(err)}`])); });
  return root;
}

function draw(root: HTMLElement, deps: MoveDeps): void {
  const m = market!, me = mine!;
  const key = (document.activeElement as HTMLElement | null)?.dataset?.k;
  const redraw = () => { saveMine(me); draw(root, deps); };
  // Typing must not rebuild the field being typed in, so only the ruler follows it.
  const mark = () => { root.querySelector('.mv-cover')?.replaceWith(ruler(m, me, deps, redraw)); };
  append(clear(root), [
    ruler(m, me, deps, redraw), position(m, me, deps, redraw, mark), abroad(m), asked(), rung(m, me, deps, redraw), when(m, me), rules(m), evidence(m),
  ]);
  if (key) root.querySelector<HTMLElement>(`[data-k="${key}"]`)?.focus({ preventScroll: true });
}

function rangesOf(bm: Benchmarks | null): Partial<Record<Level, Range>> {
  const newest = bm ? scsPayBands(bm).filter((x) => x.value).sort((a, b) => b.year - a.year)[0]?.value : null;
  const out: Partial<Record<Level, Range>> = {};
  for (const l of LEVELS) { const b = newest?.bands.find((x) => x.band === String(l)); if (b) out[l] = { min: b.min, max: b.max }; }
  return out;
}
const bandsAt = (ins: Insights | null, level: Level) => (ins?.posts ?? []).filter((p) => p[1] === level && p[4] != null && p[5] != null).map((p) => ({ floor: p[4] as number, ceil: p[5] as number }));

const cite = (m: Market, id: string, page?: string | null): HTMLElement => {
  const s = m.sources[id];
  return h('a', { class: 'cite', href: s.url, target: '_blank', rel: 'noopener', title: s.title }, [`${s.publisher}${page ? `, page ${page}` : ''}`]);
};
const levelPicker = (me: Mine, redraw: () => void, label: string) => h('div', { class: 'opts', role: 'group', 'aria-label': label }, LEVELS.map((l) => h('button', {
  class: 'opt', type: 'button', 'aria-pressed': String(me.level === l), 'data-k': `lv-${l}`, onClick: () => { me.level = l; redraw(); },
}, [GRADE[l]])));
const head = (id: string, title: string, line: string) => h('header', { class: 'mv-head' }, [h('h2', { id }, [title]), h('p', {}, [line])]);

// ---------------------------------------------------------------------------
// The ruler — every kind of pay for one grade on one scale
// ---------------------------------------------------------------------------
function ruler(m: Market, me: Mine, deps: MoveDeps, redraw: () => void): HTMLElement {
  const level = me.level, range = rangesOf(deps.bench)[level];
  const guides = m.outside.filter((g) => g.level === level);
  const doors = level === 1 ? m.nextdoor.filter((p) => p.lo < 180000) : m.nextdoor;
  const bands = bandsAt(deps.insights, level);
  const med = m.sectorMedians.rows.find((r) => r.level === level);
  const all = [...guides.flatMap((g) => [g.lo, g.hi]), ...doors.flatMap((p) => [p.lo, p.hi]), ...(range ? [range.min, range.max] : []), ...bands.flatMap((b) => [b.floor, b.ceil]), ...(med ? [med.private] : []), ...(me.pay ? [me.pay] : [])];
  const lo = Math.floor((Math.min(...all) - 5000) / 20000) * 20000, hi = Math.ceil((Math.max(...all) + 5000) / 20000) * 20000;
  const x = (v: number) => `${((v - lo) / (hi - lo)) * 100}%`, w = (a: number, b: number) => `${((b - a) / (hi - lo)) * 100}%`;

  const row = (name: string, sub: string, marks: (Node | null)[], say: string, cls = '') => h('div', { class: `rl-row ${cls}` }, [
    h('div', { class: 'rl-name' }, [h('b', {}, [name]), h('span', {}, [sub])]),
    append(h('div', { class: 'rl-track', role: 'img', 'aria-label': say }), marks),
  ]);
  const bar = (a: number, b: number, cls = '') => h('i', { class: `rl-bar ${cls}`, style: { left: x(a), width: w(a, b) } });
  // Beside the end of the bar; before its start when the end is near the edge.
  const tag = (v: number, text: string, start?: number) => (start != null && (v - lo) / (hi - lo) > 0.72
    ? h('span', { class: 'rl-tag rl-before', style: { right: `calc(100% - ${x(start)})` } }, [text])
    : h('span', { class: 'rl-tag', style: { left: x(v) } }, [text]));
  const group = (t: string) => h('p', { class: 'rl-group plabel' }, [t]);

  // One square per post, stacked where bands share a floor.
  const at = new Map<number, number>();
  const squares = bands.map((b) => { const i = at.get(b.floor) ?? 0; at.set(b.floor, i + 1); return h('i', { class: 'rl-sq', style: { left: x(b.floor), bottom: `${i * 7}px`, width: `calc(${w(0, 5000)} - 1px)` } }); });
  const tall = Math.max(1, ...at.values());

  // Posts next door, on as many lines as it takes for none to hide another.
  const lanes: number[] = [];
  const blocks = [...doors].sort((a, b) => a.lo - b.lo).map((p) => {
    let lane = lanes.findIndex((end) => end < p.lo);
    if (lane < 0) lane = lanes.push(0) - 1;
    lanes[lane] = Math.max(p.hi, p.lo + (hi - lo) * 0.008);
    return h('i', { class: 'rl-post', style: { left: x(p.lo), width: `max(6px, ${w(p.lo, p.hi)})`, top: `${lane * 12}px` }, title: `${p.role}, ${p.body}: ${p.lo === p.hi ? gbp(p.lo) : `${gbp(p.lo)}–${gbp(p.hi)}`}` });
  });

  const ticks: number[] = [];
  const step = hi - lo > 200000 ? 40000 : 20000;
  for (let v = Math.ceil(lo / step) * step; v < hi; v += step) ticks.push(v);

  const rows = append(h('div', { class: 'rl' }), [
    h('div', { class: 'rl-axis', 'aria-hidden': 'true' }, [h('span'), h('div', { class: 'rl-track' }, ticks.map((v) => h('span', { style: { left: x(v) } }, [k(v)])))]),
    group('In the civil service'),
    range ? row(`${GRADE[level]} range`, 'official, 2026/27', [bar(range.min, range.max, 'rl-solid'), tag(range.max, `${k(range.min)}–${k(range.max)}`, range.min)], `${gbp(range.min)} to ${gbp(range.max)}`) : null,
    bands.length ? row('Digital posts', `${num(bands.length)} with pay published`, squares, `${bands.length} digital, data and technology posts by £5,000 band`, 'rl-tall') : null,
    med ? group('The same grade in other sectors, middle pay') : null,
    med ? row('Every senior job', `Korn Ferry, ${m.sectorMedians.asOf}`, [
      h('i', { class: 'rl-dot', style: { left: x(med.civil) } }), h('i', { class: 'rl-dot rl-b', style: { left: x(med.public) } }), h('i', { class: 'rl-dot rl-c', style: { left: x(med.private) } }),
      tag(med.private, `Civil service ${k(med.civil)}, wider public ${k(med.public)}, private ${k(med.private)}`),
    ], `Civil service ${gbp(med.civil)}, wider public sector ${gbp(med.public)}, private sector ${gbp(med.private)}`) : null,
    group('Next door: digital leaders at other public bodies'),
    row('One block each', `${doors.length} published posts`, blocks, doors.map((p) => `${p.role}, ${p.body}, ${gbp(p.lo)}`).join('; '), 'rl-doors'),
    group('Outside: what the pay guides say'),
    ...guides.map((g) => row(g.role, g.who, [
      bar(g.lo, g.hi, 'rl-out'), g.mid != null ? h('i', { class: 'rl-mid', style: { left: x(g.mid) } }) : null,
      tag(g.hi, `${k(g.lo)}–${k(g.hi)}${g.more ? ' or more' : ''}${g.mid != null ? `, ${g.midIs} ${k(g.mid)}` : ''}`, g.lo),
    ], `${gbp(g.lo)} to ${gbp(g.hi)}${g.mid != null ? `, ${g.midIs} ${gbp(g.mid)}` : ''}`)),
  ]);
  rows.style.setProperty('--tall', `${Math.max(26, tall * 7 + 4)}px`);
  rows.style.setProperty('--doors', `${lanes.length * 12}px`);
  if (me.pay) rows.append(h('div', { class: 'rl-you', 'aria-hidden': 'true' }, [h('span'), h('div', { class: 'rl-track' }, [h('i', { style: { left: x(me.pay) } }, [h('b', {}, ['You'])])])]));

  return h('section', { class: 'mv-cover', 'data-ground': 'petrol', 'aria-labelledby': 'mv-t' }, [
    h('div', { class: 'mv-top' }, [
      h('h1', { class: 'cover-title', id: 'mv-t' }, ['Next move']),
      h('div', { class: 'mv-intro' }, [
        h('p', { class: 'cover-line' }, ['What digital, data and technology leaders are paid here, next door and outside, and when it makes sense to go.']),
        levelPicker(me, redraw, 'Grade'),
      ]),
    ]),
    rows,
    h('p', { class: 'mv-foot' }, [
      'Base pay. Guide figures are asking rates for new hires, mostly in London, and leave out bonus and shares. Matching an outside job to a grade is a judgement. ', level === 1 ? '' : m.nextdoorNote,
    ]),
  ]);
}

// ---------------------------------------------------------------------------
// Your position — where you sit, and four ways to move
// ---------------------------------------------------------------------------
function amongWords(c: { n: number; below: number; above: number; same: number }): string {
  const parts = ([[c.below, 'less'], [c.above, 'more'], [c.same, 'about the same']] as [number, string][]).filter(([v]) => v > 0);
  if (parts.length === 1) return `All ${num(c.n)} digital posts at the grade that publish their pay are paid ${parts[0][1]}.`;
  const said = parts.map(([v, t], i) => (i ? `${num(v)} ${t}` : `${num(v)} are paid ${t}`));
  return `Of ${num(c.n)} digital posts at the grade that publish their pay, ${said.slice(0, -1).join(', ')} and ${said[said.length - 1]}.`;
}

function position(m: Market, me: Mine, deps: MoveDeps, redraw: () => void, mark: () => void): HTMLElement {
  const ranges = rangesOf(deps.bench), range = ranges[me.level], bands = bandsAt(deps.insights, me.level);
  const official = m.official.rows.find((r) => r.level === me.level);
  const example = official?.digital ?? (range ? Math.round((range.min + range.max) / 2000) * 1000 : 150000);
  const out = h('div', { class: 'ps-out', 'aria-live': 'polite' });

  const field = (id: string, label: string, value: number | null, on: (n: number | null) => void, o: { unit: '£' | '%'; ph?: string; step?: string } = { unit: '£' }) => {
    const input = h('input', { id, class: 'num-in', type: 'number', inputmode: 'numeric', min: '0', step: o.step ?? (o.unit === '£' ? '1000' : '1'), placeholder: o.ph, 'data-k': id, autocomplete: 'off' });
    if (value != null) input.value = String(value);
    input.addEventListener('input', () => { const n = input.value === '' ? null : Number(input.value); on(n != null && Number.isFinite(n) && n >= 0 ? n : null); saveMine(me); show(); if (id === 'f-pay') mark(); });
    return h('div', { class: 'fld' }, [h('label', { for: id }, [label]), h('div', { class: 'fld-in' }, [h('span', { 'aria-hidden': 'true' }, [o.unit]), input])]);
  };

  const inputs = h('div', { class: 'ps-in' }, [
    h('h3', {}, ['Where you are']),
    levelPicker(me, redraw, 'Your grade'),
    h('div', { class: 'flds' }, [
      field('f-pay', 'Base pay', me.pay, (n) => { me.pay = n || null; }, { unit: '£', ph: String(example) }),
      field('f-bonus', 'Bonus last year', me.bonus || null, (n) => { me.bonus = n ?? 0; }, { unit: '£', ph: '0' }),
    ]),
    h('p', { class: 'fld-l' }, ['Count the civil service pension at']),
    h('div', { class: 'opts', role: 'group', 'aria-label': 'Pension rate' }, ([['now', `${m.pension.now}%, this year’s rate`], ['next', `${m.pension.next}%, from ${m.pension.nextFrom}`]] as const).map(([id, label]) => h('button', {
      class: 'opt', type: 'button', 'aria-pressed': String(me.pension === id), 'data-k': `pen-${id}`, onClick: () => { me.pension = id; redraw(); },
    }, [label]))),
    h('h3', {}, ['An outside offer']),
    h('div', { class: 'flds' }, [
      field('f-offer', 'Base pay', me.offer, (n) => { me.offer = n || null; }, { unit: '£', ph: 'the break-even' }),
      field('f-ob', 'Bonus', me.offerBonus, (n) => { me.offerBonus = n ?? 0; }, { unit: '%' }),
      field('f-op', 'Employer pension', me.offerPension, (n) => { me.offerPension = n ?? 0; }, { unit: '%' }),
      field('f-ox', 'Shares and car, a year', me.offerExtra || null, (n) => { me.offerExtra = n ?? 0; }, { unit: '£', ph: '0' }),
    ]),
    h('p', { class: 'ps-safe' }, ['Saved in this browser only. It is not in the link you copy. ', h('button', { class: 'txt-btn', type: 'button', 'data-k': 'ps-clear', onClick: () => { Object.assign(me, blank(), { level: me.level }); redraw(); } }, ['Clear it'])]),
  ]);

  function show(): void {
    const pay = me.pay ?? example, rate = m.pension[me.pension];
    const stay = inside(pay, me.bonus, rate), next = (me.level + 1) as Level, nextRange = me.level < 3 ? ranges[next] : undefined;
    const even = breakEven(stay.total, me.offerBonus, me.offerPension, me.offerExtra);
    const offer = outside(me.offer ?? Math.round(even), me.offerBonus, me.offerPension, me.offerExtra);
    const up = nextRange ? inside(onPromotion(pay, nextRange), me.bonus, rate) : null;
    const guides = m.outside.filter((g) => g.level === me.level && g.mid != null).map((g) => g.mid as number).sort((a, b) => a - b);
    const typical = guides.length ? guides[Math.floor((guides.length - 1) / 2)] : null;

    const ways: { name: string; note: string; p: Package; cls?: string }[] = [
      { name: 'Stay', note: 'what you have now', p: stay },
      { name: 'Move across', note: 'same grade, no rise', p: stay },
      ...(up ? [{ name: 'Be promoted', note: `${GRADE[next]}, start at ${gbp(up.base)}`, p: up }] : []),
      { name: me.offer ? 'Take the offer' : 'Break even outside', note: `base ${gbp(offer.base)}`, p: offer, cls: 'hot' },
    ];
    const step = stepWords(pay, range, m.progression.bands.find((b) => b.level === me.level), gbp);
    const most = Math.max(...ways.map((y) => y.p.total));
    const seg = (v: number, cls: string, name: string) => (v > 0 ? h('i', { class: cls, style: { width: `${(v / most) * 100}%` }, title: `${name}: ${gbp(v)}` }) : null);
    const c = against(pay, bands);
    const diff = offer.total - stay.total;

    append(clear(out), [
      h('p', { class: 'plabel' }, [me.pay ? 'Your position' : `Example: the middle digital ${GRADE[me.level]}. Put your own pay in.`]),
      h('p', { class: 'ps-fig' }, [me.offer ? `${diff >= 0 ? '+' : '−'}${gbp(Math.abs(Math.round(diff / 100) * 100))}` : gbp(Math.round(even / 500) * 500)]),
      h('p', { class: 'ps-line' }, [
        me.offer
          ? `a year is what the offer comes to against staying, with bonus and pension counted. It breaks even at a base of ${gbp(Math.round(even / 500) * 500)}.`
          : `is the outside base that matches ${gbp(pay)} here, with ${me.offerBonus}% bonus and ${me.offerPension}% pension. Less than that is a pay cut.`,
      ]),
      h('div', { class: 'ways' }, ways.map((y) => h('div', { class: `way ${y.cls ?? ''}` }, [
        h('div', { class: 'way-name' }, [h('b', {}, [y.name]), h('span', {}, [y.note])]),
        append(h('div', { class: 'way-bar', role: 'img', 'aria-label': `Base ${gbp(y.p.base)}, bonus ${gbp(y.p.bonus)}, pension ${gbp(y.p.pension)}, other ${gbp(y.p.extra)}` }), [
          seg(y.p.base, 'w-base', 'Base'), seg(y.p.bonus, 'w-bonus', 'Bonus'), seg(y.p.pension, 'w-pension', 'Pension'), seg(y.p.extra, 'w-extra', 'Shares and car'),
        ]),
        h('b', { class: 'way-v' }, [gbp(y.p.total)]),
      ]))),
      h('ul', { class: 'way-key' }, [['w-base', 'Base'], ['w-bonus', 'Bonus'], ['w-pension', 'Employer pension'], ['w-extra', 'Shares and car']].map(([cls, t]) => h('li', {}, [h('i', { class: cls }), t]))),
      h('ul', { class: 'ps-facts' }, [
        range ? h('li', {}, [`${gbp(pay)} is ${placeWords(pay, range)}, which runs from ${gbp(range.min)} to ${gbp(range.max)}.`,
          h('span', { class: 'place', role: 'img', 'aria-label': `${Math.round(placeIn(pay, range) * 100)}% of the way up` }, [h('i', { style: { left: `${Math.max(0, Math.min(1, placeIn(pay, range))) * 100}%` } })])]) : null,
        c.n ? h('li', {}, [amongWords(c)]) : null,
        typical ? h('li', {}, [`The guides above centre on about ${k(typical)} for a comparable outside job. That is ${typical >= even ? `${k(typical - even)} over` : `${k(even - typical)} short of`} your break-even base.`]) : null,
        step ? h('li', {}, [step]) : null,
        up ? h('li', {}, [`Promotion would add ${gbp(up.base - pay)} to base pay. Someone hired into the same job from outside can negotiate.`]) : null,
      ].filter((x): x is HTMLLIElement => x != null)),
      h('p', { class: 'ps-note' }, [`Before tax. The employer’s rate is what the pension costs, not what it is worth to you: each year builds a pension of ${m.pension.accrual}% of that year’s pay, for life, rising with prices. Outside, shares can also come to nothing.`]),
    ]);
  }
  show();
  return h('section', { class: 'mv-sec', 'data-ground': 'cream', 'aria-labelledby': 'ps-t' }, [
    head('ps-t', 'Stay or go', 'Base pay is only part of it. The civil service pension is large and outside bonuses are not certain, so compare the whole thing.'),
    h('div', { class: 'ps' }, [inputs, out]),
  ]);
}

// ---------------------------------------------------------------------------
// Outside — sectors and what is in a package
// ---------------------------------------------------------------------------
function abroad(m: Market): HTMLElement {
  const rows = m.sectors.rows, hi = Math.max(...rows.map((r) => r[2])), p = m.package;
  return h('section', { class: 'mv-sec', 'data-ground': 'orange', 'aria-labelledby': 'ab-t' }, [
    head('ab-t', 'Which sector matters most', `The same title pays twice as much in a bank as in a charity. This is the ${m.sectors.role} in each.`),
    h('div', { class: 'ab' }, [
      h('div', { class: 'secs' }, rows.map(([name, a, b]) => h('div', { class: 'sec' }, [
        h('span', { class: 'sec-n' }, [name]),
        h('div', { class: 'sec-t', role: 'img', 'aria-label': `${gbp(a)} to ${gbp(b)}` }, [h('i', { style: { left: `${(a / hi) * 100}%`, width: `${((b - a) / hi) * 100}%` } })]),
        h('b', {}, [`${k(a)}–${k(b)}`]),
      ]))),
      h('div', { class: 'ab-side' }, [
        h('p', { class: 'ab-fig' }, [`${p.bonus} in 100`]),
        h('p', {}, [`data and AI officers in the UK get a cash bonus, and ${p.equity} in 100 get shares or something like them. The middle one is paid ${gbp(p.cashMedian)} in cash.`]),
        h('p', { class: 'ab-fig' }, [gbp(p.equityMedian)]),
        h('p', {}, ['a year is the middle value of those shares. They depend on staying and on the company doing well, so do not count them as pay.']),
        h('p', { class: 'mv-src' }, [cite(m, p.src), ` asked ${p.people} people. Sector ranges: `, cite(m, m.sectors.src), ', lowest to highest.']),
      ]),
    ]),
  ]);
}

// ---------------------------------------------------------------------------
// What the adverts say. IT Jobs Watch, CC BY-NC-SA: its notice stays with it.
// ---------------------------------------------------------------------------
type Itjw = ItjwFile['roles'][number] & { skills?: [string, number][] };
function asked(): HTMLElement | null {
  if (!itjw) return null;
  const f = itjw, lead = (f.roles as Itjw[]).filter((r) => r.group === 'leadership' && r.status === 'ok' && r.median != null);
  if (!lead.length) return null;
  const rows = lead.map((r) => ({ r, before: Number(r.prior?.[0]?.[1]) || null, times: demand(r.n, Number(r.prior?.[0]?.[1]) || null) })).sort((a, b) => (b.times ?? 0) - (a.times ?? 0));
  const top = rows.find((x) => (x.before ?? 0) >= 20);
  // A skill counts once for each title that lists it, weighted by its share there.
  const skill = new Map<string, number>();
  for (const { r } of rows) for (const [name, share] of r.skills ?? []) skill.set(name, (skill.get(name) ?? 0) + share / rows.length);
  const skills = [...skill].sort((a, b) => b[1] - a[1]).slice(0, 12), most = skills[0]?.[1] ?? 1;
  const none = (f.roles as Itjw[]).filter((r) => r.status === 'absent' && r.group === 'leadership').map((r) => r.title);
  const allTimes = demand(f.marketBaseline.n, f.marketBaseline.prior?.[0]?.[1] ?? null);
  const maxN = Math.max(...rows.map((x) => Math.max(x.r.n ?? 0, x.before ?? 0)));
  return h('section', { class: 'mv-sec', 'data-ground': 'ink', 'aria-labelledby': 'as-t' }, [
    head('as-t', 'What the adverts ask for', top ? `${top.r.title} is the title growing fastest: ${num(top.r.n)} adverts named a salary in the last six months, against ${num(top.before)} a year before.` : 'Titles advertised in the last six months.'),
    h('div', { class: 'as' }, [
      h('div', {}, [
        h('h3', {}, ['Titles, now and a year ago']),
        h('div', { class: 'dems' }, rows.map(({ r, before }) => h('div', { class: 'dem' }, [
          h('div', { class: 'dem-n' }, [h('b', {}, [r.title]), h('span', {}, [`middle advert ${k(r.median as number)}`])]),
          h('div', { class: 'dem-t', role: 'img', 'aria-label': `${r.n} adverts now, ${before ?? 0} a year before` }, [
            h('i', { class: 'now', style: { width: `${((r.n ?? 0) / maxN) * 100}%` } }), h('i', { class: 'was', style: { width: `${((before ?? 0) / maxN) * 100}%` } }),
          ]),
          h('span', { class: 'dem-v' }, [`${num(r.n)}`, h('em', {}, [` was ${num(before)}`])]),
        ]))),
      ]),
      h('div', {}, [
        h('h3', {}, ['Skills they name']),
        h('div', { class: 'skills' }, skills.map(([name, v]) => h('div', { class: 'skill' }, [h('span', {}, [name]), h('div', { class: 'skill-t', 'aria-hidden': 'true' }, [h('i', { style: { width: `${(v / most) * 100}%` } })]), h('b', {}, [`${Math.round(v)}%`])]))),
        h('p', { class: 'mv-foot' }, ['The average share of these adverts that name each skill. Titles whose top twelve leave a skill out count as nothing, so the true shares are a little higher.']),
      ]),
    ]),
    h('p', { class: 'mv-foot' }, [
      `${allTimes ? `Adverts for every IT job rose ${allTimes.toFixed(1)} times over the same year on this site, so read the ranking and not the size of each rise. ` : ''}These are the lower and middle of the market: the largest jobs go through search firms and are not advertised.${none.length ? ` Nothing is listed at all under ${none.slice(0, -1).join(', ')}${none.length > 1 ? ' or ' : ''}${none[none.length - 1]}.` : ''}`,
    ]),
    h('p', { class: 'mv-src' }, [
      h('a', { class: 'cite', href: f.licence.attributionUrl, target: '_blank', rel: 'noopener' }, ['Source: IT Jobs Watch']), ', ',
      h('a', { class: 'cite', href: f.licence.url, target: '_blank', rel: 'noopener' }, [f.licence.name]), `, six months to ${dateLabel(f.period.windowEnd)}.`,
    ]),
  ]);
}

// ---------------------------------------------------------------------------
// The next rung — who holds the jobs above, and what has been advertised
// ---------------------------------------------------------------------------
function rung(m: Market, me: Mine, deps: MoveDeps, redraw: () => void): HTMLElement | null {
  const ins = deps.insights;
  if (!ins) return null;
  const level = Math.min(3, me.level + 1) as Level;
  const posts = ins.posts.filter((p) => p[1] === level);
  const kinds = (Object.keys(KIND) as Kind[]).filter((x) => posts.some((p) => p[6] === x));
  if (kind !== 'all' && !kinds.includes(kind)) kind = 'all';
  const show = posts.filter((p) => kind === 'all' || p[6] === kind);
  const byOrg = new Map<number, typeof show>();
  for (const p of show) byOrg.set(p[0], [...(byOrg.get(p[0]) ?? []), p]);
  const orgs = [...byOrg].sort((a, b) => b[1].length - a[1].length);
  const ads = m.adverts.filter((a) => a.level === level);
  const opt = (id: Kind | 'all', label: string) => h('button', { class: 'opt', type: 'button', 'aria-pressed': String(kind === id), 'data-k': `kd-${id}`, onClick: () => { kind = id; redraw(); } }, [label]);
  return h('section', { class: 'mv-sec', 'data-ground': 'sky', 'aria-labelledby': 'rg-t' }, [
    head('rg-t', me.level === 3 ? 'The jobs at your grade' : 'The jobs above', `${num(posts.length)} digital, data and technology ${GRADE[level]} posts are filed now, in ${new Set(posts.map((p) => p[0])).size} departments.`),
    h('div', { class: 'opts', role: 'group', 'aria-label': 'Kind of post' }, [opt('all', 'All'), ...kinds.map((x) => opt(x, `${KIND[x]} ${posts.filter((p) => p[6] === x).length}`))]),
    h('div', { class: 'rg' }, [
      h('div', { class: 'rg-orgs' }, orgs.map(([i, list]) => h('details', { class: 'rg-org', open: orgs.length < 6 }, [
        h('summary', {}, [h('b', {}, [ins.orgs[i][1]]), h('span', { class: 'rg-sq', 'aria-hidden': 'true' }, list.map(() => h('i'))), h('span', { class: 'rg-n' }, [`${list.length}`])]),
        h('ul', {}, list.map((p) => h('li', {}, [h('span', {}, [p[2], p[3] && p[3] !== p[2] ? h('em', {}, [p[3]]) : '']), h('b', {}, [p[4] == null || p[5] == null ? 'not published' : p[4] === p[5] ? k(p[4]) : `${k(p[4])}–${k(p[5])}`])]))),
        h('p', { class: 'plabel' }, [`Filed ${dateLabel(ins.orgs[i][2])}`]),
      ]))),
      ads.length ? h('div', { class: 'rg-ads' }, [
        h('h3', {}, ['What was offered']),
        h('ul', {}, ads.map((a) => h('li', {}, [
          h('b', { class: 'ad-v' }, [a.lo != null && a.lo !== a.hi ? `${k(a.lo)}–${k(a.hi)}` : k(a.hi)]),
          h('span', {}, [a.role, h('em', {}, [`${a.body}${a.note ? `. ${a.note}` : ''}. `, cite(m, a.src)])]),
        ]))),
        h('p', { class: 'mv-foot' }, ['Salaries in recent adverts, mostly read in press reports and reposts, not on Civil Service Jobs.']),
      ]) : h('div', {}),
    ]),
    h('button', { class: 'pbtn', type: 'button', onClick: () => deps.go('roles') }, ['Search every similar role']),
  ]);
}

// ---------------------------------------------------------------------------
// When
// ---------------------------------------------------------------------------
function when(m: Market, me: Mine): HTMLElement {
  const t = m.turnover, dates = h('div', { class: 'wn-dates', 'aria-live': 'polite' });
  const show = () => {
    const top = me.level === 3, plan = searchPlan(me.from, top ? m.timing.topWeeks : m.timing.searchWeeks, m.timing.noticeMonths);
    const items: [string, string, string][] = [[monthWords(me.from), 'Start looking', 'Talk to two or three search firms. Most big jobs are never advertised.']];
    if (me.since) {
      const due = addMonths(me.since, t.minimum * 12), served = monthsBetween(me.since, nowMonth());
      items.push([monthWords(due), `${t.minimum} years in post`, served >= t.minimum * 12
        ? `You have been in post ${Math.floor(served / 12)} years${served % 12 ? ` and ${served % 12} month${served % 12 === 1 ? '' : 's'}` : ''}. The expected minimum has passed.`
        : `The minimum expected of Directors and Deputy Directors. It is not in the contract, but a panel will ask.`]);
    }
    items.push([span(...plan.offer), 'An offer', `Searches take about ${(top ? m.timing.topWeeks : m.timing.searchWeeks).join(' to ')} weeks. Check the leaving rules before you say yes.`]);
    items.push([span(...plan.start), 'A new job starts', `After ${m.timing.noticeMonths} months’ notice.`]);
    const april = plan.start[0] >= '2027-04' ? null : 'before';
    items.push(['April 2027', 'Pay year turns', april ? 'This plan would have you gone before the next award.' : `The next award dates from April, though it is often paid months later. The employer’s pension rate falls to ${m.pension.next}%.`]);
    const key = (s: string) => { const w = s.split(' '); return `${w[w.length - 1]}-${String(MONTH.indexOf(w[0]) + 1).padStart(2, '0')}`; };
    // A span that starts and ends in one year is written "March to April 2027".
    items.sort((a, b) => key(a[0]).localeCompare(key(b[0])));
    append(clear(dates), [h('ol', {}, items.map(([d, name, say]) => h('li', {}, [h('span', { class: 'plabel' }, [d]), h('b', {}, [name]), h('p', {}, [say])])))]);
  };
  const month = (id: string, label: string, value: string, on: (v: string) => void, min?: string) => {
    const input = h('input', { id, class: 'num-in', type: 'month', value, min, 'data-k': id, placeholder: 'YYYY-MM' });
    input.addEventListener('change', () => { if (input.value === '' || isMonth(input.value)) { on(input.value); saveMine(me); show(); } });
    return h('div', { class: 'fld' }, [h('label', { for: id }, [label]), h('div', { class: 'fld-in' }, [input])]);
  };
  show();
  const WAY = { for: 'A reason to look now', against: 'A reason to be careful', wait: 'One to watch' } as const;
  const stat = (v: string, say: string) => h('div', {}, [h('b', {}, [v]), h('p', {}, [say])]);
  return h('section', { class: 'mv-sec', 'data-ground': 'olive', 'aria-labelledby': 'wn-t' }, [
    head('wn-t', 'When to go', `The middle senior civil servant has been in post ${t.post} years. The expected stay is ${t.minimum}.`),
    h('div', { class: 'wn' }, [
      h('div', { class: 'wn-in' }, [
        month('w-since', 'Month you started this job', me.since, (v) => { me.since = v; }),
        month('w-from', 'Month you would start looking', me.from, (v) => { me.from = v || addMonths(nowMonth(), 1); }, nowMonth()),
        h('p', { class: 'ps-safe' }, ['Saved in this browser only.']),
      ]),
      dates,
    ]),
    h('div', { class: 'wn-sigs' }, m.signals.map((s) => h('article', { class: `sig sig-${s.way}` }, [h('p', { class: 'plabel' }, [WAY[s.way]]), h('h3', {}, [s.head]), h('p', {}, [s.text]), h('p', { class: 'mv-src' }, [cite(m, s.src)])]))),
    h('div', { class: 'wn-stats' }, [
      stat(`${t.external}%`, 'of new Deputy Directors and Directors came from outside, the most since 2017/18'),
      stat(`${t.digitalTurnover}%`, `of digital leaders left the senior civil service, against ${t.allTurnover}% of all its members`),
      stat(`${t.digitalResign.toFixed(0)}%`, 'of digital leaders resigned'),
      stat(`${t.grade} years`, 'is the middle time in a grade'),
    ]),
    h('p', { class: 'mv-foot' }, [`${t.years}. `, cite(m, t.src), `. ${t.caveat} Search times: `, cite(m, m.timing.src), ', a search firm’s guide and not a measured average.']),
  ]);
}

function rules(m: Market): HTMLElement {
  return h('section', { class: 'mv-sec', 'data-ground': 'pale', 'aria-labelledby': 'ru-t' }, [
    head('ru-t', 'The rules that set your pay', 'How you arrive decides what you are paid, and it is hard to fix later.'),
    h('div', { class: 'ru' }, m.rules.map((r) => h('article', {}, [h('h3', {}, [r.head]), h('p', {}, [r.text]),
      append(h('p', { class: 'mv-src' }), [cite(m, r.src, r.page), r.src2 ? ' and ' : null, r.src2 ? cite(m, r.src2, r.page2) : null])]))),
  ]);
}

function evidence(m: Market): HTMLElement {
  const med = m.sectorMedians;
  return h('section', { class: 'wrap more', 'aria-labelledby': 'ev-t' }, [
    h('h2', { id: 'ev-t' }, ['Where this comes from']),
    h('p', { class: 'more-sub' }, [`${m.note} Last read ${dateLabel(m.reviewed)}.`]),
    h('ul', { class: 'limits-list' }, [
      h('li', {}, [`The sector medians: ${med.caveat}`]),
      h('li', {}, ['Pay guides disagree. One puts the middle Chief Data Officer at £140,000 and another averages £259,900, because the second counts large London employers. Take the spread as the answer.']),
      h('li', {}, [`The official middle for a digital Director is ${gbp(m.official.rows.find((r) => r.level === 2)?.digital ?? null)} (${m.official.asOf}). It counts every post, including those that do not publish their pay, so it will not match the posts filed here.`]),
      h('li', {}, ['No source was found for bonus or share levels by sector, or for what partners in data consulting are paid.']),
    ]),
    h('ul', { class: 'ev' }, Object.values(m.sources).sort((a, b) => a.publisher.localeCompare(b.publisher)).map((s) => h('li', {}, [
      h('b', {}, [s.publisher]), ' ', h('a', { href: s.url, target: '_blank', rel: 'noopener' }, [s.title]), h('span', {}, [` ${/^\d{4}-\d{2}-\d{2}$/.test(s.date) ? dateLabel(s.date) : s.date}`]),
    ]))),
  ]);
}
