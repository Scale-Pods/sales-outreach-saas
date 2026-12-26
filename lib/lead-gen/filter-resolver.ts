import {
  parseFundingStages,
  parseRevenueRange,
  toApolloRevenueRange,
  toHunterFundingSeries,
  toPdlRevenueRanges,
  toProspeoFundingStages,
  toProspeoRevenue,
} from '@/lib/lead-gen/revenue-funding';
import { resolveHunterIndustriesSync } from '@/lib/lead-gen/hunter-taxonomy';
import { mapLocationToCountryCode } from '@/lib/lead-gen/taxonomy';
import type {
  CanonicalCompanyType,
  CanonicalIcpFilters,
  EmailStatusFilter,
  LeadGenFilters,
  RevealMode,
  SeniorityLevel,
} from '@/lib/lead-gen/types';

const PHRASE_NORMALIZATIONS: Array<[RegExp, string]> = [
  [/\brealestate\b/gi, 'real estate'],
  [/\bfintech\b/gi, 'FinTech'],
  [/\bhealthtech\b/gi, 'HealthTech'],
  [/\bedtech\b/gi, 'EdTech'],
  [/\bproptech\b/gi, 'PropTech'],
  [/\becommerce\b/gi, 'e-commerce'],
  [/\bsaas\b/gi, 'SaaS'],
  [/\bb2b\b/gi, 'B2B'],
  [/\bb2c\b/gi, 'B2C'],
  [/\bai\b/gi, 'AI'],
];

const SENIORITY_MAP: Record<string, SeniorityLevel> = {
  owner: 'owner',
  founder: 'founder',
  'co-founder': 'founder',
  cofounder: 'founder',
  c_suite: 'c_suite',
  'c-suite': 'c_suite',
  csuite: 'c_suite',
  cxo: 'c_suite',
  ceo: 'c_suite',
  cto: 'c_suite',
  cfo: 'c_suite',
  coo: 'c_suite',
  vp: 'vp',
  'vice president': 'vp',
  director: 'director',
  manager: 'manager',
  senior: 'senior',
};

const COMPANY_TYPE_CANONICAL_MAP: Record<string, CanonicalCompanyType> = {
  private: 'private',
  'privately held': 'private',
  privately_held: 'private',
  public: 'public',
  'public company': 'public',
  public_company: 'public',
  non_profit: 'non_profit',
  'non-profit': 'non_profit',
  'non profit': 'non_profit',
  nonprofit: 'non_profit',
  educational: 'educational',
  'educational institution': 'educational',
  education: 'educational',
  government: 'government',
  'government agency': 'government',
  gov: 'government',
  self_employed: 'self_employed',
  'self employed': 'self_employed',
  'self-employed': 'self_employed',
  'self owned': 'self_employed',
  'sole proprietorship': 'self_employed',
};

const HUNTER_COMPANY_TYPE_ENUM: Record<CanonicalCompanyType, string> = {
  private: 'privately held',
  public: 'public company',
  non_profit: 'non profit',
  educational: 'educational',
  government: 'government agency',
  self_employed: 'self employed',
};

const CANONICAL_SIZE_BUCKETS = [
  '1-10',
  '11-50',
  '51-200',
  '201-500',
  '501-1000',
  '1001-5000',
  '5001+',
] as const;

export function normalizePhrase(value: string): string {
  let out = value.trim().replace(/\s+/g, ' ');
  for (const [pattern, replacement] of PHRASE_NORMALIZATIONS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/** Names that can contain "and", "&" or "/" ("Johnson & Johnson") split on list punctuation only. */
const PUNCTUATION_SPLIT = /\s*[,;|]\s*/;
const PHRASE_SPLIT = /\s*(?:[,;|/]|\s+&\s+|\s+(?:and|or)\s+)\s*/i;

const COUNTRY_ALIASES: Record<string, string> = {
  us: 'United States',
  'u.s.': 'United States',
  usa: 'United States',
  'u.s.a.': 'United States',
  america: 'United States',
  uk: 'United Kingdom',
  'u.k.': 'United Kingdom',
  uae: 'United Arab Emirates',
};

/** "US" matched as text also matches "Austria" and "Russia", so short country names are written out. */
function normalizeLocations(values: string[]): string[] {
  return Array.from(new Set(values.map((v) => COUNTRY_ALIASES[v.toLowerCase()] || v)));
}

export function splitAndNormalizeList(
  input?: string[] | string | null,
  separator: RegExp = PHRASE_SPLIT
): string[] {
  if (!input) return [];
  const rawItems = Array.isArray(input) ? input : [input];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of rawItems) {
    if (typeof raw !== 'string') continue;
    // Split cleanly on commas, semicolons, pipes, slashes, &, and natural conjunctions ("and", "or")
    const parts = raw.split(separator);
    for (const part of parts) {
      const cleaned = normalizePhrase(part);
      if (!cleaned) continue;
      const lower = cleaned.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      result.push(cleaned);
    }
  }

  return result;
}

export function normalizeCompanySize(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().replace(/,/g, '-').replace(/\s+/g, '');
  if (!trimmed) return undefined;
  if ((CANONICAL_SIZE_BUCKETS as readonly string[]).includes(trimmed)) {
    return trimmed;
  }
  if (/^(501\+|1000\+)$/.test(trimmed)) return '501-1000';
  if (/^(5001\+|5001-10000|10001\+)$/.test(trimmed)) return '5001+';
  if (/^\d+-\d+$/.test(trimmed)) return trimmed;
  return undefined;
}

export function normalizeCompanyType(raw?: string | null): CanonicalCompanyType | undefined {
  if (!raw) return undefined;
  const lower = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  return COMPANY_TYPE_CANONICAL_MAP[lower];
}

export function normalizeEmailStatuses(
  raw?: EmailStatusFilter[] | string[] | string | null
): EmailStatusFilter[] {
  const items = splitAndNormalizeList(raw as any);
  const out = new Set<EmailStatusFilter>();
  for (const item of items) {
    const k = item.toLowerCase().replace(/\s+/g, '_');
    if (k === 'verified') out.add('verified');
    else if (k === 'likely_to_engage' || k === 'likely') out.add('likely_to_engage');
    else if (k === 'unverified') out.add('unverified');
  }
  return Array.from(out);
}

export function normalizeRevealMode(raw?: LeadGenFilters): RevealMode {
  const mode = raw?.revealMode || (raw?.enrichPreference === 'preview_only' ? 'preview' : raw?.enrichPreference);
  if (mode === 'email_only' || mode === 'phone_only' || mode === 'email_and_phone') return mode;
  return 'preview';
}

/**
 * Pure deterministic normalizer applied to both manual form inputs and AI-generated filters.
 */
/** Highest "Find more" batch we allow, to keep spend bounded. */
export const MAX_SEARCH_PAGE = 50;
/** Providers whose search can skip ahead to a later batch. */
export const PAGEABLE_PROVIDERS: readonly string[] = ['apollo', 'prospeo', 'forager', 'mock'];
/** Leads asked for in one request of a large run. */
export const RUN_BATCH_SIZE = 100;
/** The most one Search can bring back; it runs in batches while the page stays open. */
export const MAX_RUN_LEADS = 2000;

export function sanitizeIcpFilters(raw: Partial<LeadGenFilters>): CanonicalIcpFilters {
  const titles = splitAndNormalizeList(raw.titles);
  const excludeTitles = splitAndNormalizeList(raw.excludeTitles);

  const senioritiesRaw = splitAndNormalizeList(raw.seniorities as any);
  const seniorities = Array.from(
    new Set(
      senioritiesRaw
        .map((s) => SENIORITY_MAP[s.toLowerCase()])
        .filter((s): s is SeniorityLevel => Boolean(s))
    )
  );

  const departments = splitAndNormalizeList(raw.departments);
  const personLocations = normalizeLocations(
    splitAndNormalizeList(raw.personLocations ?? raw.locations ?? raw.location, PUNCTUATION_SPLIT)
  );
  const companyLocations = normalizeLocations(splitAndNormalizeList(raw.companyLocations, PUNCTUATION_SPLIT));
  const industries = splitAndNormalizeList(raw.industries ?? raw.industry, PUNCTUATION_SPLIT);
  const keywords = splitAndNormalizeList(raw.keywords);
  const excludeKeywords = splitAndNormalizeList(raw.excludeKeywords);
  const companyNames = splitAndNormalizeList(raw.companyNames ?? raw.companyName, PUNCTUATION_SPLIT);
  const companyDomains = splitAndNormalizeList(raw.companyDomains).map((d) =>
    d.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0].toLowerCase()
  );
  const technologies = splitAndNormalizeList(raw.technologies);
  const companySize = normalizeCompanySize(raw.companySize);
  const companyType = normalizeCompanyType(raw.companyType);
  const emailStatus = normalizeEmailStatuses(raw.emailStatus);
  const revealMode = normalizeRevealMode(raw as LeadGenFilters);

  const rawLimit = Number(raw.limit ?? 5);
  const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.floor(rawLimit))) : 5;
  const rawPage = Number(raw.page ?? 1);
  const page = Number.isFinite(rawPage) ? Math.min(MAX_SEARCH_PAGE, Math.max(1, Math.floor(rawPage))) : 1;
  const pdlScrollToken = page > 1 ? cleanPdlScrollToken(raw.pdlScrollToken) : undefined;

  const yearMin =
    typeof raw.yearFoundedMin === 'number' && raw.yearFoundedMin >= 1800 && raw.yearFoundedMin <= 2100
      ? Math.floor(raw.yearFoundedMin)
      : undefined;
  const yearMax =
    typeof raw.yearFoundedMax === 'number' && raw.yearFoundedMax >= 1800 && raw.yearFoundedMax <= 2100
      ? Math.floor(raw.yearFoundedMax)
      : undefined;

  return {
    titles,
    excludeTitles: excludeTitles.length > 0 ? excludeTitles : undefined,
    seniorities: seniorities.length > 0 ? seniorities : undefined,
    departments: departments.length > 0 ? departments : undefined,
    personLocations: personLocations.length > 0 ? personLocations : undefined,
    companyLocations: companyLocations.length > 0 ? companyLocations : undefined,
    industries: industries.length > 0 ? industries : undefined,
    keywords: keywords.length > 0 ? keywords : undefined,
    excludeKeywords: excludeKeywords.length > 0 ? excludeKeywords : undefined,
    companyNames: companyNames.length > 0 ? companyNames : undefined,
    companyDomains: companyDomains.length > 0 ? companyDomains : undefined,
    companySize,
    companyType,
    technologies: technologies.length > 0 ? technologies : undefined,
    revenueRange: raw.revenueRange?.trim() || undefined,
    fundingStage: raw.fundingStage?.trim() || undefined,
    yearFoundedMin: yearMin,
    yearFoundedMax: yearMax,
    emailStatus: emailStatus.length > 0 ? emailStatus : undefined,
    hasPhone: raw.hasPhone,
    revealMode,
    limit,
    ...(page > 1 ? { page } : {}),
    ...(pdlScrollToken ? { pdlScrollToken } : {}),
  };
}

/** PDL's next-batch bookmark: an opaque token; kept only when it looks like one. */
export function cleanPdlScrollToken(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const t = raw.trim();
  return t && t.length <= 2000 && /^[A-Za-z0-9_\-=+/.:]+$/.test(t) ? t : undefined;
}

export function mapCompanySizeToApolloRange(size?: string): string[] | undefined {
  if (!size) return undefined;
  if (size === '5001+') return ['5001,100000'];
  return [size.replace('-', ',')];
}

export function toApolloSearchPayload(filters: CanonicalIcpFilters): Record<string, any> {
  const keywordTags = Array.from(
    new Set([...(filters.keywords || []), ...(filters.industries || [])])
  );
  const employeeRanges = mapCompanySizeToApolloRange(filters.companySize);
  const emailStatuses = filters.emailStatus?.map((s) =>
    s === 'likely_to_engage' ? 'likely to engage' : s
  );
  const revenueRange = toApolloRevenueRange(parseRevenueRange(filters.revenueRange));

  return {
    page: Math.max(1, filters.page ?? 1),
    per_page: Math.min(Math.max(1, filters.limit), 100),
    ...(filters.titles.length > 0 ? { person_titles: filters.titles } : {}),
    ...(filters.excludeTitles?.length ? { person_not_titles: filters.excludeTitles } : {}),
    ...(filters.seniorities?.length ? { person_seniorities: filters.seniorities } : {}),
    ...(filters.personLocations?.length ? { person_locations: filters.personLocations } : {}),
    ...(filters.companyLocations?.length ? { organization_locations: filters.companyLocations } : {}),
    ...(keywordTags.length > 0 ? { q_organization_keyword_tags: keywordTags } : {}),
    ...(filters.companyNames?.length ? { q_organization_name: filters.companyNames.join(' OR ') } : {}),
    ...(filters.companyDomains?.length ? { q_organization_domains_list: filters.companyDomains } : {}),
    ...(employeeRanges ? { organization_num_employees_ranges: employeeRanges } : {}),
    ...(emailStatuses?.length ? { contact_email_status: emailStatuses } : {}),
    ...(revenueRange ? { revenue_range: revenueRange } : {}),
  };
}

function mapCompanySizeToHunterHeadcount(size?: string): string[] | undefined {
  if (!size) return undefined;
  const valid = new Set([
    '1-10',
    '11-50',
    '51-200',
    '201-500',
    '501-1000',
    '1001-5000',
    '5001-10000',
    '10001+',
  ]);
  if (size === '5001+') return ['5001-10000', '10001+'];
  return valid.has(size) ? [size] : undefined;
}

export function toHunterDiscoverPayload(
  filters: CanonicalIcpFilters,
  taxonomyMap?: Map<string, string>
): Record<string, any> {
  const discoverLimit = Math.min(Math.max(filters.limit, 10), 100);
  const body: Record<string, any> = {
    limit: discoverLimit,
    ...((filters.page ?? 1) > 1 ? { offset: ((filters.page as number) - 1) * discoverLimit } : {}),
  };

  const resolvedIndustries = resolveHunterIndustriesSync(filters.industries, taxonomyMap);
  if (resolvedIndustries.mappedIndustries.length > 0) {
    body.industry = { include: resolvedIndustries.mappedIndustries };
  }

  const allLocs = [...(filters.companyLocations || []), ...(filters.personLocations || [])];
  const countryCodes = Array.from(
    new Set(allLocs.map(mapLocationToCountryCode).filter((c): c is string => Boolean(c)))
  );
  if (countryCodes.length > 0) {
    body.headquarters_location = { include: countryCodes.map((country) => ({ country })) };
  }

  const combinedKeywords = Array.from(
    new Set([...(filters.keywords || []), ...resolvedIndustries.fallbackKeywords])
  );
  if (combinedKeywords.length > 0) {
    body.keywords = { include: combinedKeywords, match: 'any' };
  }

  const headcount = mapCompanySizeToHunterHeadcount(filters.companySize);
  if (headcount) {
    body.headcount = headcount;
  }

  // Strictly map companyType to valid Hunter API v2 enums; omit otherwise
  if (filters.companyType && HUNTER_COMPANY_TYPE_ENUM[filters.companyType]) {
    body.company_type = { include: [HUNTER_COMPANY_TYPE_ENUM[filters.companyType]] };
  }

  if (filters.technologies?.length) {
    body.technology = { include: filters.technologies, match: 'any' };
  }

  const fundingSeries = toHunterFundingSeries(parseFundingStages(filters.fundingStage).stages);
  if (fundingSeries.length > 0) {
    body.funding = { series: fundingSeries };
  }

  if (filters.yearFoundedMin || filters.yearFoundedMax) {
    body.year_founded = {
      ...(filters.yearFoundedMin ? { from: filters.yearFoundedMin } : {}),
      ...(filters.yearFoundedMax ? { to: filters.yearFoundedMax } : {}),
    };
  }

  return body;
}

const HUNTER_SENIORITY_ENUM = new Set(['junior', 'senior', 'executive']);

export function mapSenioritiesToHunter(levels?: SeniorityLevel[]): string[] | undefined {
  if (!levels || levels.length === 0) return undefined;
  const out = new Set<string>();
  for (const s of levels) {
    if (s === 'owner' || s === 'founder' || s === 'c_suite' || s === 'vp') out.add('executive');
    else if (s === 'director' || s === 'manager' || s === 'senior') out.add('senior');
    else if (HUNTER_SENIORITY_ENUM.has(s)) out.add(s);
  }
  return out.size > 0 ? Array.from(out) : undefined;
}

/**
 * Generates exact payload matching `POST https://api.hunter.io/v2/multi-domain-search`.
 * Multi-Domain Search expects comma-separated strings for `domain`, `location`, `headcount`,
 * `company_type`, `department`, `seniority`, and `job_title`.
 */
export function toHunterMultiDomainPayload(
  filters: CanonicalIcpFilters,
  discoveredDomains?: string[]
): Record<string, any> {
  const allLocs = [...(filters.companyLocations || []), ...(filters.personLocations || [])];
  const countryCodes = Array.from(
    new Set(allLocs.map(mapLocationToCountryCode).filter((c): c is string => Boolean(c)))
  );
  const headcount = mapCompanySizeToHunterHeadcount(filters.companySize);
  const seniority = mapSenioritiesToHunter(filters.seniorities);
  const departments = filters.departments?.map((d) => d.toLowerCase()).filter(Boolean);
  const domains = Array.from(
    new Set([...(discoveredDomains || []), ...(filters.companyDomains || [])])
  ).slice(0, 25);

  return {
    limit: Math.min(Math.max(1, filters.limit), 100),
    type: 'personal',
    ...(domains.length > 0 ? { domain: domains.join(',') } : {}),
    ...(domains.length === 0 && countryCodes.length > 0 ? { location: countryCodes.join(',') } : {}),
    ...(domains.length === 0 && headcount ? { headcount: headcount.join(',') } : {}),
    ...(domains.length === 0 && filters.companyType && HUNTER_COMPANY_TYPE_ENUM[filters.companyType]
      ? { company_type: HUNTER_COMPANY_TYPE_ENUM[filters.companyType] }
      : {}),
    ...(filters.companyNames?.length ? { company_name: filters.companyNames.join(',') } : {}),
    ...(filters.titles.length > 0 ? { job_title: filters.titles.join(', ') } : {}),
    ...(seniority ? { seniority: seniority.join(',') } : {}),
    ...(departments?.length ? { department: departments.join(',') } : {}),
    ...(filters.emailStatus?.includes('verified') ? { verification_status: 'valid' } : {}),
  };
}

function escapeSqlString(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "''");
}

function mapSizeToPdlSize(size?: string): string | undefined {
  if (!size) return undefined;
  return size;
}

function mapSeniorityToPdlLevel(level: SeniorityLevel): string | null {
  switch (level) {
    case 'owner':
      return 'owner';
    case 'founder':
      return 'owner';
    case 'c_suite':
      return 'cxo';
    case 'vp':
      return 'vp';
    case 'director':
      return 'director';
    case 'manager':
      return 'manager';
    case 'senior':
      return 'senior';
    default:
      return null;
  }
}

export function toPdlSqlQuery(filters: CanonicalIcpFilters): string {
  const conditions: string[] = [];

  if (filters.titles.length > 0) {
    const titleOrs = filters.titles.map((t) => `job_title LIKE '%${escapeSqlString(t.toLowerCase())}%'`);
    conditions.push(`(${titleOrs.join(' OR ')})`);
  }

  if (filters.excludeTitles?.length) {
    for (const ex of filters.excludeTitles) {
      conditions.push(`job_title NOT LIKE '%${escapeSqlString(ex.toLowerCase())}%'`);
    }
  }

  if (filters.seniorities?.length) {
    const pdlLevels = Array.from(
      new Set(filters.seniorities.map(mapSeniorityToPdlLevel).filter((v): v is string => Boolean(v)))
    );
    if (pdlLevels.length > 0) {
      const levelList = pdlLevels.map((l) => `'${escapeSqlString(l)}'`).join(', ');
      conditions.push(`job_title_levels IN (${levelList})`);
    }
  }

  const locs = [...(filters.personLocations || []), ...(filters.companyLocations || [])];
  if (locs.length > 0) {
    const locOrs = locs.map((l) => `location_name LIKE '%${escapeSqlString(l.toLowerCase())}%'`);
    conditions.push(`(${locOrs.join(' OR ')})`);
  }

  if (filters.industries?.length) {
    const indOrs = filters.industries.map(
      (i) => `job_company_industry LIKE '%${escapeSqlString(i.toLowerCase())}%'`
    );
    conditions.push(`(${indOrs.join(' OR ')})`);
  } else if (filters.keywords?.length) {
    const kwOrs = filters.keywords.map(
      (k) =>
        `(job_company_industry LIKE '%${escapeSqlString(k.toLowerCase())}%' OR job_title LIKE '%${escapeSqlString(k.toLowerCase())}%')`
    );
    conditions.push(`(${kwOrs.join(' OR ')})`);
  }

  const pdlSize = mapSizeToPdlSize(filters.companySize);
  if (filters.companySize === '5001+') {
    conditions.push(`job_company_size IN ('5001-10000', '10001+')`);
  } else if (pdlSize) {
    conditions.push(`job_company_size = '${escapeSqlString(pdlSize)}'`);
  }

  if (filters.companyType) {
    const pdlType =
      filters.companyType === 'non_profit'
        ? 'nonprofit'
        : filters.companyType === 'self_employed'
        ? 'self-employed'
        : filters.companyType;
    conditions.push(`job_company_type = '${escapeSqlString(pdlType)}'`);
  }

  if (filters.companyNames?.length) {
    const nameOrs = filters.companyNames.map(
      (n) => `job_company_name LIKE '%${escapeSqlString(n.toLowerCase())}%'`
    );
    conditions.push(`(${nameOrs.join(' OR ')})`);
  }

  if (filters.companyDomains?.length) {
    const domOrs = filters.companyDomains.map(
      (d) => `job_company_website LIKE '%${escapeSqlString(d.toLowerCase())}%'`
    );
    conditions.push(`(${domOrs.join(' OR ')})`);
  }

  const pdlRevenue = toPdlRevenueRanges(parseRevenueRange(filters.revenueRange));
  if (pdlRevenue?.length) {
    const list = pdlRevenue.map((r) => `'${escapeSqlString(r)}'`).join(', ');
    conditions.push(`job_company_inferred_revenue IN (${list})`);
  }

  if (filters.revealMode === 'email_only' || filters.revealMode === 'email_and_phone') {
    conditions.push('work_email IS NOT NULL');
  }

  const whereClause = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
  return `SELECT * FROM person${whereClause}`;
}

// ─── Prospeo ──────────────────────────────────────────────────────────────────
// Docs: https://prospeo.io/api-docs/filters-documentation

const PROSPEO_SENIORITY: Record<SeniorityLevel, string> = {
  owner: 'Founder/Owner',
  founder: 'Founder/Owner',
  c_suite: 'C-Suite',
  vp: 'Vice President',
  director: 'Director',
  manager: 'Manager',
  senior: 'Senior',
};

const PROSPEO_HEADCOUNT: Record<string, string[]> = {
  '1-10': ['1-10'],
  '11-50': ['11-20', '21-50'],
  '51-200': ['51-100', '101-200'],
  '201-500': ['201-500'],
  '501-1000': ['501-1000'],
  '1001-5000': ['1001-2000', '2001-5000'],
  '5001+': ['5001-10000', '10000+'],
};

const PROSPEO_COMPANY_STATUS: Partial<Record<CanonicalCompanyType, string>> = {
  private: 'Private',
  public: 'Public',
  non_profit: 'Non Profit',
};

export interface ProspeoPayloadOptions {
  /** Location strings already resolved to Prospeo's own suggestion values. */
  personLocations?: string[];
  companyLocations?: string[];
  /** Leave out filters that need a paid Prospeo plan (technology, etc.). */
  basicOnly?: boolean;
}

/**
 * Maps canonical ICP filters to Prospeo /search-person `filters`.
 * Industries go in as company keywords (Prospeo's industry list uses its own exact names),
 * which matches how the Apollo mapping treats them.
 */
export function toProspeoSearchFilters(
  filters: CanonicalIcpFilters,
  options: ProspeoPayloadOptions = {}
): Record<string, any> {
  const out: Record<string, any> = {};
  const uniq = (xs: string[]) => Array.from(new Set(xs.map((x) => x.trim()).filter(Boolean)));

  const titles = uniq(filters.titles || []);
  const excludeTitles = uniq(filters.excludeTitles || []);
  if (titles.length || excludeTitles.length) {
    out.person_job_title = {
      ...(titles.length ? { include: titles.slice(0, 100) } : {}),
      ...(excludeTitles.length ? { exclude: excludeTitles.slice(0, 100) } : {}),
      match_mode: 'CONTAINS',
    };
  }

  const seniorities = uniq((filters.seniorities || []).map((s) => PROSPEO_SENIORITY[s]).filter(Boolean));
  if (seniorities.length) out.person_seniority = { include: seniorities };

  const personLocs = uniq(options.personLocations ?? []);
  if (personLocs.length) out.person_location_search = { include: personLocs.slice(0, 100) };
  const companyLocs = uniq(options.companyLocations ?? []);
  if (companyLocs.length) out.company_location_search = { include: companyLocs.slice(0, 100) };

  const keywords = uniq([...(filters.keywords || []), ...(filters.industries || [])]);
  const excludeKeywords = uniq(filters.excludeKeywords || []);
  if (keywords.length || excludeKeywords.length) {
    out.company_keywords = {
      ...(keywords.length ? { include: keywords.slice(0, 100) } : {}),
      ...(excludeKeywords.length ? { exclude: excludeKeywords.slice(0, 100) } : {}),
    };
  }

  const names = uniq(filters.companyNames || []);
  const websites = uniq(filters.companyDomains || []);
  if (names.length || websites.length) {
    out.company = {
      ...(names.length ? { names: { include: names.slice(0, 500) } } : {}),
      ...(websites.length ? { websites: { include: websites.slice(0, 500) } } : {}),
    };
  }

  const headcount = filters.companySize ? PROSPEO_HEADCOUNT[filters.companySize] : undefined;
  if (headcount) out.company_headcount_range = headcount;

  const status = filters.companyType ? PROSPEO_COMPANY_STATUS[filters.companyType] : undefined;
  if (status) out.company_type = { status };

  if (filters.yearFoundedMin || filters.yearFoundedMax) {
    out.company_founded = {
      ...(filters.yearFoundedMin ? { min: filters.yearFoundedMin } : {}),
      ...(filters.yearFoundedMax ? { max: filters.yearFoundedMax } : {}),
      include_unknown_founded: false,
    };
  }

  if (!options.basicOnly) {
    const tech = uniq(filters.technologies || []);
    if (tech.length) out.company_technology = { include: tech.slice(0, 100) };

    // Revenue and funding need Prospeo's Starter plan; a basic retry leaves them out.
    const revenue = toProspeoRevenue(parseRevenueRange(filters.revenueRange));
    if (revenue) out.company_revenue = revenue;
    const stages = toProspeoFundingStages(parseFundingStages(filters.fundingStage).stages);
    if (stages.length) out.company_funding = { stage: stages };
  }

  return out;
}

/** Prospeo rejects searches made only of exclude filters. */
export function prospeoFiltersHaveInclude(filters: Record<string, any>): boolean {
  return Object.values(filters).some((value) => {
    if (Array.isArray(value)) return value.length > 0;
    if (!value || typeof value !== 'object') return false;
    if (Array.isArray(value.include) && value.include.length > 0) return true;
    if (typeof value.status === 'string') return true;
    if (Array.isArray(value.stage) && value.stage.length > 0) return true;
    if (value.min !== undefined || value.max !== undefined) return true;
    return Object.values(value).some(
      (inner: any) => inner && typeof inner === 'object' && Array.isArray(inner.include) && inner.include.length > 0
    );
  });
}

// ─── Forager ──────────────────────────────────────────────────────────────────
// Docs: https://www.forager.ai/docs/api-reference/people/person-role-search.md

export interface ForagerIds {
  /** Numeric ids from Forager's free autocomplete endpoints. */
  personLocations?: number[];
  companyLocations?: number[];
  industries?: number[];
  keywords?: number[];
  technologies?: number[];
  organizations?: number[];
}

const FORAGER_FUNDING: Record<string, string[]> = {
  pre_seed: ['pre_seed'],
  seed: ['seed'],
  angel: ['angel'],
  series_a: ['series_a'],
  series_b: ['series_b'],
  series_c: ['series_c'],
  series_d: ['series_d'],
  series_e_plus: ['series_e', 'series_f', 'series_g', 'series_h', 'series_i', 'series_j'],
  post_ipo: ['post_ipo_equity', 'post_ipo_debt', 'post_ipo_secondary'],
  private_equity: ['private_equity'],
  debt_financing: ['debt_financing'],
  grant: ['grant'],
  equity_crowdfunding: ['equity_crowdfunding'],
  convertible_note: ['convertible_note'],
  corporate_round: ['corporate_round'],
  undisclosed: ['undisclosed'],
};

const SIZE_BOUNDS: Record<string, [number, number?]> = {
  '1-10': [1, 10],
  '11-50': [11, 50],
  '51-200': [51, 200],
  '201-500': [201, 500],
  '501-1000': [501, 1000],
  '1001-5000': [1001, 5000],
  '5001+': [5001],
};

/**
 * Body for Forager's role search (without the page number). Seniority, departments, company
 * type and email status have no Forager filter; excluded titles are applied to the results.
 */
export function toForagerSearchBody(filters: CanonicalIcpFilters, ids: ForagerIds = {}): Record<string, any> {
  const body: Record<string, any> = { role_is_current: true };
  if (filters.titles.length) {
    body.role_title = filters.titles.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
  }
  if (ids.personLocations?.length) body.person_locations = ids.personLocations;
  if (ids.companyLocations?.length) body.organization_locations = ids.companyLocations;
  if (ids.industries?.length) body.organization_industries = ids.industries;
  if (ids.keywords?.length) body.organization_keywords = ids.keywords;
  if (ids.technologies?.length) body.organization_web_technologies = ids.technologies;
  if (ids.organizations?.length) body.organizations = ids.organizations;
  if (filters.companyDomains?.length) body.organization_domains = filters.companyDomains;
  const size = filters.companySize ? SIZE_BOUNDS[filters.companySize] : undefined;
  if (size) {
    body.organization_employees_start = size[0];
    if (size[1]) body.organization_employees_end = size[1];
  }
  const revenue = parseRevenueRange(filters.revenueRange);
  if (revenue?.minUsd !== undefined) body.organization_revenue_start = Math.floor(revenue.minUsd);
  if (revenue?.maxUsd !== undefined) body.organization_revenue_end = Math.ceil(revenue.maxUsd);
  const funding = parseFundingStages(filters.fundingStage).stages.flatMap((s) => FORAGER_FUNDING[s] || []);
  if (funding.length) body.funding_types = Array.from(new Set(funding));
  if (filters.yearFoundedMin) body.organization_founded_date_start = `${filters.yearFoundedMin}-01-01`;
  if (filters.yearFoundedMax) body.organization_founded_date_end = `${filters.yearFoundedMax}-12-31`;
  return body;
}
