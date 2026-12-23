# Senior Civil Servant Earnings

An explorer for **UK Senior Civil Service pay, 2010–2026** — who holds the
senior posts, at what grade, in which body, and how much of that pay is published at all.

Built from the gov.uk **organogram of staff roles & salaries** transparency releases:
**185,926 published senior post rows** across **78 organisations** and **1,483 filings**,
gathered straight from the data.gov.uk CKAN API and rebuilt monthly.

The study's central finding is not a pay level. It is that **most published senior posts
carry no published salary** — the post, its grade, its unit and its hours are filed, and
the pay column is left empty — and that the withholding is grade-dependent, so any median
taken over the disclosed rows alone is a median of a more senior population than the one
it claims to describe.

## The views

| View | What it shows |
|---|---|
| **Overview** | a wall of posters, each one figure drawn as its own count (the spread of pay, the median band by year, pay published, digital directors against the rest, place in the range, the digital ladder, posts above the PM), then the same figures as charts, each opening in the studio |
| **Studio** | one chart on a coloured stage with every setting in a panel beside it: starting points, job family, measure, break-down, cash or real, basis, period grain, organisation/profession/grade filters, DDaT or policy; a table twin and a limits strip stating `n`, band width and disclosure. With a job family selected the series are counted from the post records, because the cubes hold no job titles |
| **Next move** | what digital, data and technology leaders are paid in the civil service, at other public bodies and outside, on one scale; a stay-or-go calculator that counts bonus and pension; pay by sector; what adverts ask for; the posts a grade up; when to look; and the rules that set pay. The reader's own figures stay in `localStorage` and never enter the link |
| **Compare** | sortable league tables by organisation and profession, official SCS pay ranges, the SSRB market comparison, Civil Service Statistics tables, the SSRB restatement and agency decomposition |
| **Similar roles** | finds posts doing the same job under different titles (a job-family matcher in `src/roles.ts`: title, then unit, then the post reported to, then profession) and reads their pay now and year by year, with and without each withheld post's own last published band (up to 3 years old). Follows the population switch, showing core departments and the wider sector side by side |
| **Posts** | the post ledger (filterable by job family), each department's senior reporting tree, and the Cabinet Office high-earner lists |
| **Data & method** | the corpus by family, what each row says about pay, the coverage matrix, CPIH, limits, refresh history and sources |

The seven-beat field-study narrative was removed in December 2026; the page is now data first.

## Look

The page follows the site's poster design: flat grounds (`src/grounds.css`), square corners, no
shadows, one figure per poster. A single series is drawn bare on its ground; two or more go on a
paper plate, where the four series colours pass `npm run validate:palette`. `src/static-bar.css`
is an unchanged copy of the site's project bar. Do not edit it here.

## External comparison

Senior civil service pay is set beside published market and whole-economy benchmarks —
ONS ASHE (occupation, sector and region), Civil Service Statistics, the Senior Salaries
Review Body evidence, and the published SCS pay bands — mapped SCS role → SOC 2020 →
market title. Every comparison states that organogram pay is **base pay only**: no bonus,
no allowance, no London weighting and no employer pension, against a civil service `alpha`
employer contribution worth roughly 23.6–28% of salary.

`public/data/market.json` holds the outside-market figures used by Next move. It is curated by
hand: every row names its source, and `scripts/test-move.mjs` fails if a row cites a source that
is not listed or a source is listed and not used. Re-read the sources and update `reviewed` when
new pay guides come out, in the autumn.

An advertised-salary layer from IT Jobs Watch is included for digital roles under its own
CC BY-NC-SA licence, kept in a separate file so it never contaminates the OGL provenance of
the rest. Glassdoor, Indeed, Adzuna, Payscale and Levels.fyi are deliberately excluded — on
their terms of use, or on relevance — and the exclusions are stated on the page rather than
left as a silent gap.

## Data pipeline

```bash
npm run ukgwa       # recover the 2010-2012 files whose origin host is gone, from
                    # the UK Government Web Archive, into .cache/ — run BEFORE ingest.
                    # Cheap and idempotent; see docs/DATA-CONTRACT.md section 11.
npm run ingest      # gather all senior organogram CSVs -> public/data/*.json
npm test            # unit assertions for the parser/classifier

node scripts/highearners.mjs --check   # cheap; only do a full run when it says CHANGED
npm run insights    # posters and digital posts -> insights.json (also runs in every build)
npm run benchmarks  # ASHE / ACSES / SSRB / SCS pay bands -> benchmarks.json
node scripts/itjobswatch.mjs           # advertised-salary layer, CC BY-NC-SA, quarantined

npm run datadiff -- --require-full     # regression guard. rc>=2 blocks; rc=1 is advisory
npm run check:budgets                  # payload size gate
npm run check:fonts                    # 12px floor / 16px typed-field floor
npm run validate:palette               # chart colour gate

npm run dev         # local dev server
npm run build       # typecheck + production bundle
npm run smoke       # headless smoke test: every view at desktop and mobile
```

After a full-scope ingest, promote the diff baseline and commit it with the data:
`npm run datadiff -- --promote` writes `data/baseline.json`.

`scripts/ingest.mjs` queries the data.gov.uk CKAN API for each department's organogram
dataset, downloads every senior CSV (cached in `.cache/`), normalises each post, and
aggregates into a compact **additive histogram cube** at grain
`(reference date × organisation × grade × profession × ddat-flag × policy-flag × pay band)`
— which supports any client-side filter plus approximate medians and percentiles. Every
published post row is also emitted per organisation in `public/data/posts/<orgId>.json`.
The full field-by-field interface is `docs/DATA-CONTRACT.md`.

## Data source & honesty

Pay is disclosed as a **`(floor, ceiling)` band** £5,000 wide throughout — including
above £150,000, where only 131 of 4,621 rows are an exact figure. **No midpoint is
computed anywhere**: the cube carries the two band edges, and a figure derived from it is
a range. Around two thirds of published senior posts have their pay withheld, and
withholding is grade-dependent, so every published row is kept and the disclosure rate
travels with any pay figure. Snapshots are keyed on the publisher's own reference date,
never bucketed into half-years. Tier A is the ministerial-department spine; Tier B is the
wider senior public sector and is never summed into an "SCS" figure. See Data & method for the full caveats.

## Licence and status

Code: MIT. The underlying transparency data is Crown copyright, published under the
**Open Government Licence v3.0**; the IT Jobs Watch layer is CC BY-NC-SA 4.0 and is kept
in its own file for that reason.

**This is not a government publication**, and it is not affiliated with any department.

**Post-holder names are included.** Departments publish them under the Open Government
Licence in the same transparency release as the pay band, and about a quarter of senior
posts (44,272 of 185,926 rows) are filed with one. They are carried here so an individual
post-holder can be searched for and a post's succession read. A name is only ever recorded
where the department published one — every placeholder (`N/D`, `Vacant`, `Redacted`, `N/A`)
resolves to a status, never to a person — and a blank name in the ledger means the
department declined to publish it, not that the post is empty.

The Cabinet Office high-earner lists carry names too, as a searchable **named roll** in
the Posts view — 2,236 of the rows across both publications name the post-holder. Those lists are
the one place in the study where pay is frequently an exact figure rather than a £5,000
band, so the roll prints an exact figure as one number and a band as two.

`scripts/highearners.mjs` still fails the run on an e-mail address, on an unexpected
name-like field, and on any published name reaching a column **other** than the holder
dictionary — that last one is not a privacy check but a correctness one: a name in the job
title means the parser has mismatched its columns and the pay is on the wrong post.
