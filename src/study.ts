// Sources and the disclaimer — all that remains of the field-study content
// after the December 2026 move to an explorer. The figure record is kept
// because the chart renderers in main.ts still take one; only `unit` is read.

export type ChartId = 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6';

export interface Figure {
  /** `n.m` */
  no: string;
  caption: string;
  chart: ChartId;
  unit?: string;
  cites?: number[];
  /** which renderer in main.ts draws it */
  data: string;
}


export interface Source {
  n: number;
  org: string;
  what: string;
  url: string;
  kind: 'white paper' | 'hansard' | 'regulator' | 'market data' | 'technical' | 'press' | 'legislation' | 'research';
  asOf?: string;
  caveat?: string;
}


const SOURCES: Source[] = [
  {
    n: 1,
    org: 'Cabinet Office / departments, via data.gov.uk',
    what: 'Organogram of staff roles & salaries — the senior file, one CSV per organisation per reference date. The corpus this study is built from.',
    url: 'https://www.data.gov.uk/',
    kind: 'technical',
    asOf: '{dateTo}',
    caveat: 'Published under the OGL. Departments file to their own calendar; a reference date can be any month from 2022 onwards.',
  },
  {
    n: 2,
    org: 'The National Archives',
    what: 'Open Government Licence v3.0 — the licence every figure in this study inherits.',
    url: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
    kind: 'legislation',
    asOf: 'v3.0',
  },
  {
    n: 3,
    org: 'Office for National Statistics',
    what: 'CPIH annual index, series L522 (MM23) — the deflator behind every real-terms figure.',
    url: 'https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/l522/mm23',
    kind: 'regulator',
    asOf: '{cpihSource}',
    caveat: 'There is no annual CPIH for the current year until ONS publishes one, so the newest year is shown nominal and labelled as such.',
  },
  {
    n: 4,
    org: 'Review Body on Senior Salaries',
    what: 'Government evidence to the SSRB — official SCS headcount, FTE, median and mean base salary by pay band. The control total this study checks itself against.',
    url: 'https://www.gov.uk/government/organisations/review-body-on-senior-salaries',
    kind: 'white paper',
    asOf: 'annual, October to February',
    caveat: 'Published as a PDF with no data annex; figures are read behind a checksum gate and a human approval step.',
  },
  {
    n: 5,
    org: 'Office for National Statistics',
    what: 'Annual Survey of Hours and Earnings, Table 14 — occupational pay by four-digit SOC 2020, the whole-economy comparator.',
    url: 'https://www.ons.gov.uk/employmentandlabourmarket/peopleinwork/earningsandworkinghours/datasets/occupation4digitsoc2020ashetable14',
    kind: 'market data',
    asOf: 'annual, provisional in late October',
    caveat: 'Basic pay (Table 14.3a) only. Gross annual pay includes incentive pay and is not comparable with an organogram base salary.',
  },
  {
    n: 6,
    org: 'Cabinet Office',
    what: 'Civil Service Statistics — profession quartiles, median by responsibility level, counts above £100k / £150k / £200k.',
    url: 'https://www.gov.uk/government/collections/civil-service-statistics',
    kind: 'regulator',
    asOf: 'annual, late July to October',
  },
  {
    n: 7,
    org: 'Cabinet Office',
    what: 'Senior officials high earners — the only named, exact-figure accounting of the highest paid. Two publications, two thresholds, a two-year hole.',
    url: 'https://www.gov.uk/government/collections/senior-officials-high-earners-salaries',
    kind: 'regulator',
    asOf: 'annual',
    caveat: 'The disclosure threshold moved from £150,000 to £174,000 between the 2022 and 2025 editions, so the two are not one series.',
  },
  {
    n: 8,
    org: 'Civil Service Pension Scheme',
    what: 'alpha — the career-average scheme every comparison in this study has to hold in mind, worth roughly 23.6 to 28 per cent of salary in employer contribution.',
    url: 'https://www.civilservicepensionscheme.org.uk/',
    kind: 'technical',
    asOf: 'scheme year 2025/26',
  },
  {
    n: 9,
    org: 'Senior Salaries Review Body',
    what: 'the annual reports, 1994 to 2026. The market-gap figures are read from the published charts by scripts/ssrb-corpus.mjs rather than transcribed, so each value carries the edition and page it came from.',
    url: 'https://www.gov.uk/government/collections/ssrb-annual-reports',
    kind: 'regulator',
    asOf: 'annual, published May to July',
    caveat: 'The underlying series is described by the publisher as unpublished Cabinet Office data, so the percentages can be cited but the numbers behind them cannot be checked. The figure number moves between editions and the same year has been restated between them.',
  },
];

export const study = {
  sources: SOURCES,
  disclaimer:
    'Written in a personal capacity. Nothing here is the view of any employer, past or present, and no non-public information was used: every figure traces to a published file listed in the sources.',
};
