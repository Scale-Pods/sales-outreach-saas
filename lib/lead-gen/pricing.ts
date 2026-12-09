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
    phoneCostLabel: '1 cr / record (bundled)',
    notes:
      'PDL bills 1 credit per record returned on Person Search (skipped automatically in 0-credit preview mode). Search & Enrich bundle available email + phone; Free tier obfuscates raw values.',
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
