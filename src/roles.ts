// Similar roles — find posts that do the same job under different names, and
// read their published pay now and over time.
//
// Departments name the same job a dozen ways. A Deputy Director for data
// governance is filed as "Deputy Director Data Protection Officer", "Head of
// Information Management", "Knowledge and Information Management.Deputy
// Director", or a bare "Deputy Director" sitting in a unit called "Data
// Governance". A text search for "data governance" finds a fraction of them.
//
// So a query is read in two parts: the grade words ("deputy director" -> SCS1)
// and the function words, which are mapped onto a job family — a curated list
// of the phrases departments actually use for that kind of work. Every phrase
// is shown to the reader with its match count and can be switched off, so the
// family is an editable starting point rather than a hidden judgement.
//
// Matching reads the job title first. Only where the title says nothing about
// the function ("Deputy Director", "Other.Deputy Director", "Head of") does it
// fall back to the unit, and then to the published profession. Reading the
// unit for every post would file the whole of a "Chief Digital & Information
// Officer" directorate under information management.
//
// This module is pure — no DOM, no fetch, no imports — so the matching rules
// can be tested in node against the cases that motivated them.

// ---------------------------------------------------------------------------
// Text normalisation
// ---------------------------------------------------------------------------

/** Abbreviations departments use in job titles, expanded before matching. */
const ABBREVIATIONS: Record<string, string> = {
  kim: 'knowledge and information management',
  dpo: 'data protection officer',
  foi: 'freedom of information',
  foia: 'freedom of information',
  cdo: 'chief data officer',
  cio: 'chief information officer',
  cdio: 'chief digital and information officer',
  cto: 'chief technology officer',
  ciso: 'chief information security officer',
  siro: 'senior information risk owner',
  dro: 'departmental records officer',
  hr: 'human resources',
  ict: 'information technology',
  ddat: 'digital data and technology',
  pmo: 'programme management office',
  cfo: 'chief financial officer',
  coo: 'chief operating officer',
  comms: 'communications',
  ops: 'operations',
  mi: 'management information',
  pps: 'principal private secretary',
  dd: 'deputy director',
  dg: 'director general',
  ad: 'assistant director',
};

/** Plural and possessive endings only. Heavier stemming conflates
 *  "governance" with "government", which is a different job entirely. */
function stem(t: string): string {
  if (t.length > 4 && t.endsWith('ies')) return t.slice(0, -3) + 'y';
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') && !t.endsWith('us') && !t.endsWith('is')) return t.slice(0, -1);
  return t;
}

/** Lower-case, '&' -> 'and', punctuation to spaces, abbreviations expanded, plurals folded. */
export function tokens(text: string): string[] {
  const raw = text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!raw) return [];
  const out: string[] = [];
  for (const t of raw.split(' ')) {
    const exp = ABBREVIATIONS[t];
    if (exp) out.push(...exp.split(' ').map(stem));
    else out.push(stem(t));
  }
  return out;
}

/**
 * Does `phrase` occur in `hay`, in order, allowing up to two words between
 * consecutive phrase words? "Data Sharing and Governance" then matches "data
 * governance"; "Data Science and Information Governance" does not match
 * "data governance" because three words separate them.
 */
export function phraseIn(phrase: string[], hay: string[]): boolean {
  if (!phrase.length || phrase.length > hay.length) return false;
  for (let start = 0; start < hay.length; start++) {
    if (hay[start] !== phrase[0]) continue;
    let pos = start, k = 1;
    for (; k < phrase.length; k++) {
      let found = -1;
      for (let j = pos + 1; j <= Math.min(hay.length - 1, pos + 3); j++) {
        if (hay[j] === phrase[k]) { found = j; break; }
      }
      if (found < 0) break;
      pos = found;
    }
    if (k === phrase.length) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Grades
// ---------------------------------------------------------------------------

/** Grade phrases, longest first so "deputy director" wins over "director". */
const GRADE_PHRASES: { words: string[]; band: string }[] = [
  { words: ['permanent', 'secretary'], band: 'SCS4' },
  { words: ['perm', 'sec'], band: 'SCS4' },
  { words: ['scs4'], band: 'SCS4' },
  { words: ['director', 'general'], band: 'SCS3' },
  { words: ['scs3'], band: 'SCS3' },
  { words: ['deputy', 'director'], band: 'SCS1' },
  { words: ['scs1'], band: 'SCS1' },
  { words: ['scs', '1'], band: 'SCS1' },
  { words: ['scs', '2'], band: 'SCS2' },
  { words: ['scs', '3'], band: 'SCS3' },
  { words: ['scs', '4'], band: 'SCS4' },
  { words: ['scs2'], band: 'SCS2' },
  { words: ['director'], band: 'SCS2' },
];

/**
 * Words that say what grade or seniority a post is but nothing about what it
 * does. Stripped from a title before deciding whether the title names a
 * function at all.
 */
const NON_FUNCTION = new Set([
  'deputy', 'director', 'directorate', 'general', 'assistant', 'head', 'of', 'for', 'the', 'and', 'to', 'in', 'on',
  'scs', 'scs1', 'scs2', 'scs3', 'scs4', 'band', 'pay', 'grade', 'g6', 'g7', '1', '2', '3', '4', '1a',
  'other', 'senior', 'lead', 'leader', 'post', 'role', 'vacant', 'vacancy', 'not', 'filled', 'interim', 'acting',
  'temporary', 'secondment', 'seconded', 'london', 'national', 'regional', 'dir', 'chief', 'officer', 'executive',
  'permanent', 'secretary', 'perm', 'sec', 'principal', 'group', 'team', 'unit', 'division', 'a', 'an', 'x', 'tbc',
  // placeholders filed in the unit column: "N/A", "Not Assigned", "Unallocated"
  'n', 'na', 'assigned', 'unassigned', 'unallocated', 'none', 'unknown', 'blank',
]);

export interface ParsedQuery {
  /** 'SCS1' etc., or null when the query names no grade */
  grade: string | null;
  /** the query with the grade words removed, as typed tokens */
  functionTokens: string[];
  /** job families the function words point at, best first */
  families: JobFamily[];
}

// ---------------------------------------------------------------------------
// Job families
// ---------------------------------------------------------------------------

export interface JobFamily {
  id: string;
  label: string;
  /** phrases that name this job outright */
  core: string[];
  /** phrases for work that usually sits in the same structure */
  related: string[];
  /** looser phrases, offered but OFF by default: they find real examples
   *  and also real false friends ("Company Law and Transparency") */
  wider?: string[];
  /** published professions (meta.profs names) that count when the title and
   *  unit are both silent */
  profs: string[];
}

// Curated from the titles and units in the corpus. "related" phrases are on by
// default and individually switchable: they are the neighbouring jobs a reader
// asking about the core role usually also means.
export const JOB_FAMILIES: JobFamily[] = [
  {
    id: 'data-governance',
    label: 'Data governance and information management',
    core: [
      'data governance', 'information governance', 'information management', 'knowledge and information management',
      'knowledge management', 'records management', 'departmental records officer', 'information right',
      'data protection', 'data protection officer', 'privacy', 'freedom of information', 'chief data officer',
      'senior information risk owner', 'information risk', 'data sharing', 'information sharing',
      'data management', 'data quality', 'data standard',
    ],
    related: [
      'data access', 'data policy', 'data strategy', 'data ethic', 'information assurance', 'open data',
      'data and information', 'information and record', 'archive', 'data integrity', 'master data',
    ],
    wider: ['transparency', 'information law', 'record', 'information service', 'information security'],
    profs: ['Knowledge & Information Management'],
  },
  {
    id: 'data-analysis',
    label: 'Data, analysis and data science',
    core: [
      'data science', 'data scientist', 'data analytic', 'analytic', 'data and analysis', 'analysis',
      'data engineering', 'data architecture', 'data platform', 'management information', 'insight',
    ],
    related: ['chief analyst', 'analytical', 'modelling', 'forecasting', 'performance and data', 'data and insight', 'evidence'],
    profs: ['Operational Research', 'Statistics', 'Social Research', 'Economics'],
  },
  {
    id: 'digital-technology',
    label: 'Digital and technology',
    core: [
      'digital', 'digital data and technology', 'information technology', 'chief information officer',
      'chief digital and information officer', 'chief technology officer', 'architect', 'architecture',
      'service owner', 'live service', 'software', 'engineering and live service',
    ],
    related: ['user research', 'user centred design', 'cloud', 'it', 'enterprise architecture', 'service management', 'technology service'],
    wider: ['technology', 'product', 'platform', 'network', 'infrastructure'],
    profs: ['Digital, Data & Technology'],
  },
  {
    id: 'cyber-security',
    label: 'Cyber and information security',
    core: ['cyber', 'chief information security officer', 'information security', 'cyber security', 'security operation'],
    related: ['protective security', 'resilience'],
    wider: ['security', 'identity'],
    profs: ['Intelligence & Security'],
  },
  {
    id: 'finance',
    label: 'Finance',
    core: ['finance', 'chief financial officer', 'finance director', 'accounting', 'account', 'budget', 'financial planning',
      'financial management', 'financial control', 'financial accounting', 'financial reporting'],
    related: ['management accounting', 'financial and commercial', 'financial strategy', 'financial operation'],
    wider: ['financial', 'spending', 'funding', 'investment', 'pension'],
    profs: ['Finance'],
  },
  {
    id: 'people',
    label: 'People and HR',
    core: ['human resources', 'people', 'talent', 'reward', 'employee relation', 'resourcing', 'recruitment'],
    related: ['learning and development', 'organisational development', 'diversity and inclusion', 'inclusion', 'pay and reward'],
    wider: ['workforce', 'capability', 'culture', 'pay'],
    profs: ['Human Resources', 'Occupational Psychology'],
  },
  {
    id: 'commercial',
    label: 'Commercial and procurement',
    core: ['commercial', 'procurement', 'contract', 'contract management', 'sourcing', 'purchasing', 'supplier'],
    related: ['category', 'supply chain', 'outsourcing'],
    wider: ['market'],
    profs: ['Commercial'],
  },
  {
    id: 'legal',
    label: 'Legal',
    core: ['legal', 'lawyer', 'solicitor', 'counsel', 'litigation', 'legal adviser', 'law'],
    related: ['advisory', 'employment law', 'prosecution', 'parliamentary counsel'],
    profs: ['Legal'],
  },
  {
    id: 'communications',
    label: 'Communications',
    core: ['communication', 'press', 'media', 'marketing', 'campaign', 'news', 'external affair'],
    related: ['engagement', 'stakeholder', 'digital communication', 'public affair', 'brand'],
    profs: ['Communications'],
  },
  {
    id: 'strategy',
    label: 'Strategy and planning',
    core: ['strategy', 'strategic', 'business planning', 'corporate planning', 'performance', 'portfolio'],
    related: ['planning', 'reform', 'futures', 'horizon scanning', 'implementation'],
    profs: [],
  },
  {
    id: 'governance-risk',
    label: 'Corporate governance, risk and audit',
    core: ['corporate governance', 'risk', 'assurance', 'internal audit', 'audit', 'counter fraud', 'fraud'],
    related: ['governance', 'board secretariat', 'secretariat', 'compliance', 'investigation', 'error'],
    profs: ['Internal Audit & Risk', 'Counter Fraud'],
  },
  {
    id: 'private-office',
    label: 'Private office and parliamentary',
    core: ['private office', 'private secretary', 'principal private secretary', 'parliamentary', 'ministerial'],
    related: ['correspondence', 'ministerial correspondence', 'cabinet', 'propriety and ethic', 'honour'],
    profs: [],
  },
  {
    id: 'project-delivery',
    label: 'Programme and project delivery',
    core: ['programme director', 'programme', 'project', 'programme management office', 'portfolio management'],
    related: ['transformation', 'change', 'delivery', 'senior responsible owner'],
    profs: ['Project Delivery'],
  },
  {
    id: 'operations',
    label: 'Operational delivery',
    core: ['operation', 'operational', 'service delivery', 'customer service', 'contact centre', 'casework', 'frontline'],
    related: ['customer', 'processing', 'compliance operation', 'border', 'prison', 'court'],
    profs: ['Operational Delivery'],
  },
  {
    id: 'estates',
    label: 'Estates and property',
    core: ['estate', 'property', 'facilities', 'workplace', 'building', 'accommodation'],
    related: ['infrastructure', 'construction', 'location', 'office'],
    profs: ['Property & Estates'],
  },
  {
    id: 'economics',
    label: 'Economics',
    core: ['economic', 'economist', 'economic analysis', 'chief economist'],
    related: ['appraisal', 'evaluation', 'fiscal', 'macroeconomic', 'microeconomic'],
    profs: ['Economics'],
  },
  {
    id: 'statistics-research',
    label: 'Statistics and research',
    core: ['statistic', 'statistician', 'social research', 'research', 'evaluation', 'survey'],
    related: ['analysis', 'methodology', 'census'],
    profs: ['Statistics', 'Social Research', 'Operational Research'],
  },
  {
    id: 'science',
    label: 'Science and engineering',
    core: ['science', 'scientific', 'chief scientific adviser', 'engineering', 'research and innovation'],
    related: ['innovation', 'technical', 'laboratory', 'medical', 'health'],
    profs: ['Science & Engineering', 'Medical & Health', 'Veterinary', 'Geography'],
  },
  {
    id: 'international',
    label: 'International and trade',
    core: ['international', 'trade', 'trade policy', 'european', 'eu', 'overseas', 'foreign', 'global'],
    related: ['export', 'investment', 'negotiation', 'multilateral', 'bilateral', 'embassy'],
    profs: [],
  },
  {
    id: 'national-security',
    label: 'National security and resilience',
    core: ['national security', 'intelligence', 'counter terrorism', 'resilience', 'civil contingency', 'defence'],
    related: ['threat', 'crisis', 'emergency'],
    wider: ['security'],
    profs: ['Intelligence & Security'],
  },
  {
    id: 'tax',
    label: 'Tax and customs',
    core: ['tax', 'vat', 'customs', 'excise', 'duty', 'revenue'],
    related: ['compliance', 'debt', 'valuation'],
    profs: ['Tax'],
  },
];

const termTokens = new Map<string, string[]>();
export function termTok(term: string): string[] {
  let t = termTokens.get(term);
  if (!t) { t = tokens(term); termTokens.set(term, t); }
  return t;
}

/**
 * Read a typed query: pull out the grade, then rank job families by how much
 * of the remaining text their phrases cover. A family is offered when one of
 * its phrases appears in the query, or the query appears inside one of its
 * phrases ("governance" finds "data governance").
 */
export function parseQuery(query: string): ParsedQuery {
  let toks = tokens(query);
  let grade: string | null = null;
  for (const g of GRADE_PHRASES) {
    const at = findRun(toks, g.words);
    if (at >= 0) {
      grade = g.band;
      toks = [...toks.slice(0, at), ...toks.slice(at + g.words.length)];
      break;
    }
  }
  const functionTokens = toks.filter((t) => !NON_FUNCTION.has(t));

  const scored: { f: JobFamily; score: number }[] = [];
  if (functionTokens.length) {
    for (const f of JOB_FAMILIES) {
      let score = 0;
      for (const [term, weight] of [...f.core.map((t) => [t, 2] as const), ...f.related.map((t) => [t, 1] as const)]) {
        const tt = termTok(term);
        if (phraseIn(tt, toks)) score = Math.max(score, weight * (tt.length + 1));
        else if (phraseIn(functionTokens, tt)) score = Math.max(score, weight * functionTokens.length);
      }
      if (f.label.toLowerCase().split(/[^a-z]+/).some((w) => w && functionTokens.includes(stem(w)))) score = Math.max(score, 1);
      if (score > 0) scored.push({ f, score });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return { grade, functionTokens, families: scored.map((s) => s.f) };
}

function findRun(hay: string[], run: string[]): number {
  for (let i = 0; i + run.length <= hay.length; i++) {
    let ok = true;
    for (let k = 0; k < run.length; k++) if (hay[i + k] !== run[k]) { ok = false; break; }
    if (ok) return i;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// Matching posts
// ---------------------------------------------------------------------------

export type MatchBasis = 'title' | 'unit' | 'reports-to' | 'profession';

/** The words of a title that describe a function, once grade words are gone. */
export function titleFunction(title: string): string[] {
  return tokens(title).filter((t) => !NON_FUNCTION.has(t));
}

export interface MatchInput {
  title: string;
  unit: string | null;
  profession: string;
  /** the job title of the post this one reports to, where the filing gives one */
  parentTitle?: string | null;
}

export interface MatchResult { term: string; basis: MatchBasis }

/**
 * Which of `terms` this post matches, and on what.
 *
 *   1. the title;
 *   2. the unit, only when the title names no function ("Deputy Director");
 *   3. the post it reports to, only when title AND unit are silent, and only
 *      on a CORE phrase. Measured on the corpus, letting an informative unit
 *      fall through to the parent filed "DIR - Commercial" under finance
 *      because its Director General was a finance post; a unit that names a
 *      job outranks whoever the post reports to;
 *   4. the published profession, only when title and unit are both silent.
 *
 * Returns the longest matching term, or null.
 */
export function matchPost(p: MatchInput, terms: string[], profs: string[] = [], coreTerms: string[] = []): MatchResult | null {
  // Terms are matched against the whole title, so "Chief Data Officer" keeps
  // its "chief" and "officer"; the grade-stripped words only decide whether
  // the title says anything about the function at all.
  // Longest phrase first, so "data protection officer" is credited rather
  // than the "data protection" it contains.
  const byLength = (list: string[]) => [...list].sort((a, b) => termTok(b).length - termTok(a).length);
  terms = byLength(terms);
  const title = tokens(p.title);
  for (const term of terms) if (phraseIn(termTok(term), title)) return { term, basis: 'title' };
  if (titleFunction(p.title).length) return null;
  let unitSilent = true;
  if (p.unit) {
    const unit = tokens(p.unit);
    for (const term of terms) if (phraseIn(termTok(term), unit)) return { term, basis: 'unit' };
    unitSilent = !unit.some((t) => !NON_FUNCTION.has(t));
  }
  if (unitSilent && p.parentTitle) {
    const parent = tokens(p.parentTitle);
    const core = new Set(coreTerms);
    for (const term of terms) if (core.has(term) && phraseIn(termTok(term), parent)) return { term, basis: 'reports-to' };
  }
  if (unitSilent && profs.includes(p.profession)) return { term: p.profession, basis: 'profession' };
  return null;
}

// ---------------------------------------------------------------------------
// Pay: now and over time
// ---------------------------------------------------------------------------

export interface PayRow {
  org: string;
  dateIdx: number;
  status: string;
  disclosed: boolean;
  floor: number | null;
  ceil: number | null;
}

export interface PayStats {
  /** matched posts in the chosen filings, eliminated posts excluded */
  posts: number;
  /** of which a full pay band was published */
  disclosed: number;
  orgs: number;
  meanFloor: number | null;
  meanCeil: number | null;
  /** mean of band midpoints */
  meanMid: number | null;
  medianMid: number | null;
  /** 25th and 75th percentile of band midpoints */
  p25: number | null;
  p75: number | null;
}

function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Pay statistics over a set of post rows. Only rows with BOTH edges published
 * enter the money figures: an open band has no midpoint, and a withheld band
 * is the department declining to say, not a zero.
 */
export function payStats(rows: PayRow[]): PayStats {
  const live = rows.filter((r) => r.status !== 'eliminated');
  const paid = live.filter((r) => r.disclosed && r.floor != null && r.ceil != null);
  const mids = paid.map((r) => (r.floor! + r.ceil!) / 2).sort((a, b) => a - b);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  return {
    posts: live.length,
    disclosed: paid.length,
    orgs: new Set(live.map((r) => r.org)).size,
    meanFloor: mean(paid.map((r) => r.floor!)),
    meanCeil: mean(paid.map((r) => r.ceil!)),
    meanMid: mean(mids),
    medianMid: quantile(mids, 0.5),
    p25: quantile(mids, 0.25),
    p75: quantile(mids, 0.75),
  };
}

export interface OrgSpan { id: string; successors: string[] }

/**
 * Within one period, drop an organisation whose successor also filed in that
 * period: a post that moved from BEIS to DESNZ in 2023 would otherwise count
 * twice in that year's average.
 */
export function dropSuperseded(orgIds: string[], orgs: OrgSpan[]): string[] {
  const present = new Set(orgIds);
  const succ = new Map(orgs.map((o) => [o.id, o.successors]));
  return orgIds.filter((id) => !(succ.get(id) ?? []).some((s) => present.has(s)));
}

// ---------------------------------------------------------------------------
// The last published band — for posts whose current filing withholds pay
// ---------------------------------------------------------------------------

export interface BandHistoryRow extends PayRow { pur: string | null; date: string }

export interface CarriedBand { floor: number; ceil: number; date: string }

/**
 * Index every published band by post, for carrying forward.
 *
 * Only posts with a published Post Unique Reference qualify: without one, two
 * posts that merely share a title would lend each other a salary.
 */
export function bandHistory(rows: BandHistoryRow[]): Map<string, CarriedBand[]> {
  const out = new Map<string, CarriedBand[]>();
  for (const r of rows) {
    if (!r.pur || !r.disclosed || r.floor == null || r.ceil == null) continue;
    const k = `${r.org}|${r.pur}`;
    const list = out.get(k);
    const b = { floor: r.floor, ceil: r.ceil, date: r.date };
    if (list) list.push(b); else out.set(k, [b]);
  }
  for (const list of out.values()) list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return out;
}

/**
 * The most recent band this post published before `date`, no older than
 * `maxYears`. Pay awards move a band by a few per cent a year, so an old band
 * is a floor on today's pay rather than a reading of it; the caller prints
 * its date beside it.
 */
export function lastBand(hist: Map<string, CarriedBand[]>, org: string, pur: string | null, date: string, maxYears = 3): CarriedBand | null {
  if (!pur) return null;
  const list = hist.get(`${org}|${pur}`);
  if (!list) return null;
  const limit = `${Number(date.slice(0, 4)) - maxYears}${date.slice(4)}`;
  for (let i = list.length - 1; i >= 0; i--) {
    const b = list[i];
    if (b.date >= date) continue;
    return b.date >= limit ? b : null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Row-level series — what Explore draws when a job family is selected
//
// The cubes hold no job titles, so a family view has to be counted from the
// post rows themselves: one chosen filing per organisation per period (the
// same rule as every cube series), the rows that match the family, grouped.
// ---------------------------------------------------------------------------

export type RowMeasure = 'medianPay' | 'p25' | 'p75' | 'headcount' | 'disclosureRate';
export const ROW_MEASURES: RowMeasure[] = ['medianPay', 'p25', 'p75', 'headcount', 'disclosureRate'];

export interface RowSeriesInput {
  /** rows already restricted to the chosen filings and the matching family */
  rows: (PayRow & { group: string; period: number })[];
  periods: number;
  measure: RowMeasure;
  /** multiply money in period i by this (real terms); 1 for cash */
  deflator: (period: number) => number;
}

export interface RowGroup {
  key: string;
  lo: (number | null)[];
  hi: (number | null)[];
  values: (number | null)[];
  n: number[];
  headcount: number[];
  disclosureRate: (number | null)[];
  orgsFiled: number[];
}

const nearestRank = (sorted: number[], q: number): number | null =>
  sorted.length ? sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] : null;

/**
 * Banded quantiles are taken edge by edge: the median of the published
 * floors to the median of the published ceilings, which is what the cubes
 * report. Nearest-rank, so every bound is a band edge someone published.
 */
export function rowSeries(inp: RowSeriesInput): RowGroup[] {
  const q = inp.measure === 'p25' ? 0.25 : inp.measure === 'p75' ? 0.75 : 0.5;
  const byGroup = new Map<string, (PayRow & { period: number })[][]>();
  for (const r of inp.rows) {
    if (r.status === 'eliminated') continue;
    let g = byGroup.get(r.group);
    if (!g) { g = Array.from({ length: inp.periods }, () => []); byGroup.set(r.group, g); }
    g[r.period].push(r);
  }
  const out: RowGroup[] = [];
  for (const [key, per] of byGroup) {
    const grp: RowGroup = {
      key, lo: [], hi: [], values: [], n: [], headcount: [], disclosureRate: [], orgsFiled: [],
    };
    per.forEach((rows, p) => {
      const paid = rows.filter((r) => r.disclosed && r.floor != null && r.ceil != null);
      const d = inp.deflator(p);
      const floors = paid.map((r) => r.floor! * d).sort((a, b) => a - b);
      const ceils = paid.map((r) => r.ceil! * d).sort((a, b) => a - b);
      grp.headcount.push(rows.length);
      grp.n.push(inp.measure === 'headcount' || inp.measure === 'disclosureRate' ? rows.length : paid.length);
      grp.disclosureRate.push(rows.length ? paid.length / rows.length : null);
      grp.orgsFiled.push(new Set(rows.map((r) => r.org)).size);
      if (inp.measure === 'headcount') { grp.values.push(rows.length || null); grp.lo.push(null); grp.hi.push(null); }
      else if (inp.measure === 'disclosureRate') { grp.values.push(rows.length ? paid.length / rows.length : null); grp.lo.push(null); grp.hi.push(null); }
      else { grp.values.push(null); grp.lo.push(nearestRank(floors, q)); grp.hi.push(nearestRank(ceils, q)); }
    });
    out.push(grp);
  }
  return out;
}
