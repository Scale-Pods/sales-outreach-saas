/**
 * Keyword-based fallback for turning a plain-English ICP description into filters,
 * used when the AI parser is unavailable. Deliberately conservative: it only fills
 * what it can recognise and leaves the rest empty, so the user can fill it in.
 */
const TITLE_TERMS = [
  'co-founder', 'founder', 'ceo', 'cto', 'cfo', 'coo', 'cmo', 'cro',
  'vp of sales', 'vp sales', 'vp of marketing', 'head of growth', 'head of sales', 'head of marketing',
  'sales director', 'marketing director', 'director', 'owner', 'partner', 'managing director', 'president',
];
const SENIORITY_TERMS: Array<[RegExp, string]> = [
  [/\bc-?suite\b|\bc-?level\b|\bexecutives?\b/, 'c_suite'],
  [/\bvps?\b|\bvice presidents?\b/, 'vp'],
  [/\bdirectors?\b/, 'director'],
  [/\bmanagers?\b/, 'manager'],
  [/\bfounders?\b/, 'founder'],
  [/\bowners?\b/, 'owner'],
];
const LOCATIONS = [
  'Toronto', 'New York', 'San Francisco', 'Los Angeles', 'Chicago', 'Boston', 'Seattle', 'Austin', 'London',
  'Dubai', 'Singapore', 'Sydney', 'Bangalore', 'Bengaluru', 'Mumbai', 'Delhi', 'Berlin', 'Paris',
  'Canada', 'United States', 'USA', 'United Kingdom', 'UK', 'India', 'Australia', 'Germany', 'France',
  'UAE', 'Singapore', 'Europe',
];
const INDUSTRY_TERMS: Array<[RegExp, string]> = [
  [/\breal ?estate\b/, 'real estate'],
  [/\bsaas\b|\bsoftware\b/, 'software'],
  [/\bfintech\b|\bfinancial services\b/, 'financial services'],
  [/\bhealth ?care\b|\bhealthtech\b|\bhospitals?\b/, 'health care'],
  [/\be-?commerce\b|\bonline retail\b/, 'e-commerce'],
  [/\bmarketing agenc(y|ies)\b|\bagenc(y|ies)\b/, 'marketing and advertising'],
  [/\blogistics\b|\bshipping\b/, 'logistics'],
  [/\bmanufactur(ing|ers?)\b/, 'manufacturing'],
  [/\beducation\b|\bedtech\b/, 'education'],
  [/\binsurance\b/, 'insurance'],
  [/\bconstruction\b/, 'construction'],
];
const KEYWORD_TERMS: Array<[RegExp, string]> = [
  [/\bsaas\b/, 'SaaS'],
  [/\bfintech\b/, 'FinTech'],
  [/\bb2b\b/, 'B2B'],
  [/\bai\b|\bartificial intelligence\b/, 'AI'],
];
const SIZE_BUCKETS: Array<[number, number, string]> = [
  [1, 10, '1-10'], [11, 50, '11-50'], [51, 200, '51-200'], [201, 500, '201-500'],
  [501, 1000, '501-1000'], [1001, 5000, '1001-5000'], [5001, Infinity, '5001+'],
];

function sizeBucketFor(n: number): string | undefined {
  return SIZE_BUCKETS.find(([lo, hi]) => n >= lo && n <= hi)?.[2];
}

export function parseCompanySizeFromText(lower: string): string | undefined {
  const exact = lower.match(/\b(1-10|11-50|51-200|201-500|501-1000|1001-5000|5001\+)\b/);
  if (exact) return exact[1];
  const range = lower.match(/\b(\d{1,6})\s*(?:-|to|–)\s*(\d{1,6})\s*(?:employees|people|staff|emp)\b/);
  if (range) return sizeBucketFor(Math.round((Number(range[1]) + Number(range[2])) / 2));
  const under = lower.match(/\b(?:under|less than|fewer than|below)\s*(\d{1,6})\s*(?:employees|people|staff)\b/);
  if (under) return sizeBucketFor(Math.max(1, Number(under[1]) - 1));
  const over = lower.match(/\b(?:over|more than|above)\s*(\d{1,6})\s*(?:employees|people|staff)\b/);
  if (over) return sizeBucketFor(Number(over[1]) + 1);
  if (/\bstartups?\b|\bsmall business(es)?\b/.test(lower)) return '11-50';
  if (/\benterprises?\b/.test(lower)) return '1001-5000';
  return undefined;
}

export function heuristicParseNl(prompt: string, fallbackLimit = 5) {
  const lower = ` ${prompt.toLowerCase()} `;
  const titles = TITLE_TERMS.filter((t) => new RegExp(`\\b${t.replace(/[-]/g, '\\-')}s?\\b`).test(lower));
  // "co-founder" also matches "founder"; keep "founder" only when it appears on its own.
  // Keep generic "director" only when no specific director title matched.
  const dedupedTitles = titles.filter(
    (t) =>
      !(t === 'founder' && !/(?<!co-)\bfounders?\b/.test(lower)) &&
      !(t === 'director' && titles.some((x) => x !== 'director' && x.endsWith('director')))
  );
  const seniorities = Array.from(new Set(SENIORITY_TERMS.filter(([re]) => re.test(lower)).map(([, v]) => v)));
  const personLocations = Array.from(
    new Set(LOCATIONS.filter((loc) => new RegExp(`\\b${loc.toLowerCase()}\\b`).test(lower)))
  );
  const industries = Array.from(new Set(INDUSTRY_TERMS.filter(([re]) => re.test(lower)).map(([, v]) => v)));
  const keywords = Array.from(new Set(KEYWORD_TERMS.filter(([re]) => re.test(lower)).map(([, v]) => v)));

  const companyType = /\bnon-?profits?\b|\bngos?\b/.test(lower)
    ? 'non_profit'
    : /\bpublic(ly)? (listed|traded)?\s*compan/.test(lower)
      ? 'public'
      : /\bprivate(ly held)?\b/.test(lower)
        ? 'private'
        : undefined;
  const emailStatus = /\bverified\b/.test(lower) ? ['verified'] : undefined;
  const limitMatch =
    lower.match(/\b(\d{1,5})\s+(?:leads|contacts|people|prospects)\b/) ||
    lower.match(/\b(?:find|get|pull|show|give me)\s+(?:me\s+)?(\d{1,5})\b/);
  const limit = limitMatch ? Math.min(2000, Math.max(1, Number(limitMatch[1]))) : fallbackLimit;

  return {
    titles: dedupedTitles,
    seniorities,
    personLocations,
    industries,
    keywords,
    companySize: parseCompanySizeFromText(lower),
    companyType,
    emailStatus,
    revealMode: 'preview' as const,
    limit,
  };
}
