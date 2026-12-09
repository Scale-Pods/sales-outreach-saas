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

export function buildHunterPreviewTarget(input: CanonicalIcpFilters | Partial<LeadGenFilters>): {
  url: string;
  domainSearchUrl?: string;
  aiPrompt: string;
} {
  const filters = 'titles' in input && Array.isArray(input.titles)
    ? (input as CanonicalIcpFilters)
    : sanitizeIcpFilters(input);

  const segments: string[] = [];
  if (filters.companyType) segments.push(filters.companyType.replace('_', ' '));
  if (filters.industries?.length) segments.push(filters.industries.join(', '));
  if (filters.keywords?.length) segments.push(`keywords: ${filters.keywords.join(', ')}`);
  if (filters.companySize) segments.push(`${filters.companySize} employees`);
  const locs = filters.companyLocations || filters.personLocations;
  if (locs?.length) segments.push(`in ${locs.join(', ')}`);
  if (filters.titles.length > 0) segments.push(`targeting ${filters.titles.join(', ')}`);

  const aiPrompt =
    segments.length > 0
      ? `Find ${segments.join(' ')}`
      : 'Find B2B decision makers matching my ICP';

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
    url: 'https://dashboard.peopledatalabs.com/',
    sqlQuery: toPdlSqlQuery(filters),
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
  return bundle;
}
