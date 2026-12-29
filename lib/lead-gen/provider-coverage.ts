import type { CanonicalIcpFilters, LeadGenProviderId } from '@/lib/lead-gen/types';
import { mapLocationToCountryCode } from '@/lib/lead-gen/taxonomy';
import { parseFundingStages, parseRevenueRange, toHunterFundingSeries } from '@/lib/lead-gen/revenue-funding';

/** Filters a user can set in Lead Discovery, with the name shown in the UI. */
export const FILTER_LABELS = {
  titles: 'job titles',
  excludeTitles: 'excluded titles',
  seniorities: 'seniority',
  departments: 'departments',
  personLocations: 'person location',
  companyLocations: 'company location',
  industries: 'industries',
  keywords: 'keywords',
  excludeKeywords: 'excluded keywords',
  companyNames: 'company names',
  companyDomains: 'company domains',
  companySize: 'company size',
  companyType: 'company type',
  technologies: 'technologies',
  revenueRange: 'revenue range',
  fundingStage: 'funding stage',
  yearFoundedMin: 'founded year',
  yearFoundedMax: 'founded year',
  emailStatus: 'email status',
  hasPhone: 'has phone',
} as const;

export type CoverageFilterKey = keyof typeof FILTER_LABELS;

/**
 * Filters each provider's search request does NOT use. Kept in step with the
 * payload builders in filter-resolver.ts by scripts/verify_provider_coverage.cjs,
 * which sets each filter alone and checks whether the request changes.
 * Prospeo gets locations through resolved location options, so they count as used.
 * Filters in POST_FILTERED_KEYS are applied to returned leads (post-filters.ts), so
 * they count as used for every provider.
 */
export const POST_FILTERED_KEYS: CoverageFilterKey[] = ['excludeTitles', 'excludeKeywords', 'hasPhone'];

export const PROVIDER_IGNORED_FILTERS: Record<
  Exclude<LeadGenProviderId, 'mock'>,
  CoverageFilterKey[]
> = {
  apollo: [
    'departments',
    'companyType',
    'technologies',
    'fundingStage',
    'yearFoundedMin',
    'yearFoundedMax',
  ],
  hunter: ['revenueRange'],
  pdl: [
    'departments',
    'technologies',
    'fundingStage',
    'yearFoundedMin',
    'yearFoundedMax',
    'emailStatus',
  ],
  prospeo: ['departments', 'emailStatus'],
  forager: ['seniorities', 'departments', 'companyType', 'emailStatus'],
};

/**
 * Filters a provider applies only in part: Hunter has names for pre-seed to Series C+ only,
 * so other funding stages are left out there.
 */
function unreadForProvider(filters: CanonicalIcpFilters, provider: string, key: CoverageFilterKey): boolean {
  // Prospeo has no value for these company types.
  if (key === 'companyType' && provider === 'prospeo') {
    return !['private', 'public', 'non_profit'].includes(String(filters.companyType));
  }
  // Hunter can only ask for verified emails.
  if (key === 'emailStatus' && provider === 'hunter') return !filters.emailStatus?.includes('verified');
  if (key === 'revenueRange') return parseRevenueRange(filters.revenueRange) === null;
  if (key === 'fundingStage') {
    const { stages } = parseFundingStages(filters.fundingStage);
    if (stages.length === 0) return true;
    if (provider === 'hunter') return toHunterFundingSeries(stages).length === 0;
  }
  return false;
}

/** Text in the revenue or funding box that no provider can use, so the user can fix it. */
export function unreadableFilterText(filters: CanonicalIcpFilters): string[] {
  const out: string[] = [];
  if (filters.revenueRange && parseRevenueRange(filters.revenueRange) === null) {
    out.push(`revenue "${filters.revenueRange}" (try a range like $1M-$10M, 10M+ or under 5M)`);
  }
  if (filters.fundingStage) {
    const { unknown } = parseFundingStages(filters.fundingStage);
    if (unknown.length) out.push(`funding "${unknown.join(', ')}" (try Seed, Series A, Series B)`);
  }
  return out;
}

const PROVIDER_NAMES: Record<string, string> = {
  apollo: 'Apollo',
  hunter: 'Hunter',
  pdl: 'People Data Labs',
  prospeo: 'Prospeo',
  forager: 'Forager',
};

/**
 * Locations Hunter can't use: it filters by country, so a city it doesn't know would
 * otherwise search everywhere without saying so.
 */
export function unmappedHunterLocations(filters: CanonicalIcpFilters, providers: string[]): string[] {
  if (!providers.includes('hunter')) return [];
  return [...(filters.personLocations || []), ...(filters.companyLocations || [])].filter(
    (l) => !mapLocationToCountryCode(l)
  );
}

function isSet(filters: CanonicalIcpFilters, key: CoverageFilterKey): boolean {
  const v = (filters as any)[key];
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'string') return v.trim().length > 0;
  return v !== undefined && v !== null && v !== false;
}

export interface ProviderCoverageNote {
  provider: string;
  providerName: string;
  ignored: string[];
}

/**
 * For the providers that will run, which of the filters the user set that provider
 * will not apply. Providers that apply everything are left out.
 */
export function describeProviderCoverage(
  filters: CanonicalIcpFilters,
  providers: string[]
): ProviderCoverageNote[] {
  const notes: ProviderCoverageNote[] = [];
  for (const p of providers) {
    const ignoredKeys = PROVIDER_IGNORED_FILTERS[p as keyof typeof PROVIDER_IGNORED_FILTERS];
    if (!ignoredKeys) continue;
    const labels = Array.from(
      new Set(
        (Object.keys(FILTER_LABELS) as CoverageFilterKey[])
          .filter((k) => isSet(filters, k) && (ignoredKeys.includes(k) || unreadForProvider(filters, p, k)))
          .map((k) => FILTER_LABELS[k])
      )
    );
    if (labels.length > 0) {
      notes.push({ provider: p, providerName: PROVIDER_NAMES[p] || p, ignored: labels });
    }
  }
  return notes;
}

/** Filters that no chosen provider applies at all (they change nothing). */
export function filtersIgnoredByAll(filters: CanonicalIcpFilters, providers: string[]): string[] {
  const known = providers.filter((p) => p in PROVIDER_IGNORED_FILTERS);
  if (known.length === 0) return [];
  const keys = (Object.keys(FILTER_LABELS) as CoverageFilterKey[]).filter(
    (k) =>
      isSet(filters, k) &&
      known.every(
        (p) =>
          PROVIDER_IGNORED_FILTERS[p as keyof typeof PROVIDER_IGNORED_FILTERS].includes(k) ||
          unreadForProvider(filters, p, k)
      )
  );
  return Array.from(new Set(keys.map((k) => FILTER_LABELS[k])));
}
