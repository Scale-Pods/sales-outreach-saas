import {
  mapCompanySizeToApolloRange,
  sanitizeIcpFilters,
  toPdlSqlQuery,
} from '@/lib/lead-gen/filter-resolver';
import type {
  CanonicalIcpFilters,
  LeadGenFilters,
  LeadGenProviderId,
  PreviewLinksBundle,
} from '@/lib/lead-gen/types';

function appendArrayParams(parts: string[], key: string, values?: string[]): void {
  if (!values || values.length === 0) return;
  for (const val of values) {
    parts.push(`${key}=${encodeURIComponent(val)}`);
  }
}

/**
 * Generates the exact Apollo web app hash URL matching Apollo's `#/people?...` schema.
 * Omits account-specific recommendationConfigId so the link works for any logged-in Apollo user.
 */
export function buildApolloPreviewUrl(input: CanonicalIcpFilters | Partial<LeadGenFilters>): string {
  const filters = 'titles' in input && Array.isArray(input.titles)
    ? (input as CanonicalIcpFilters)
    : sanitizeIcpFilters(input);

  const parts: string[] = ['page=1'];

  if (filters.emailStatus?.length) {
    const mapped = filters.emailStatus.map((s) =>
      s === 'likely_to_engage' ? 'likely to engage' : s
    );
    appendArrayParams(parts, 'contactEmailStatusV2[]', mapped);
  }

  appendArrayParams(parts, 'personTitles[]', filters.titles);
  appendArrayParams(parts, 'personNotTitles[]', filters.excludeTitles);
  appendArrayParams(parts, 'personSeniorities[]', filters.seniorities);
  appendArrayParams(parts, 'personLocations[]', filters.personLocations);
  appendArrayParams(parts, 'organizationLocations[]', filters.companyLocations);

  const keywordTags = Array.from(
    new Set([...(filters.keywords || []), ...(filters.industries || [])])
  );
  if (keywordTags.length > 0) {
    appendArrayParams(parts, 'qOrganizationKeywordTags[]', keywordTags);
    parts.push('includedOrganizationKeywordFields[]=tags');
    parts.push('includedOrganizationKeywordFields[]=name');
  }

  if (filters.companyNames?.length) {
    parts.push(`qOrganizationName=${encodeURIComponent(filters.companyNames[0])}`);
  }

  const employeeRanges = mapCompanySizeToApolloRange(filters.companySize);
  appendArrayParams(parts, 'organizationNumEmployeesRanges[]', employeeRanges);

  parts.push('sortAscending=false');
  parts.push('sortByField=recommendations_score');

  return `https://app.apollo.io/#/people?${parts.join('&')}`;
}

function joinNatural(items: string[]): string {
  if (items.length <= 1) return items[0] || '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * Builds a plain-English prompt for Hunter Discover's AI search, e.g.
 * "Find founders and CEOs at private real estate companies with 51-200 employees in United States".
 */
export function buildHunterDiscoverPrompt(filters: CanonicalIcpFilters): string {
  const who = filters.titles.length > 0 ? joinNatural(filters.titles) : 'decision makers';

  const companyWords: string[] = [];
  if (filters.companyType) companyWords.push(filters.companyType.replace(/_/g, ' '));
  const sectors = Array.from(new Set([...(filters.industries || []), ...(filters.keywords || [])]));
  if (sectors.length > 0) companyWords.push(joinNatural(sectors));
  companyWords.push('companies');

  let prompt = `Find ${who} at ${companyWords.join(' ')}`;
  if (filters.companySize) prompt += ` with ${filters.companySize} employees`;
  const locs = filters.companyLocations?.length ? filters.companyLocations : filters.personLocations;
  if (locs?.length) prompt += ` in ${joinNatural(locs)}`;
  if (filters.excludeTitles?.length) prompt += `, excluding ${joinNatural(filters.excludeTitles)}`;
  return prompt;
}

export function buildHunterPreviewTarget(input: CanonicalIcpFilters | Partial<LeadGenFilters>): {
  url: string;
  domainSearchUrl?: string;
  aiPrompt: string;
} {
  const filters = 'titles' in input && Array.isArray(input.titles)
    ? (input as CanonicalIcpFilters)
    : sanitizeIcpFilters(input);

  const aiPrompt = buildHunterDiscoverPrompt(filters);

  const domain = filters.companyDomains?.[0];
  return {
    url: 'https://hunter.io/discover',
    ...(domain ? { domainSearchUrl: `https://hunter.io/search/${encodeURIComponent(domain)}` } : {}),
    aiPrompt,
  };
}

export function buildPdlPreviewTarget(input: CanonicalIcpFilters | Partial<LeadGenFilters>): {
  url: string;
  sqlQuery: string;
} {
  const filters = 'titles' in input && Array.isArray(input.titles)
    ? (input as CanonicalIcpFilters)
    : sanitizeIcpFilters(input);

  return {
    url: 'https://dashboard.peopledatalabs.com/tools/query-builder',
    sqlQuery: toPdlSqlQuery(filters),
  };
}

/**
 * Prospeo and Forager have no documented way to fill their search pages from a link, so the
 * filters are written out under the names to set them by.
 */
function filterList(filters: CanonicalIcpFilters, names: Partial<Record<keyof CanonicalIcpFilters, string>>): string {
  const lines: string[] = [];
  const add = (key: keyof CanonicalIcpFilters, value: string) => {
    const name = names[key];
    if (name && value) lines.push(`${name}: ${value}`);
  };
  const list = (v?: string[]) => (v || []).join(', ');
  add('titles', list(filters.titles));
  add('excludeTitles', list(filters.excludeTitles));
  add('seniorities', list(filters.seniorities).replace(/_/g, ' '));
  add('departments', list(filters.departments));
  add('personLocations', list(filters.personLocations));
  add('companyLocations', list(filters.companyLocations));
  add('industries', list(filters.industries));
  add('keywords', list(filters.keywords));
  add('companyNames', list(filters.companyNames));
  add('companyDomains', list(filters.companyDomains));
  add('companySize', filters.companySize || '');
  add('companyType', String(filters.companyType || '').replace(/_/g, ' '));
  add('technologies', list(filters.technologies));
  add('revenueRange', filters.revenueRange || '');
  add('fundingStage', filters.fundingStage || '');
  return lines.join('\n') || 'No filters set yet.';
}

export function buildProspeoPreviewTarget(input: CanonicalIcpFilters | Partial<LeadGenFilters>): {
  url: string;
  filterList: string;
} {
  const filters = 'titles' in input && Array.isArray(input.titles)
    ? (input as CanonicalIcpFilters)
    : sanitizeIcpFilters(input);
  return {
    url: 'https://app.prospeo.io/search/people',
    // The names Prospeo's search page uses.
    filterList: filterList(filters, {
      titles: 'Job Title',
      excludeTitles: 'Job Title (exclude)',
      seniorities: 'Seniority',
      departments: 'Department',
      personLocations: 'Location',
      companyLocations: 'Company location',
      industries: 'Industry',
      keywords: 'Company Attributes (keywords)',
      companyNames: 'Company',
      companyDomains: 'Company',
      companySize: 'Employee Headcount',
      companyType: 'Company Attributes (type)',
      technologies: 'Technologies',
      revenueRange: 'Revenue',
      fundingStage: 'Funding',
    }),
  };
}

export function buildForagerPreviewTarget(input: CanonicalIcpFilters | Partial<LeadGenFilters>): {
  url: string;
  filterList: string;
} {
  const filters = 'titles' in input && Array.isArray(input.titles)
    ? (input as CanonicalIcpFilters)
    : sanitizeIcpFilters(input);
  return {
    url: 'https://app.forager.ai/people-search',
    // Forager has no seniority, department or company type filter.
    filterList: filterList(filters, {
      titles: 'Job title',
      excludeTitles: 'Job title (exclude)',
      personLocations: 'Person location',
      companyLocations: 'Company location',
      industries: 'Industry',
      keywords: 'Company keywords',
      companyNames: 'Company',
      companyDomains: 'Company domain',
      companySize: 'Employees',
      technologies: 'Technologies',
      revenueRange: 'Revenue',
      fundingStage: 'Funding',
    }),
  };
}

export function buildPreviewLinks(
  input: CanonicalIcpFilters | Partial<LeadGenFilters>,
  platform: 'all' | Exclude<LeadGenProviderId, 'mock'> = 'all'
): PreviewLinksBundle {
  const filters = 'titles' in input && Array.isArray(input.titles)
    ? (input as CanonicalIcpFilters)
    : sanitizeIcpFilters(input);

  const bundle: PreviewLinksBundle = {};
  if (platform === 'all' || platform === 'apollo') {
    bundle.apollo = { url: buildApolloPreviewUrl(filters) };
  }
  if (platform === 'all' || platform === 'hunter') {
    bundle.hunter = buildHunterPreviewTarget(filters);
  }
  if (platform === 'all' || platform === 'pdl') {
    bundle.pdl = buildPdlPreviewTarget(filters);
  }
  if (platform === 'all' || platform === 'prospeo') {
    bundle.prospeo = buildProspeoPreviewTarget(filters);
  }
  if (platform === 'all' || platform === 'forager') {
    bundle.forager = buildForagerPreviewTarget(filters);
  }
  return bundle;
}
