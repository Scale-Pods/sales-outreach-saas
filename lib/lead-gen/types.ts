export type LeadGenProviderId = 'mock' | 'apollo' | 'hunter' | 'pdl' | 'prospeo' | 'forager';

export type EnrichPreference = 'preview_only' | 'email_only' | 'phone_only' | 'email_and_phone';
export type RevealMode = 'preview' | 'email_only' | 'phone_only' | 'email_and_phone';

export type SeniorityLevel =
  | 'owner'
  | 'founder'
  | 'c_suite'
  | 'vp'
  | 'director'
  | 'manager'
  | 'senior';

export type CanonicalCompanyType =
  | 'private'
  | 'public'
  | 'non_profit'
  | 'educational'
  | 'government'
  | 'self_employed';

export type EmailStatusFilter = 'verified' | 'likely_to_engage' | 'unverified';

export interface CanonicalIcpFilters {
  // Person
  titles: string[];
  excludeTitles?: string[];
  seniorities?: SeniorityLevel[];
  departments?: string[];
  personLocations?: string[];

  // Company
  companyLocations?: string[];
  industries?: string[];
  keywords?: string[];
  excludeKeywords?: string[];
  companyNames?: string[];
  companyDomains?: string[];
  companySize?: string;
  companyType?: CanonicalCompanyType;
  technologies?: string[];
  revenueRange?: string;
  fundingStage?: string;
  yearFoundedMin?: number;
  yearFoundedMax?: number;

  // Contact & Mode
  emailStatus?: EmailStatusFilter[];
  hasPhone?: boolean;
  revealMode: RevealMode;
  limit: number;
  /** 1-based batch number for "Find more"; batch N skips the first (N-1) x limit results. */
  page?: number;
  /** People Data Labs pages with a bookmark from the previous batch, not a page number. */
  pdlScrollToken?: string;
}

export interface LeadGenFilters {
  titles?: string[] | string;
  excludeTitles?: string[] | string;
  seniorities?: SeniorityLevel[] | string[];
  departments?: string[] | string;
  personLocations?: string[] | string;
  companyLocations?: string[] | string;
  industries?: string[] | string;
  keywords?: string[] | string;
  excludeKeywords?: string[] | string;
  companyNames?: string[] | string;
  companyDomains?: string[] | string;
  companySize?: string;
  companyType?: string;
  technologies?: string[] | string;
  revenueRange?: string;
  fundingStage?: string;
  yearFoundedMin?: number;
  yearFoundedMax?: number;
  emailStatus?: EmailStatusFilter[] | string[] | string;
  hasPhone?: boolean;
  revealMode?: RevealMode;
  limit: number;
  page?: number;
  pdlScrollToken?: string;

  // Backward-compatible aliases
  locations?: string[] | string;
  location?: string;
  industry?: string;
  companyName?: string;
  enrichPreference?: EnrichPreference;
}

export interface LeadAvailabilityFlags {
  has_email?: boolean;
  has_direct_phone?: boolean;
  has_city?: boolean;
  has_state?: boolean;
  has_country?: boolean;
  has_industry?: boolean;
  has_employee_count?: boolean;
  has_revenue?: boolean;
  has_phone?: boolean;
  last_refreshed_at?: string | null;
}

export type LeadAccessTier =
  | 'apollo_preview'
  | 'hunter_preview'
  | 'pdl_starter_masked'
  | 'pdl_unlocked'
  | 'prospeo_preview'
  | 'forager_preview'
  | 'enriched';

export interface LeadPhoneEntry {
  number: string;
  type?: string;
  status?: string;
}

export interface LeadEmailEntry {
  address: string;
  type?: string;
  status?: string;
}

export interface LeadExperienceEntry {
  title?: string;
  company?: string;
  start_date?: string;
  end_date?: string;
  is_primary?: boolean;
}

export interface LeadEducationEntry {
  school?: string;
  degrees?: string[];
  majors?: string[];
  end_date?: string;
}

export interface LeadSourceEntry {
  domain?: string;
  uri?: string;
  extracted_on?: string;
}

export interface NormalizedLead {
  id?: string;
  provider_person_id?: string | null;
  first_name: string;
  last_name: string;
  full_name: string;
  email: string;
  email_status?: string | null;
  email_confidence?: number | null;
  email_verified_at?: string | null;
  all_emails?: LeadEmailEntry[];
  phone?: string | null;
  phone_numbers?: LeadPhoneEntry[];
  all_phones?: LeadPhoneEntry[];
  phone_status?: 'available' | 'pending' | 'revealed' | 'not_found' | null;
  phone_poll_request_id?: string | null;
  company_phone?: string | null;
  title: string;
  headline?: string | null;
  summary?: string | null;
  seniority?: string | null;
  department?: string | null;
  decision_maker?: boolean | null;
  company: string;
  domain: string;
  website?: string | null;
  location: string;
  company_location?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  industry: string;
  company_size?: string | null;
  employee_count?: number | null;
  annual_revenue?: string | null;
  founded_year?: number | null;
  inferred_years_experience?: number | null;
  inferred_salary?: string | null;
  experience?: LeadExperienceEntry[];
  education?: LeadEducationEntry[];
  skills?: string[];
  languages?: string[];
  keywords?: string[];
  technologies?: string[];
  funding_stage?: string | null;
  linkedin_url?: string;
  company_linkedin_url?: string | null;
  twitter_url?: string | null;
  company_twitter_url?: string | null;
  facebook_url?: string | null;
  github_url?: string | null;
  sources?: LeadSourceEntry[];
  company_email_counts?: { personal?: number; generic?: number; total?: number } | null;
  source_provider: string;
  record_kind?: 'person' | 'company';
  reveal_handle?: string | null;
  contacts_count?: number | null;
  preview_only?: boolean;
  enriched?: boolean;
  enriched_by?: string | null;
  credits_used?: number | null;
  access_tier?: LeadAccessTier;
  is_obfuscated_contact?: boolean;
  /** The revealed email is already in this workspace (saved or blocklisted), so it isn't charged. */
  already_owned?: boolean;
  has_email_available?: boolean;
  has_phone_available?: boolean;
  last_refreshed_at?: string | null;
  enriched_at?: string | null;
  availability?: LeadAvailabilityFlags;
  raw_metadata?: Record<string, any> | null;
  raw_payload?: Record<string, any> | null;
}

export type ProviderRunStatus =
  | 'success'
  | 'partial'
  | 'rate_limited'
  | 'circuit_open'
  | 'error'
  | 'skipped';

/** A provider's match count as a whole number, or null when it is missing or not a number. */
export function readProviderTotal(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

export interface ProviderSearchResult {
  leads: NormalizedLead[];
  rawStatus: number;
  rateLimited?: boolean;
  quotaExceeded?: boolean;
  error?: string;
  adaptationNote?: string;
  /** Bookmark for the next batch, for providers that page that way (PDL). */
  nextCursor?: string | null;
  /** How many people the provider says match these filters (its own estimate), when it says. */
  totalAvailable?: number | null;
  /** Result pages the provider bills for (providers with no free preview). */
  billableSearches?: number;
}

export interface LeadGenProvider {
  readonly id: LeadGenProviderId;
  searchLeads(filters: LeadGenFilters, apiKey: string): Promise<ProviderSearchResult>;
}

export interface ProviderRunTelemetry {
  provider_id: string;
  requested_count: number;
  returned_count: number;
  accepted_count: number;
  duplicates_skipped: number;
  latency_ms: number;
  status: ProviderRunStatus;
  error_message?: string | null;
  adaptation_note?: string | null;
  /** The provider's own count of people matching the filters, when it gives one. */
  total_available?: number | null;
  /** Result pages the provider bills for; the workspace pays credits for these. */
  billable_searches?: number;
}

export interface PreviewLinksBundle {
  apollo?: {
    url: string;
  };
  hunter?: {
    url: string;
    domainSearchUrl?: string;
    aiPrompt: string;
  };
  pdl?: {
    url: string;
    sqlQuery: string;
  };
  prospeo?: {
    url: string;
    /** The filters to set on their search page, one "Field: value" per line. */
    filterList: string;
  };
  forager?: {
    url: string;
    filterList: string;
  };
}

export interface WaterfallDiscoveryResult {
  job_id: string;
  persisted: boolean;
  /** stopped: the user pressed Stop before the target was reached. */
  status: 'completed' | 'partial' | 'failed' | 'stopped';
  target_count: number;
  leads_found: number;
  duplicates_skipped: number;
  leads: NormalizedLead[];
  provider_runs: ProviderRunTelemetry[];
  sanitized_filters?: CanonicalIcpFilters;
  preview_links?: PreviewLinksBundle;
  /** Bookmarks for "Find more", by provider (only PDL uses one). */
  next_cursors?: { pdl?: string | null };
}
