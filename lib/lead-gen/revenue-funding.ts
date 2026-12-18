/**
 * Reads the free-text revenue and funding filters from Lead Discovery ("$1M-$10M", "10M+",
 * "Seed, Series A") and turns them into what each provider's search accepts.
 *
 * Provider support (checked against each provider's API docs, Dec 2026):
 *   Apollo  people search: revenue_range {min, max} in whole USD. No funding filter.
 *   Prospeo search-person: company_revenue {min, max} from a fixed list; company_funding.stage.
 *   PDL     person search: job_company_inferred_revenue from a fixed list of ranges. No stage field.
 *   Hunter  discover: funding.series (paid Hunter plans). No revenue filter.
 */

export interface RevenueBounds {
  /** Inclusive lower bound in USD, if any. */
  minUsd?: number;
  /** Upper bound in USD, if any. */
  maxUsd?: number;
}

const UNIT: Record<string, number> = {
  k: 1e3,
  thousand: 1e3,
  m: 1e6,
  mm: 1e6,
  mn: 1e6,
  million: 1e6,
  millions: 1e6,
  b: 1e9,
  bn: 1e9,
  billion: 1e9,
  billions: 1e9,
  t: 1e12,
  trillion: 1e12,
};

interface AmountToken {
  value: number;
  unit: number | null;
}

const AMOUNT_RE = /(\d+(?:\.\d+)?)\s*(thousand|millions?|billions?|trillion|mm|mn|bn|k|m|b|t)?(?![a-z])/g;

function readAmounts(text: string): AmountToken[] {
  const out: AmountToken[] = [];
  for (const m of text.matchAll(AMOUNT_RE)) {
    const value = Number(m[1]);
    if (!Number.isFinite(value)) continue;
    out.push({ value, unit: m[2] ? UNIT[m[2]] : null });
  }
  return out;
}

/** A number with no unit: large numbers are plain dollars, small ones are read as millions. */
function toUsd(token: AmountToken, fallbackUnit: number | null): number {
  if (token.unit) return token.value * token.unit;
  if (fallbackUnit) return token.value * fallbackUnit;
  return token.value >= 1000 ? token.value : token.value * 1e6;
}

/**
 * "$1M-$10M", "1-10M", "10M to 50M", "between 5m and 20m", "50M+", "over $1B",
 * "under 500K", "<$1M", "up to 10M". A single amount on its own is not a range, so it returns null.
 */
export function parseRevenueRange(raw: string | null | undefined): RevenueBounds | null {
  if (!raw || typeof raw !== 'string') return null;
  const text = raw
    .toLowerCase()
    .replace(/[$,]/g, '')
    .replace(/\busd\b|\bdollars?\b|\brevenue\b|\bannual\b|\barr\b|\bper year\b|\/yr\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;

  const amounts = readAmounts(text);
  if (amounts.length === 0) return null;

  const below = /^(under|below|less than|up to|upto|max|maximum|<=?)\s*/.test(text) || /\s*or less$|\s*and below$|\s*or under$/.test(text);
  const above =
    /^(over|above|more than|greater than|at least|min|minimum|>=?)\s*/.test(text) ||
    /\+\s*$/.test(text) ||
    /\s*(or more|and above|and up|or over|plus)$/.test(text);

  if (amounts.length >= 2) {
    const [a, b] = amounts;
    const sharedUnit = a.unit ?? b.unit ?? null;
    let lo = toUsd(a, sharedUnit);
    let hi = toUsd(b, sharedUnit);
    if (lo > hi) [lo, hi] = [hi, lo];
    if (hi <= 0) return null;
    return lo > 0 ? { minUsd: lo, maxUsd: hi } : { maxUsd: hi };
  }

  const only = toUsd(amounts[0], null);
  if (only <= 0) return null;
  if (above) return { minUsd: only };
  if (below) return { maxUsd: only };
  return null;
}

// ─── Apollo ───────────────────────────────────────────────────────────────────

export function toApolloRevenueRange(bounds: RevenueBounds | null): { min?: number; max?: number } | undefined {
  if (!bounds) return undefined;
  const out: { min?: number; max?: number } = {};
  if (bounds.minUsd !== undefined) out.min = Math.floor(bounds.minUsd);
  if (bounds.maxUsd !== undefined) out.max = Math.ceil(bounds.maxUsd);
  return out.min !== undefined || out.max !== undefined ? out : undefined;
}

// ─── Prospeo ──────────────────────────────────────────────────────────────────

/** Prospeo's revenue values, lowest to highest, with the dollar amount each stands for. */
const PROSPEO_REVENUE_STEPS: Array<[string, number]> = [
  ['<100K', 0],
  ['100K', 1e5],
  ['500K', 5e5],
  ['1M', 1e6],
  ['5M', 5e6],
  ['10M', 1e7],
  ['25M', 2.5e7],
  ['50M', 5e7],
  ['100M', 1e8],
  ['250M', 2.5e8],
  ['500M', 5e8],
  ['1B', 1e9],
  ['5B', 5e9],
  ['10B+', 1e10],
];

/** Widens to Prospeo's steps so no company inside the asked range is left out. */
export function toProspeoRevenue(
  bounds: RevenueBounds | null
): { min: string; max: string; include_unknown_revenue: false } | undefined {
  if (!bounds) return undefined;
  const lo = bounds.minUsd ?? 0;
  const hi = bounds.maxUsd ?? Infinity;
  let min = PROSPEO_REVENUE_STEPS[0][0];
  for (const [label, usd] of PROSPEO_REVENUE_STEPS) if (usd <= lo) min = label;
  let max = PROSPEO_REVENUE_STEPS[PROSPEO_REVENUE_STEPS.length - 1][0];
  for (let i = PROSPEO_REVENUE_STEPS.length - 1; i >= 0; i--) {
    if (PROSPEO_REVENUE_STEPS[i][1] >= hi) max = PROSPEO_REVENUE_STEPS[i][0];
  }
  if (min === PROSPEO_REVENUE_STEPS[0][0] && max === PROSPEO_REVENUE_STEPS[PROSPEO_REVENUE_STEPS.length - 1][0]) {
    return undefined;
  }
  return { min, max, include_unknown_revenue: false };
}

// ─── People Data Labs ─────────────────────────────────────────────────────────

const PDL_REVENUE_RANGES: Array<[string, number, number]> = [
  ['$0-$1M', 0, 1e6],
  ['$1M-$10M', 1e6, 1e7],
  ['$10M-$25M', 1e7, 2.5e7],
  ['$25M-$50M', 2.5e7, 5e7],
  ['$50M-$100M', 5e7, 1e8],
  ['$100M-$250M', 1e8, 2.5e8],
  ['$250M-$500M', 2.5e8, 5e8],
  ['$500M-$1B', 5e8, 1e9],
  ['$1B-$10B', 1e9, 1e10],
  ['$10B+', 1e10, Infinity],
];

/** PDL's revenue ranges that overlap the asked range. Undefined when that would be all of them. */
export function toPdlRevenueRanges(bounds: RevenueBounds | null): string[] | undefined {
  if (!bounds) return undefined;
  const lo = bounds.minUsd ?? 0;
  const hi = bounds.maxUsd ?? Infinity;
  const hits = PDL_REVENUE_RANGES.filter(([, a, b]) => a < hi && b > lo).map(([label]) => label);
  if (hits.length === 0) {
    // A range inside one bucket edge, e.g. exactly $10M: take the bucket that starts there.
    const start = PDL_REVENUE_RANGES.find(([, a]) => a === lo);
    return start ? [start[0]] : undefined;
  }
  return hits.length === PDL_REVENUE_RANGES.length ? undefined : hits;
}

// ─── Funding stage ────────────────────────────────────────────────────────────

export type FundingStage =
  | 'pre_seed'
  | 'seed'
  | 'angel'
  | 'series_a'
  | 'series_b'
  | 'series_c'
  | 'series_d'
  | 'series_e_plus'
  | 'post_ipo'
  | 'private_equity'
  | 'debt_financing'
  | 'grant'
  | 'equity_crowdfunding'
  | 'convertible_note'
  | 'corporate_round'
  | 'undisclosed';

function stageFromToken(token: string): FundingStage | null {
  const t = token
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\b(round|stage|funded|funding|startups?|companies)\b/g, '')
    .trim();
  if (!t) return null;
  if (/^pre ?seed$/.test(t)) return 'pre_seed';
  if (t === 'seed') return 'seed';
  if (/^angel/.test(t)) return 'angel';
  const series = t.match(/^series ([a-j])\+?$/) || t.match(/^([a-j])$/);
  if (series) {
    const letter = series[1];
    if (letter === 'a') return 'series_a';
    if (letter === 'b') return 'series_b';
    if (letter === 'c') return 'series_c';
    if (letter === 'd') return 'series_d';
    return 'series_e_plus';
  }
  if (/^series e ?(\+|plus|j|- ?j)?$/.test(t) || /^series e j$/.test(t) || t === 'late') return 'series_e_plus';
  if (/^(post )?ipo$|^public$/.test(t)) return 'post_ipo';
  if (/^(private equity|pe|buyout)$/.test(t)) return 'private_equity';
  if (/^debt( financing)?$/.test(t)) return 'debt_financing';
  if (/^grants?$/.test(t)) return 'grant';
  if (/crowdfund/.test(t)) return 'equity_crowdfunding';
  if (/^convertible( note)?$/.test(t)) return 'convertible_note';
  if (/^corporate$/.test(t)) return 'corporate_round';
  if (/^undisclosed$/.test(t)) return 'undisclosed';
  return null;
}

/** "Seed, Series A", "series a/b", "pre-seed or seed". Words it can't place are returned too. */
export function parseFundingStages(raw: string | null | undefined): { stages: FundingStage[]; unknown: string[] } {
  if (!raw || typeof raw !== 'string') return { stages: [], unknown: [] };
  const stages: FundingStage[] = [];
  const unknown: string[] = [];
  // "series a/b" and "series a and b" share the word "series".
  const expanded = raw.replace(/series\s+([a-j])\s*(?:\/|&|,|\band\b|\bor\b)\s*([a-j])\b/gi, 'series $1, series $2');
  for (const part of expanded.split(/,|;|\/|&|\band\b|\bor\b|\|/i)) {
    const token = part.trim();
    if (!token) continue;
    const stage = stageFromToken(token);
    if (stage) {
      if (!stages.includes(stage)) stages.push(stage);
    } else {
      unknown.push(token);
    }
  }
  return { stages, unknown };
}

const PROSPEO_STAGE: Record<FundingStage, string[]> = {
  pre_seed: ['Pre seed'],
  seed: ['Seed'],
  angel: ['Angel'],
  series_a: ['Series A'],
  series_b: ['Series B'],
  series_c: ['Series C'],
  series_d: ['Series D'],
  series_e_plus: ['Series E-J'],
  post_ipo: ['Post IPO equity', 'Post IPO debt', 'Post IPO secondary'],
  private_equity: ['Private equity'],
  debt_financing: ['Debt financing'],
  grant: ['Grant'],
  equity_crowdfunding: ['Equity crowdfunding'],
  convertible_note: ['Convertible note'],
  corporate_round: ['Corporate round'],
  undisclosed: ['Undisclosed'],
};

export function toProspeoFundingStages(stages: FundingStage[]): string[] {
  return Array.from(new Set(stages.flatMap((s) => PROSPEO_STAGE[s] || [])));
}

/** Hunter's own series names. Stages Hunter has no name for are left out. */
const HUNTER_SERIES: Partial<Record<FundingStage, string>> = {
  pre_seed: 'pre_seed',
  seed: 'seed',
  series_a: 'series_a',
  series_b: 'series_b',
  series_c: 'series_c+',
  series_d: 'series_c+',
  series_e_plus: 'series_c+',
};

export function toHunterFundingSeries(stages: FundingStage[]): string[] {
  return Array.from(new Set(stages.map((s) => HUNTER_SERIES[s]).filter((x): x is string => Boolean(x))));
}
