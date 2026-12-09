import type {
  LeadGenFilters,
  LeadGenProvider,
  LeadGenProviderId,
  NormalizedLead,
  ProviderSearchResult,
} from '@/lib/lead-gen/types';

export interface MockLeadGenOptions {
  id?: LeadGenProviderId;
  /** Optional deterministic handler for unit/integration tests. */
  handler?: (filters: LeadGenFilters) => ProviderSearchResult | Promise<ProviderSearchResult>;
  /** Number of leads to return per call (defaults to filters.limit). */
  maxReturn?: number;
  /** Simulated HTTP 429 or 402 failure. */
  simulateStatus?: 429 | 402 | 500;
  /** Optional prefix/seed for generating distinct or overlapping leads. */
  seedOffset?: number;
  /** Optional duplicate email to inject for dedup testing. */
  injectDuplicateEmail?: string;
}

const SAMPLE_FIRST_NAMES = ['Aarav', 'Maya', 'Liam', 'Sophia', 'Noah', 'Elena', 'Ethan', 'Priya', 'Lucas', 'Zara'];
const SAMPLE_LAST_NAMES = ['Mehta', 'Patel', 'Carter', 'Chen', 'Rao', 'Kim', 'Brooks', 'Singh', 'Miller', 'Diaz'];
const SAMPLE_COMPANIES = ['Northstar Cloud', 'Vanguard Ops', 'Helios AI', 'Beacon Data', 'Apex Logistics', 'Pulseware'];

export function createMockLeadGenProvider(options: MockLeadGenOptions = {}): LeadGenProvider {
  const id: LeadGenProviderId = options.id || 'mock';

  return {
    id,
    async searchLeads(filters: LeadGenFilters): Promise<ProviderSearchResult> {
      if (options.handler) {
        return await options.handler(filters);
      }

      const industry = (filters.industry || 'B2B SaaS').trim();
      const location = (filters.location || 'San Francisco, CA').trim();
      const titles = filters.titles?.length ? filters.titles : ['VP of Sales', 'Head of Growth'];

      if (options.simulateStatus === 429 || industry.toLowerCase().includes('429')) {
        return {
          leads: [],
          rawStatus: 429,
          rateLimited: true,
          error: `Mock 429 rate limit on ${id}`,
        };
      }
      if (options.simulateStatus === 402 || industry.toLowerCase().includes('402')) {
        return {
          leads: [],
          rawStatus: 402,
          quotaExceeded: true,
          error: `Mock 402 quota exceeded on ${id}`,
        };
      }
      if (options.simulateStatus === 500) {
        return {
          leads: [],
          rawStatus: 500,
          error: `Mock 500 error on ${id}`,
        };
      }

      const count = Math.min(filters.limit, options.maxReturn ?? filters.limit);
      const offset = options.seedOffset ?? 0;
      const leads: NormalizedLead[] = [];

      for (let i = 0; i < count; i++) {
        const idx = offset + i;
        const first = SAMPLE_FIRST_NAMES[idx % SAMPLE_FIRST_NAMES.length];
        const last = SAMPLE_LAST_NAMES[(idx * 3) % SAMPLE_LAST_NAMES.length];
        const company = SAMPLE_COMPANIES[idx % SAMPLE_COMPANIES.length];
        const domainSlug = company.toLowerCase().replace(/[^a-z0-9]/g, '');
        const domain = `${domainSlug}.io`;
        const email =
          i === 0 && options.injectDuplicateEmail
            ? options.injectDuplicateEmail
            : `${first.toLowerCase()}.${last.toLowerCase()}${idx > 9 ? idx : ''}@${domain}`;

        leads.push({
          first_name: first,
          last_name: last,
          full_name: `${first} ${last}`,
          email,
          title: titles[idx % titles.length],
          company,
          domain,
          location,
          industry,
          linkedin_url: `https://linkedin.com/in/${first.toLowerCase()}-${last.toLowerCase()}-${idx + 1}`,
          source_provider: id,
        });
      }

      return { leads, rawStatus: 200 };
    },
  };
}

export const mockLeadGenProvider = createMockLeadGenProvider({ id: 'mock' });
