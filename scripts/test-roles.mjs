// Assertions for the similar-roles matcher (src/roles.ts). Each case is a real
// title or unit from the corpus that the first draft got wrong, or the query
// that motivated the feature.
import assert from 'node:assert';
import {
  tokens, phraseIn, parseQuery, matchPost, payStats, dropSuperseded, JOB_FAMILIES,
  bandHistory, lastBand, rowSeries,
} from '../src/roles.ts';

let n = 0; const ok = () => { n++; };
const dg = JOB_FAMILIES.find((f) => f.id === 'data-governance');
const dgTerms = [...dg.core, ...dg.related];
const match = (title, unit = null, profession = 'Not stated', parentTitle = null) =>
  matchPost({ title, unit, profession, parentTitle }, dgTerms, dg.profs, dg.core);

// ---- the motivating query --------------------------------------------------
const q = parseQuery('Data Governance deputy director');
assert.equal(q.grade, 'SCS1'); ok();
assert.equal(q.families[0].id, 'data-governance'); ok();
assert.equal(parseQuery('Director of Finance').grade, 'SCS2'); ok();
assert.equal(parseQuery('Director General, Finance').grade, 'SCS3'); ok();
assert.equal(parseQuery('DD information management').grade, 'SCS1'); ok();
assert.equal(parseQuery('head of KIM').families[0].id, 'data-governance'); ok();
assert.equal(parseQuery('deputy director').families.length, 0); ok();   // a grade, not a job

// ---- normalisation ---------------------------------------------------------
assert.deepEqual(tokens('Data Protection Officer (DPO)'), ['data', 'protection', 'officer', 'data', 'protection', 'officer']); ok();
assert.deepEqual(tokens('Knowledge & Information Mgmt.'), ['knowledge', 'and', 'information', 'mgmt']); ok();
// "governance" must never fold into "government" — a different job
assert.notDeepEqual(tokens('governance'), tokens('government')); ok();
assert.ok(phraseIn(tokens('data governance'), tokens('Data Sharing and Governance'))); ok();
assert.ok(!phraseIn(tokens('data governance'), tokens('Data Science, Analysis and Information Governance'))); ok();

// ---- the same job under different names ------------------------------------
assert.equal(match('Deputy Director Data Protection Officer')?.basis, 'title'); ok();
assert.equal(match('Knowledge and Information Management.Deputy Director')?.basis, 'title'); ok();
assert.equal(match('Deputy Director, Office for Government SIRO')?.term, 'senior information risk owner'); ok();
assert.equal(match('Chief Data Officer')?.term, 'chief data officer'); ok();
assert.equal(match('Head of Information Governance and Security')?.term, 'information governance'); ok();
// a bare grade title takes its function from the unit
assert.equal(match('Deputy Director', 'Data Architecture and Governance')?.basis, 'unit'); ok();
assert.equal(match('Other.Deputy Director', 'DIR - Security, Service & Information Governance')?.basis, 'unit'); ok();
// ...and from the profession only when the unit is silent too
assert.equal(match('Deputy Director', null, 'Knowledge & Information Management')?.basis, 'profession'); ok();

// ---- false friends ---------------------------------------------------------
// the unit is NOT read when the title names a different function
assert.equal(match('Economics.Deputy Director', 'DIR - Security, Service & Information Governance'), null); ok();
// a CDIO directorate is not information management
assert.equal(match('Head of Enterprise Cloud Services', 'Chief Digital & Information Officer'), null); ok();
assert.equal(match('Deputy Director', 'Chief Digital & Information Officer'), null); ok();
// "IG" in UKTI means International Group
assert.equal(match('Deputy Director - UKTI IG - International Group'), null); ok();
// HO visa casework is not an information service in this sense
assert.equal(match('Deputy Director', 'Visa Status and Information Services'), null); ok();

// ---- pay statistics --------------------------------------------------------
const s = payStats([
  { org: 'A', dateIdx: 0, status: 'filled-named', disclosed: true, floor: 70000, ceil: 74999 },
  { org: 'A', dateIdx: 0, status: 'filled-named', disclosed: true, floor: 80000, ceil: 84999 },
  { org: 'B', dateIdx: 0, status: 'filled-undisclosed', disclosed: false, floor: null, ceil: null },
  { org: 'B', dateIdx: 0, status: 'filled-named', disclosed: true, floor: 90000, ceil: null },     // open band
  { org: 'C', dateIdx: 0, status: 'eliminated', disclosed: true, floor: 200000, ceil: 204999 },
]);
assert.equal(s.posts, 4); ok();               // eliminated post excluded
assert.equal(s.disclosed, 2); ok();           // withheld and open bands carry no money
assert.equal(s.orgs, 2); ok();
assert.equal(s.meanMid, 77499.5); ok();
assert.equal(s.meanFloor, 75000); ok();
assert.equal(payStats([]).meanMid, null); ok();

assert.deepEqual(dropSuperseded(['BEIS', 'DESNZ', 'HMT'], [{ id: 'BEIS', successors: ['DESNZ', 'DSIT'] }]), ['DESNZ', 'HMT']); ok();
assert.deepEqual(dropSuperseded(['BEIS', 'HMT'], [{ id: 'BEIS', successors: ['DESNZ'] }]), ['BEIS', 'HMT']); ok();

// ---- the post it reports to ------------------------------------------------
// a vacancy filed with no unit takes its function from the post above
assert.equal(match('Not in post', 'N/A', 'Not stated', 'Director Chief Data Officer')?.basis, 'reports-to'); ok();
// but a unit that names a job outranks the reporting line
assert.equal(match('Deputy Director', 'Commercial', 'Not stated', 'Chief Data Officer'), null); ok();
// and only a CORE phrase in the parent counts
assert.equal(match('Deputy Director', null, 'Not stated', 'Director of Data Policy'), null); ok();

// ---- carrying a post's own last band forward ---------------------------------
const hist = bandHistory([
  { org: 'X', pur: 'P1', date: '2022-03-31', dateIdx: 0, status: 'filled-named', disclosed: true, floor: 80000, ceil: 84999 },
  { org: 'X', pur: 'P1', date: '2024-03-31', dateIdx: 1, status: 'filled-named', disclosed: true, floor: 85000, ceil: 89999 },
  { org: 'X', pur: null, date: '2024-03-31', dateIdx: 1, status: 'filled-named', disclosed: true, floor: 1, ceil: 2 },
]);
assert.equal(lastBand(hist, 'X', 'P1', '2026-03-31')?.floor, 85000); ok();          // most recent before
assert.equal(lastBand(hist, 'X', 'P1', '2024-03-31')?.floor, 80000); ok();          // strictly before
assert.equal(lastBand(hist, 'X', 'P1', '2028-03-31'), null); ok();                  // older than 3 years
assert.equal(lastBand(hist, 'X', null, '2026-03-31'), null); ok();                  // no PUR, no carry
assert.equal(lastBand(hist, 'Y', 'P1', '2026-03-31'), null); ok();                  // PURs are per organisation

// ---- row-level series ------------------------------------------------------
const rs = rowSeries({
  measure: 'medianPay', periods: 2, deflator: () => 1,
  rows: [
    { org: 'A', dateIdx: 0, status: 'filled-named', disclosed: true, floor: 70000, ceil: 74999, group: 'all', period: 0 },
    { org: 'A', dateIdx: 0, status: 'filled-named', disclosed: true, floor: 90000, ceil: 94999, group: 'all', period: 0 },
    { org: 'B', dateIdx: 0, status: 'filled-undisclosed', disclosed: false, floor: null, ceil: null, group: 'all', period: 0 },
    { org: 'A', dateIdx: 1, status: 'eliminated', disclosed: true, floor: 1, ceil: 2, group: 'all', period: 1 },
  ],
});
assert.equal(rs.length, 1); ok();
assert.equal(rs[0].lo[0], 70000); ok();       // nearest-rank: a published edge, never an average of two
assert.equal(rs[0].hi[0], 74999); ok();
assert.equal(rs[0].headcount[0], 3); ok();
assert.equal(rs[0].n[0], 2); ok();
assert.equal(rs[0].headcount[1], 0); ok();    // eliminated posts are not headcount
assert.equal(rs[0].lo[1], null); ok();

console.log(`roles: ${n} assertions passed`);
