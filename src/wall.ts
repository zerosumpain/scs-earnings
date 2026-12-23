// The wall — the page opens on posters, one figure each.
//
// A poster is one flat ground, one count made big, and a drawing that IS the
// count: every square below stands for the number of posts its key says, and
// every bar is a published band. The drawings are HTML blocks rather than SVG,
// so the words on them are real text at every width.
//
// The wall always describes the Senior Civil Service as filed. It ignores the
// studio's filters, because a poster that changes with a control somewhere else
// is a poster nobody can quote.
import { h, append } from './dom';
import { gbp, num, share, shareRough, countRange } from './format';
import { type Insights, gapSeries, hundred } from './insights';
import type { AppState, Ground } from './state';

export interface WallFacts {
  posts: string; orgs: string; yearFrom: string; dateTo: string;
  /** median band by year, all SCS */
  median: { period: string; lo: number; hi: number; orgs: number }[];
  /** share of posts with pay published, latest year, and by grade */
  published: number | null; publishedYear: string;
  publishedByGrade: { label: string; rate: number }[];
  pm: { pay: number; year: string; certain: number; possible: number };
}
export interface WallActions {
  studio: (to: Partial<AppState>) => void;
  go: (tab: string) => void;
}

const k = (n: number) => `£${Math.round(n / 1000)}k`;

interface PosterOpts {
  id: string; ground: Ground; label: string; key?: string;
  figure: string; line: string; art: HTMLElement; note?: string;
  act?: { label: string; on: () => void };
}
function poster(o: PosterOpts): HTMLElement {
  return h('section', { class: 'poster', id: o.id, 'data-ground': o.ground, 'aria-labelledby': `${o.id}-t` }, [
    h('div', { class: 'poster-in' }, [
      h('div', { class: 'poster-top' }, [h('span', { class: 'plabel' }, [o.label]), ...(o.key ? [h('span', { class: 'plabel' }, [o.key])] : [])]),
      append(h('div', { class: 'poster-words' }), [
        h('p', { class: 'poster-fig' }, [o.figure]),
        h('h2', { class: 'poster-line', id: `${o.id}-t` }, [o.line]),
        o.note ? h('p', { class: 'poster-note' }, [o.note]) : null,
        o.act ? h('button', { class: 'pbtn', type: 'button', onClick: o.act.on }, [o.act.label]) : null,
      ]),
      h('div', { class: 'poster-art' }, [o.art]),
    ]),
  ]);
}

const art = (cls: string, label: string, kids: (Node | string)[]) => h('div', { class: `art ${cls}`, role: 'img', 'aria-label': label }, kids);
const squares = (n: number, cls: (i: number) => string) => Array.from({ length: n }, (_, i) => h('i', { class: cls(i) }));

/** The cover: how many posts are paid what, and where the Prime Minister is. */
function cover(f: WallFacts, ins: Insights): HTMLElement {
  const { from, step, counts, over, n } = ins.pay;
  const top = Math.max(...counts);
  const last = counts.reduce((a, c, i) => (c ? i : a), 0);
  const drawn = counts.slice(0, last + 1);
  const pmAt = ((f.pm.pay - from) / step / drawn.length) * 100;
  const bars = h('div', { class: 'cv-bars', style: { gridTemplateColumns: `repeat(${drawn.length}, 1fr)` } },
    drawn.map((c, i) => h('i', { class: from + i * step >= f.pm.pay ? 'hot' : '', style: { height: `${(c / top) * 100}%` }, title: `${gbp(from + i * step)}: ${num(c)} posts` })));
  const scale = h('div', { class: 'cv-scale' }, [0, 5, 10, 15, 20, 25].filter((i) => i < drawn.length)
    .map((i) => h('span', { style: { left: `${(i / drawn.length) * 100}%` } }, [k(from + i * step)])));
  return h('section', { class: 'poster cover', id: 'top', 'data-ground': 'olive', 'aria-labelledby': 'cover-t' }, [
    h('div', { class: 'cover-in' }, [
      h('h1', { class: 'cover-title', id: 'cover-t' }, ['Who earns ', h('span', {}, ['what'])]),
      h('div', { class: 'cover-words' }, [
        h('p', { class: 'cover-line' }, [`Every senior post that departments and public bodies have published since ${f.yearFrom}, and what it pays when they say.`]),
        h('p', { class: 'plabel' }, [`${f.posts} records · ${f.orgs} organisations · to ${f.dateTo}`]),
      ]),
      h('div', {
        class: 'cv', role: 'img',
        'aria-label': `Bars: posts at each £5,000 step of pay, from ${gbp(from)}. ${num(f.pm.certain)} to ${num(f.pm.possible)} posts are paid more than the Prime Minister, ${gbp(f.pm.pay)}.`,
      }, [
        h('div', { class: 'cv-plot' }, [bars, h('div', { class: 'cv-pm', style: { left: `${pmAt}%` } }, [h('span', {}, ['The Prime Minister, ', h('span', { class: 'nb' }, [k(f.pm.pay)])])])]),
        scale,
        h('p', { class: 'plabel' }, [`${num(n)} posts with pay published now, by £5,000 step${over ? ` · ${num(over)} more above the last bar` : ''}`]),
      ]),
    ]),
  ]);
}

function medianPoster(f: WallFacts, a: WallActions): HTMLElement {
  const m = f.median, first = m[0], end = m[m.length - 1];
  const lo = Math.min(...m.map((x) => x.lo)) - 5000, hi = Math.max(...m.map((x) => x.hi)) + 2000;
  const y = (v: number) => ((v - lo) / (hi - lo)) * 100;
  return poster({
    id: 'median', ground: 'orange', label: 'Median pay', key: 'One block = the middle post’s band that year',
    figure: `${k(end.lo)}–${k(end.hi)}`,
    line: `is the middle of senior pay in ${end.period}. In ${first.period} it was ${k(first.lo)}–${k(first.hi)}.`,
    note: `Of the posts that publish pay. Most Deputy Directors do not, so the true middle is lower. Only ${first.orgs} departments had filed in ${first.period}, against ${end.orgs} in ${end.period}.`,
    act: { label: 'Open in the studio', on: () => a.studio({ measure: 'medianPay', dimension: 'none', ground: 'orange' }) },
    art: art('steps', `Median band each year, ${first.period} to ${end.period}`, [
      h('div', { class: 'steps-plot', style: { gridTemplateColumns: `repeat(${m.length}, 1fr)` } }, m.map((x, i) => h('div', {}, [
        h('i', { class: i === m.length - 1 ? 'now' : '', style: { bottom: `${y(x.lo)}%`, height: `${Math.max(3, y(x.hi) - y(x.lo))}%` }, title: `${x.period}: ${gbp(x.lo)}–${gbp(x.hi)}` }),
        ...(i === 0 || i === m.length - 1 ? [h('span', { class: 'steps-v', style: { bottom: `calc(${y(x.hi)}% + 6px)` } }, [k(x.hi)])] : []),
      ]))),
      h('div', { class: 'ends' }, [h('span', {}, [first.period]), h('span', {}, [end.period])]),
    ]),
  });
}

function withheldPoster(f: WallFacts, a: WallActions): HTMLElement {
  const pct = Math.round((f.published ?? 0) * 100);
  return poster({
    id: 'withheld', ground: 'ink', label: 'Pay published', key: 'One square = 1 post in 100',
    figure: `${pct} in 100`,
    line: `senior posts say what they pay. The other ${100 - pct} give the job, the grade and the hours, and leave the pay out.`,
    act: { label: 'See it by grade', on: () => a.studio({ measure: 'disclosureRate', dimension: 'grade', ground: 'ink' }) },
    art: art('hundred', `${pct} of 100 squares filled`, [
      h('div', { class: 'sq sq-100' }, squares(100, (i) => (i < pct ? 'on' : 'off'))),
      h('ul', { class: 'rates' }, f.publishedByGrade.map((g) => h('li', {}, [h('b', {}, [shareRough(g.rate)]), h('span', {}, [g.label])]))),
    ]),
  });
}

function premiumPoster(ins: Insights, a: WallActions): HTMLElement | null {
  const s = gapSeries(ins, 'SCS2');
  if (s.length < 3) return null;
  const end = s[s.length - 1], wide = s.reduce((x, y) => (y.gap > x.gap ? y : x));
  const lo = Math.min(...s.map((x) => x.other)) - 6000, hi = Math.max(...s.map((x) => x.ddat)) + 4000;
  const y = (v: number) => ((v - lo) / (hi - lo)) * 100;
  return poster({
    id: 'premium', ground: 'petrol', label: 'Digital directors against the rest', key: 'Disc = digital, data and technology · bar = every other director',
    figure: end.gap > 0 ? `+${k(end.gap)}` : k(end.gap),
    line: `more is what the middle digital, data or technology director is paid than the middle of the others in ${end.year}. In ${wide.year} the gap was ${k(wide.gap)}.`,
    note: `The middle post of each. ${num(end.n)} digital directors published their pay in ${end.year}. Which departments publish changes from year to year, and that moves the line too.`,
    act: { label: 'What the market pays', on: () => a.go('move') },
    art: art('gap', 'The gap each year between digital directors and other directors', [
      h('div', { class: 'gap-plot', style: { gridTemplateColumns: `repeat(${s.length}, 1fr)` } }, s.map((x) => h('div', { title: `${x.year}: digital ${gbp(x.ddat)}, others ${gbp(x.other)}` }, [
        h('i', { class: 'stem', style: { bottom: `${y(x.other)}%`, height: `${Math.max(0, y(x.ddat) - y(x.other))}%` } }),
        h('i', { class: 'base', style: { bottom: `${y(x.other)}%` } }),
        h('i', { class: 'disc', style: { bottom: `${y(x.ddat)}%` } }),
      ]))),
      h('div', { class: 'ends' }, [h('span', {}, [String(s[0].year)]), h('span', {}, [String(end.year)])]),
    ]),
  });
}

function rangePoster(ins: Insights, ranges: { min: number; max: number } | null, a: WallActions): HTMLElement | null {
  const p = ins.position.SCS2;
  if (!p?.other.n || !p.ddat.n || !ranges) return null;
  const rest = hundred(p.other.q), dd = hundred(p.ddat.q);
  const edges = [0, 1, 2, 3, 4].map((i) => ranges.min + ((ranges.max - ranges.min) * i) / 4);
  const row = (label: string, q: number[], cls: string) => h('div', { class: 'rq-row' }, [
    h('span', { class: 'rq-name' }, [label]),
    h('div', { class: 'rq-cells' }, q.map((n) => h('div', {}, [h('b', {}, [String(n)]), h('div', { class: `sq ${cls}` }, squares(n, () => 'on'))]))),
  ]);
  return poster({
    id: 'range', ground: 'pale', label: 'Where directors sit in their range', key: 'One square = 1 director in 100',
    figure: `${rest[0]} in 100`,
    line: `directors are in the bottom quarter of the range. For digital, data and technology it is ${dd[0]}, and ${dd[3]} are in the top one.`,
    note: `The official Director range is ${gbp(ranges.min)} to ${gbp(ranges.max)}. Since April 2026 a year’s progression adds between £1,250 and £3,500, so where you come in still matters most.`,
    act: { label: 'Try your own pay', on: () => a.go('move') },
    art: art('rq', 'Directors by quarter of the official pay range', [
      row('Every other director', rest, 'dark'), row('Digital, data and technology', dd, 'light'),
      h('div', { class: 'rq-row' }, [h('span', { class: 'rq-name' }), h('div', { class: 'rq-scale' }, edges.map((e, i) => h('span', { style: { left: `${i * 25}%` } }, [k(e)])))]),
    ]),
  });
}

function rungsPoster(ins: Insights, a: WallActions): HTMLElement {
  const r = ins.rungs;
  const rung = (n: number, label: string, cls: string) => h('div', { class: 'rung' }, [
    h('p', {}, [h('b', {}, [num(n)]), h('span', {}, [label])]),
    h('div', { class: `sq ${cls}` }, squares(n, () => 'on')),
  ]);
  return poster({
    id: 'rungs', ground: 'sky', label: 'The digital ladder', key: 'One square = one post',
    figure: num(r.SCS3.ddat),
    line: `Director General posts run digital, data or technology. ${num(r.SCS2.ddat)} directors stand below them, and ${num(r.SCS1.ddat)} deputy directors below that.`,
    note: 'Filed now, in the core departments. Policy posts about technology are left out.',
    act: { label: 'Plan a next move', on: () => a.go('move') },
    art: art('ladder', `${r.SCS3.ddat} Director General, ${r.SCS2.ddat} Director and ${r.SCS1.ddat} Deputy Director posts`, [
      rung(r.SCS3.ddat, 'Director General', 'hot'), rung(r.SCS2.ddat, 'Director', 'light'), rung(r.SCS1.ddat, 'Deputy Director', 'mid'),
    ]),
  });
}

function pmPoster(f: WallFacts, a: WallActions): HTMLElement {
  const { certain, possible, pay, year } = f.pm;
  return poster({
    id: 'above-pm', ground: 'cream', label: 'Paid more than the Prime Minister', key: 'Solid = certainly · outline = possibly',
    figure: countRange(certain, possible),
    line: `posts were paid more than ${gbp(pay)} in ${year}. A £5,000 band can straddle the line, so the count is a range.`,
    act: { label: 'Find them in the posts', on: () => a.go('posts') },
    art: art('pmart', `${certain} posts certainly above, ${Math.max(0, possible - certain)} possibly`, [
      h('div', { class: 'sq sq-big' }, squares(possible, (i) => (i < certain ? 'on' : 'maybe'))),
    ]),
  });
}

function doors(a: WallActions): HTMLElement {
  const door = (ground: Ground, tab: string, name: string, line: string) => h('button', { class: 'door', type: 'button', 'data-ground': ground, onClick: () => a.go(tab) }, [
    h('span', { class: 'door-name' }, [name]), h('span', { class: 'door-line' }, [line]),
  ]);
  return h('nav', { class: 'doors', 'aria-label': 'Rooms' }, [
    door('orange', 'explore', 'Studio', 'Choose what to show, who to count and how, then take it away as a poster.'),
    door('petrol', 'move', 'Next move', 'What digital and data leaders are paid outside, and what an offer is worth to you.'),
    door('olive', 'roles', 'Similar roles', 'Describe a job. See every post that does it, and what it pays.'),
    door('ink', 'posts', 'Posts', 'Every post, one line each, with its history.'),
  ]);
}

export function viewWall(f: WallFacts, ins: Insights, directorRange: { min: number; max: number } | null, a: WallActions): HTMLElement {
  return append(h('div', { class: 'wall' }), [
    cover(f, ins), medianPoster(f, a), withheldPoster(f, a), premiumPoster(ins, a),
    rangePoster(ins, directorRange, a), rungsPoster(ins, a), pmPoster(f, a), doors(a),
  ]);
}

export const publishedLabel = (r: number | null) => share(r);
