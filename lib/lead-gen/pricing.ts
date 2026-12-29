import { creditsPerLead, creditsPerUnit, type LeadProvider } from '@/lib/credits/pricing';
import type { LeadGenProviderId, RevealMode } from '@/lib/lead-gen/types';

export interface ProviderPricingConfig {
  id: LeadGenProviderId;
  name: string;
  freePreviewSupported: boolean;
  previewCostPerLead: number | null;
  emailCostPerLead: number | null;
  phoneCostPerLead: number | null;
  emailAndPhoneCostPerLead: number | null;
  previewCostLabel: string;
  emailCostLabel: string;
  phoneCostLabel: string;
  notes: string;
}

export const PROVIDER_PRICING: Record<LeadGenProviderId, ProviderPricingConfig> = {
  apollo: {
    id: 'apollo',
    name: 'Apollo.io',
    freePreviewSupported: true,
    previewCostPerLead: 0,
    emailCostPerLead: 1,
    phoneCostPerLead: 5,
    emailAndPhoneCostPerLead: 6,
    previewCostLabel: '0 cr (Free Preview)',
    emailCostLabel: '1 cr / email',
    phoneCostLabel: '5 cr / phone (up to 8 cr mobile)',
    notes:
      'Search returns masked Name, Title, Company & availability flags for 0 credits. Official Apollo unified plans can charge up to 8 cr for mobile phones depending on tier.',
  },
  hunter: {
    id: 'hunter',
    name: 'Hunter.io',
    freePreviewSupported: true,
    previewCostPerLead: 0,
    emailCostPerLead: 1,
    phoneCostPerLead: null,
    emailAndPhoneCostPerLead: 1,
    previewCostLabel: '0 cr (Discover Preview)',
    emailCostLabel: '1 cr / 1-10 emails or finder',
    phoneCostLabel: 'N/A (not supported)',
    notes:
      'Discover & Email Count preview consume 0 credits. Domain Search bills 1 credit per 1-10 emails per domain; Email Finder bills 1 credit per found email. Phone numbers are not sold.',
  },
  pdl: {
    id: 'pdl',
    name: 'People Data Labs',
    freePreviewSupported: false,
    previewCostPerLead: null,
    emailCostPerLead: 1,
    phoneCostPerLead: 1,
    emailAndPhoneCostPerLead: 1,
    previewCostLabel: 'No free preview (1 cr/record)',
    emailCostLabel: '1 cr / record',
    phoneCostLabel: '1 cr / record (email included)',
    notes:
      'PDL bills 1 credit per record returned on Person Search (skipped automatically in 0-credit preview mode). Search & Enrich bundle available email + phone; Free tier obfuscates raw values.',
  },
  prospeo: {
    id: 'prospeo',
    name: 'Prospeo',
    freePreviewSupported: false,
    previewCostPerLead: null,
    emailCostPerLead: 1,
    phoneCostPerLead: 10,
    emailAndPhoneCostPerLead: 10,
    previewCostLabel: 'No free preview (1 cr / page of 25)',
    emailCostLabel: '1 cr / email (enrich)',
    phoneCostLabel: '10 cr / mobile (enrich)',
    notes:
      'No free preview: People Search costs 1 Prospeo credit per page of up to 25 people, even in Preview mode (a search that finds no one, or repeats one from the last 30 days, is free). Emails and mobiles are masked until enriched.',
  },
  forager: {
    id: 'forager',
    name: 'Forager',
    freePreviewSupported: false,
    previewCostPerLead: null,
    emailCostPerLead: 5,
    phoneCostPerLead: 15,
    emailAndPhoneCostPerLead: 20,
    previewCostLabel: 'No free preview (1 cr / 10 people)',
    emailCostLabel: '5 cr / work email',
    phoneCostLabel: '15 cr / phone',
    notes:
      'No free preview: role search costs 1 Forager credit per page of 10, even in Preview (a page with no results is free). Work emails (5) and phones (15) are charged by Forager only when found.',
  },
  mock: {
    id: 'mock',
    name: 'Mock Sandbox',
    freePreviewSupported: true,
    previewCostPerLead: 0,
    emailCostPerLead: 0,
    phoneCostPerLead: 0,
    emailAndPhoneCostPerLead: 0,
    previewCostLabel: '0 cr',
    emailCostLabel: '0 cr',
    phoneCostLabel: '0 cr',
    notes: 'Zero-cost deterministic sandbox provider for waterfall testing.',
  },
};

export function estimateCredits(
  provider: LeadGenProviderId,
  mode: RevealMode | 'preview_only',
  count = 1
): number | null {
  const cfg = PROVIDER_PRICING[provider];
  if (!cfg) return null;
  const n = Math.max(0, Math.floor(count));

  if (mode === 'preview' || mode === 'preview_only') {
    return cfg.previewCostPerLead === null ? n * 1 : cfg.previewCostPerLead * n;
  }
  if (mode === 'email_only') {
    return cfg.emailCostPerLead === null ? null : cfg.emailCostPerLead * n;
  }
  if (mode === 'phone_only') {
    return cfg.phoneCostPerLead === null ? null : cfg.phoneCostPerLead * n;
  }
  return cfg.emailAndPhoneCostPerLead === null ? null : cfg.emailAndPhoneCostPerLead * n;
}

export interface RunCreditEstimate {
  /** Fewest credits the run can use if every lead comes from the cheapest provider. */
  min: number;
  /** Most credits the run can use if every lead comes from the priciest provider. */
  max: number;
  /** Providers that will be skipped because they cannot serve this mode. */
  skipped: LeadGenProviderId[];
  /** Providers that will actually be tried. */
  used: LeadGenProviderId[];
}

const CHARGEABLE_LEAD_PROVIDERS = new Set<LeadProvider>(['apollo', 'hunter', 'pdl', 'prospeo', 'forager']);

/**
 * Providers whose phone reveal already includes the email at no extra provider cost.
 * - Prospeo: enrich-person bills 10 credits for a mobile with the email in the same call
 *   (1 credit for an email alone), so a lead that comes back with both is charged the phone price only.
 * - PDL: one record carries the email and the phone together and is billed once, so a record is
 *   charged one price (phone multiplier 1) whether it holds an email, a phone or both.
 * Read by the charge (lib/lead-gen/credit-charge.ts) and the estimate below, so they stay in step.
 */
export const EMAIL_INCLUDED_WITH_PHONE: ReadonlySet<LeadGenProviderId> = new Set<LeadGenProviderId>([
  'prospeo',
  'pdl',
]);

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function phoneCostMultiplier(provider: LeadProvider): number {
  const cfg = PROVIDER_PRICING[provider];
  const email = Number(cfg?.emailCostPerLead || 0);
  const phone = Number(cfg?.phoneCostPerLead || 0);
  if (!email || !phone) return 1;
  return Math.max(1, phone / email);
}

/**
 * App-credit cost for 1 lead revealed by `provider` in `mode`, matching `leadRevealCredits`
 * in `lib/lead-gen/credit-charge.ts`. Returns `null` if the provider is skipped in `mode`.
 */
export function estimateAppCreditsPerLead(
  provider: LeadGenProviderId,
  mode: RevealMode,
  rateOverrides?: Partial<Record<LeadProvider, number>>
): number | null {
  const cfg = PROVIDER_PRICING[provider];
  if (!cfg) return null;
  if (mode === 'preview') {
    return provider === 'pdl' ? null : 0;
  }
  if (!CHARGEABLE_LEAD_PROVIDERS.has(provider as LeadProvider)) {
    return 0;
  }
  const lp = provider as LeadProvider;
  const emailRate =
    typeof rateOverrides?.[lp] === 'number' && Number.isFinite(rateOverrides[lp])
      ? Number(rateOverrides[lp])
      : creditsPerLead(lp);

  if (mode === 'email_only') {
    return cfg.emailCostPerLead === null ? null : round2(emailRate);
  }
  if (cfg.phoneCostPerLead === null) {
    // No phones from this provider (Hunter): phone_only is skipped, email_and_phone reveals the email only.
    return mode === 'phone_only' ? null : round2(emailRate);
  }
  // A phone reveal from a bundling provider (Prospeo, PDL) brings the email back too, at the phone price.
  if (EMAIL_INCLUDED_WITH_PHONE.has(lp)) {
    return round2(emailRate * phoneCostMultiplier(lp));
  }
  if (mode === 'phone_only') {
    return round2(emailRate * phoneCostMultiplier(lp));
  }
  return round2(emailRate * (1 + phoneCostMultiplier(lp)));
}

/**
 * Pre-run estimate for a waterfall search in **app credits** (matching `leadRevealCredits`).
 * Search fees (see maxSearchFeeCredits) come on top and are not included here.
 */
export function estimateRunCredits(
  providers: LeadGenProviderId[],
  mode: RevealMode,
  count: number,
  rateOverrides?: Partial<Record<LeadProvider, number>>
): RunCreditEstimate {
  const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  const used: LeadGenProviderId[] = [];
  const skipped: LeadGenProviderId[] = [];
  const perLead: number[] = [];

  for (const id of Array.from(new Set(providers))) {
    const one = estimateAppCreditsPerLead(id, mode, rateOverrides);
    if (one === null) {
      skipped.push(id);
      continue;
    }
    used.push(id);
    perLead.push(one);
  }

  if (perLead.length === 0) return { min: 0, max: 0, skipped, used };
  return {
    min: round2(Math.min(...perLead) * n),
    max: round2(Math.max(...perLead) * n),
    skipped,
    used,
  };
}

/**
 * Providers a reveal can fall back to when the lead's own provider has no contact (see
 * enrichPreviewLeads). The fallback is charged at its own rate, so the worst case includes it.
 */
export const REVEAL_FALLBACKS: Partial<Record<LeadGenProviderId, LeadGenProviderId[]>> = {
  prospeo: ['apollo'],
  pdl: ['hunter', 'apollo'],
};

/**
 * The most app credits revealing `count` leads can cost with these providers, fallbacks
 * included. This is what a run holds before it starts.
 */
export function maxRunCredits(
  providers: LeadGenProviderId[],
  mode: RevealMode,
  count: number,
  rateOverrides?: Partial<Record<LeadProvider, number>>,
  /** Leaves out providers that have no key, after fallbacks are added. */
  isSetUp: (id: LeadGenProviderId) => boolean = () => true
): number {
  if (mode === 'preview') return 0;
  const all = new Set<LeadGenProviderId>();
  for (const id of providers) {
    // A provider that can't serve this mode is never asked, so neither is its fallback.
    if (estimateAppCreditsPerLead(id, mode, rateOverrides) === null) continue;
    all.add(id);
    for (const f of REVEAL_FALLBACKS[id] || []) all.add(f);
  }
  return estimateRunCredits(Array.from(all).filter(isSetUp), mode, count, rateOverrides).max;
}

/** Prospeo /search-person returns up to 25 people per page and bills 1 credit per page that finds anyone. */
const PROSPEO_PAGE_SIZE = 25;
/** The Prospeo adapter's own ceiling (8 pages, 200 people). */
const PROSPEO_MAX_PAGES = 8;
/** Forager role search returns 10 people per page; the adapter stops at 20 pages. */
const FORAGER_PAGE_SIZE = 10;
const FORAGER_MAX_PAGES = 20;

export interface ProviderSearchFee {
  provider: LeadGenProviderId;
  /** Most credits the search can use from the provider account itself (not app credits). */
  maxProviderCredits: number;
  /** Plain-language line for the Lead Discovery form. */
  note: string;
}

/**
 * Providers with no free preview bill their own account just for searching, in every reveal mode,
 * Preview included. Those fees are not app credits, so `estimateRunCredits` leaves them out; this
 * lists them so the form can say so. PDL is skipped in Preview, so it is only listed for paid modes.
 */
export function providerSearchFees(
  providers: LeadGenProviderId[],
  mode: RevealMode,
  count: number
): ProviderSearchFee[] {
  const n = Math.max(1, Math.floor(Number.isFinite(count) ? count : 1));
  const fees: ProviderSearchFee[] = [];
  for (const id of Array.from(new Set(providers))) {
    const cfg = PROVIDER_PRICING[id];
    if (!cfg || cfg.freePreviewSupported) continue;
    if (id === 'prospeo') {
      const pages = Math.min(PROSPEO_MAX_PAGES, Math.ceil(Math.min(n, PROSPEO_PAGE_SIZE * PROSPEO_MAX_PAGES) / PROSPEO_PAGE_SIZE));
      fees.push({ provider: id, maxProviderCredits: pages, note: 'Prospeo has no free preview.' });
    } else if (id === 'pdl') {
      if (mode === 'preview') continue; // skipped by the waterfall's 0-credit preview guard
      fees.push({ provider: id, maxProviderCredits: n, note: 'People Data Labs has no free preview.' });
    } else if (id === 'forager') {
      const pages = Math.min(FORAGER_MAX_PAGES, Math.ceil(n / FORAGER_PAGE_SIZE));
      fees.push({ provider: id, maxProviderCredits: pages, note: 'Forager has no free preview.' });
    }
  }
  return fees;
}

/**
 * Whether a search at a provider with no free preview costs the workspace credits. Those
 * providers bill ScalePods for every page of people, whether or not a contact is revealed.
 */
export const CHARGE_SEARCH_FEES = true;

export type SearchFeeProvider = 'forager' | 'prospeo';
export const SEARCH_FEE_PEOPLE: Record<SearchFeeProvider, number> = {
  forager: FORAGER_PAGE_SIZE,
  prospeo: PROSPEO_PAGE_SIZE,
};

export function isSearchFeeProvider(id: string): id is SearchFeeProvider {
  return id === 'forager' || id === 'prospeo';
}

/** Workspace credits for one page of people from this provider. 0 when its search is free. */
export function searchFeeCredits(provider: string, rates?: Partial<Record<SearchFeeProvider, number>>): number {
  if (!CHARGE_SEARCH_FEES || !isSearchFeeProvider(provider)) return 0;
  const override = rates?.[provider];
  return typeof override === 'number' && Number.isFinite(override) ? override : creditsPerUnit(`search_${provider}`);
}

/** The most the search itself can cost for this many people, over all the providers turned on. */
export function maxSearchFeeCredits(
  providers: string[],
  mode: RevealMode,
  count: number,
  rates?: Partial<Record<SearchFeeProvider, number>>
): number {
  const total = providerSearchFees(providers as LeadGenProviderId[], mode, count).reduce(
    (sum, f) => sum + f.maxProviderCredits * searchFeeCredits(f.provider, rates),
    0
  );
  return round2(total);
}

/** What the searches a run actually made cost the workspace. */
export function searchFeeForRuns(
  runs: Array<{ provider_id: string; billable_searches?: number | null }>,
  rates?: Partial<Record<SearchFeeProvider, number>>
): number {
  return round2(
    runs.reduce((sum, r) => sum + Math.max(0, Number(r.billable_searches || 0)) * searchFeeCredits(r.provider_id, rates), 0)
  );
}
