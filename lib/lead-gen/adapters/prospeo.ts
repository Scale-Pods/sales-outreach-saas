import {
  prospeoFiltersHaveInclude,
  sanitizeIcpFilters,
  toProspeoSearchFilters,
} from '@/lib/lead-gen/filter-resolver';
import { asCleanString, extractDomainFromUrlOrEmail, normalizeExternalUrl, toSmartTitleCase } from '@/lib/lead-gen/taxonomy';
import type {
  LeadExperienceEntry,
  LeadGenFilters,
  LeadGenProvider,
  NormalizedLead,
  ProviderSearchResult,
} from '@/lib/lead-gen/types';
import { readProviderTotal } from '@/lib/lead-gen/types';

/**
 * Prospeo people search (https://prospeo.io/api-docs/search-person).
 * - 1 credit per page that returns people (up to 25 per page); repeats within 30 days are free.
 * - Emails and mobiles come back masked; this adapter returns preview leads with availability flags.
 * - Locations must be Prospeo's own values, so each one is resolved through the free
 *   /search-suggestions endpoint first.
 */
const PROSPEO_BASE = 'https://api.prospeo.io';
const PAGE_SIZE = 25;
const MAX_PAGES = 8; // 200 leads max, the waterfall's own ceiling

type FetchLike = typeof fetch;

async function prospeoPost(fetchImpl: FetchLike, path: string, apiKey: string, body: unknown) {
  const res = await fetchImpl(`${PROSPEO_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-KEY': apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const payload: any = await res.json().catch(() => ({}));
  return { res, payload };
}

/** Resolves free-text locations ("NYC", "india") to Prospeo's exact location names. */
export async function resolveProspeoLocations(
  values: string[] | undefined,
  apiKey: string,
  fetchImpl: FetchLike = fetch
): Promise<{ resolved: string[]; unresolved: string[] }> {
  const resolved: string[] = [];
  const unresolved: string[] = [];
  for (const raw of (values || []).slice(0, 20)) {
    const query = String(raw || '').trim();
    if (query.length < 2) continue;
    try {
      const { res, payload } = await prospeoPost(fetchImpl, '/search-suggestions', apiKey, {
        location_search: query,
      });
      const first = Array.isArray(payload?.location_suggestions) ? payload.location_suggestions[0] : null;
      const name = res.ok && first && typeof first.name === 'string' ? first.name.trim() : '';
      if (name) {
        if (!resolved.includes(name)) resolved.push(name);
      } else {
        unresolved.push(query);
      }
    } catch {
      unresolved.push(query);
    }
  }
  return { resolved, unresolved };
}

function joinLocation(loc: any): string {
  if (!loc || typeof loc !== 'object') return '';
  return [loc.city, loc.state, loc.country].map((x) => asCleanString(x)).filter(Boolean).join(', ');
}

export function mapProspeoResultToLead(item: any): NormalizedLead | null {
  const person = item?.person;
  if (!person || typeof person !== 'object') return null;
  const company = item?.company && typeof item.company === 'object' ? item.company : null;

  const first = toSmartTitleCase(asCleanString(person.first_name));
  const last = toSmartTitleCase(asCleanString(person.last_name));
  const fullName = toSmartTitleCase(asCleanString(person.full_name)) || [first, last].filter(Boolean).join(' ');
  if (!fullName) return null;

  const emailObj = person.email && typeof person.email === 'object' ? person.email : null;
  const mobileObj = person.mobile && typeof person.mobile === 'object' ? person.mobile : null;
  const emailRevealed = Boolean(emailObj?.revealed) && typeof emailObj?.email === 'string' && !emailObj.email.includes('*');
  const email = emailRevealed ? String(emailObj.email).toLowerCase() : '';
  const emailStatus = asCleanString(emailObj?.status)?.toLowerCase() || null;
  const hasEmail = Boolean(email) || emailStatus === 'verified';
  const mobileRevealed =
    Boolean(mobileObj?.revealed) && typeof mobileObj?.mobile === 'string' && !mobileObj.mobile.includes('*');
  const hasPhone = mobileRevealed || asCleanString(mobileObj?.status)?.toLowerCase() === 'verified';

  const jobs: any[] = Array.isArray(person.job_history) ? person.job_history : [];
  const currentJob = jobs.find((j) => j?.current) || jobs[0] || null;
  const experience: LeadExperienceEntry[] = jobs.slice(0, 10).map((j) => ({
    title: asCleanString(j?.title),
    company: asCleanString(j?.company_name),
    start_date: asCleanString(j?.start_date),
    end_date: asCleanString(j?.end_date),
    is_primary: Boolean(j?.current),
  }));

  const website = normalizeExternalUrl(company?.website) || null;
  const domain = asCleanString(company?.domain) || extractDomainFromUrlOrEmail(company?.website, email);
  const ploc = person.location || {};
  const techNames: string[] = Array.isArray(company?.technology?.technology_names)
    ? company.technology.technology_names.filter((x: unknown) => typeof x === 'string').slice(0, 30)
    : [];

  return {
    provider_person_id: asCleanString(person.person_id) || null,
    reveal_handle: asCleanString(person.person_id) || null,
    first_name: first,
    last_name: last,
    full_name: fullName,
    email,
    email_status: emailStatus,
    phone: mobileRevealed ? String(mobileObj.mobile) : null,
    title: asCleanString(person.current_job_title) || asCleanString(currentJob?.title) || '',
    headline: asCleanString(person.headline) || null,
    seniority: asCleanString(currentJob?.seniority) || null,
    department: Array.isArray(currentJob?.departments) ? asCleanString(currentJob.departments[0]) || null : null,
    company: asCleanString(company?.name) || asCleanString(currentJob?.company_name) || '',
    domain: domain || '',
    website,
    location: joinLocation(ploc),
    city: asCleanString(ploc.city) || null,
    state: asCleanString(ploc.state) || null,
    country: asCleanString(ploc.country) || null,
    company_location: joinLocation(company?.location) || null,
    industry: asCleanString(company?.industry) || '',
    company_size: asCleanString(company?.employee_range) || null,
    employee_count: typeof company?.employee_count === 'number' ? company.employee_count : null,
    annual_revenue: asCleanString(company?.revenue_range_printed) || null,
    founded_year: typeof company?.founded === 'number' ? company.founded : null,
    keywords: Array.isArray(company?.keywords) ? company.keywords.filter((k: unknown) => typeof k === 'string').slice(0, 20) : [],
    technologies: techNames,
    company_phone: asCleanString(company?.phone_hq?.phone_hq) || null,
    linkedin_url: normalizeExternalUrl(person.linkedin_url) || undefined,
    company_linkedin_url: normalizeExternalUrl(company?.linkedin_url) || null,
    skills: Array.isArray(person.skills) ? person.skills.filter((s: unknown) => typeof s === 'string').slice(0, 20) : [],
    experience,
    source_provider: 'prospeo',
    record_kind: 'person',
    preview_only: !email,
    is_obfuscated_contact: !email,
    has_email_available: hasEmail,
    has_phone_available: hasPhone,
    access_tier: 'prospeo_preview',
    availability: {
      has_email: hasEmail,
      has_direct_phone: hasPhone,
      has_city: Boolean(ploc.city),
      has_state: Boolean(ploc.state),
      has_country: Boolean(ploc.country),
      has_industry: Boolean(company?.industry),
      has_employee_count: typeof company?.employee_count === 'number',
      has_revenue: Boolean(company?.revenue_range_printed),
      has_phone: hasPhone,
    },
  };
}

const PLAN_OR_FILTER_ERRORS = new Set(['PLAN_REQUIRED', 'INVALID_FILTERS']);

export function createProspeoLeadGenProvider(fetchImpl: FetchLike = fetch): LeadGenProvider {
  return {
    id: 'prospeo',
    async searchLeads(filters: LeadGenFilters, apiKey: string): Promise<ProviderSearchResult> {
      if (!apiKey) {
        return { leads: [], rawStatus: 401, error: 'Missing PROSPEO_API_KEY' };
      }
      const canonical = sanitizeIcpFilters(filters);
      const notes: string[] = [];

      const [personLocs, companyLocs] = await Promise.all([
        resolveProspeoLocations(canonical.personLocations, apiKey, fetchImpl),
        resolveProspeoLocations(canonical.companyLocations, apiKey, fetchImpl),
      ]);
      const unresolved = [...personLocs.unresolved, ...companyLocs.unresolved];
      if (unresolved.length) notes.push(`Prospeo did not recognise location(s): ${unresolved.join(', ')}`);

      // A location the customer set that matched nothing: searching without it would bill
      // for people from anywhere.
      if (
        (canonical.personLocations?.length && !personLocs.resolved.length) ||
        (canonical.companyLocations?.length && !companyLocs.resolved.length)
      ) {
        return {
          leads: [],
          rawStatus: 400,
          error: `Prospeo did not recognise location(s): ${unresolved.join(', ')}, so it was not searched`,
        };
      }

      let prospeoFilters = toProspeoSearchFilters(canonical, {
        personLocations: personLocs.resolved,
        companyLocations: companyLocs.resolved,
      });
      if (!prospeoFiltersHaveInclude(prospeoFilters)) {
        return {
          leads: [],
          rawStatus: 400,
          error: 'Prospeo needs at least one include filter (job title, location, keyword, company…)',
        };
      }

      const wanted = Math.min(Math.max(1, canonical.limit), PAGE_SIZE * MAX_PAGES);
      const pages = Math.ceil(wanted / PAGE_SIZE);
      const leads: NormalizedLead[] = [];
      let retriedBasic = false;
      let totalAvailable: number | null = null;
      let billableSearches = 0;

      // Batch N of a "Find more" run starts after the pages earlier batches used.
      const firstPage = (Math.max(1, canonical.page ?? 1) - 1) * pages + 1;
      for (let page = firstPage; page < firstPage + pages && leads.length < wanted; page++) {
        let { res, payload } = await prospeoPost(fetchImpl, '/search-person', apiKey, {
          page,
          filters: prospeoFilters,
        });
        const code = String(payload?.error_code || '');

        // Plan-gated or rejected optional filter: retry once with the basic set.
        if (!res.ok && PLAN_OR_FILTER_ERRORS.has(code) && !retriedBasic) {
          retriedBasic = true;
          prospeoFilters = toProspeoSearchFilters(canonical, {
            personLocations: personLocs.resolved,
            companyLocations: companyLocs.resolved,
            basicOnly: true,
          });
          notes.push(`Prospeo rejected a filter (${code}${payload?.filter_error ? `: ${payload.filter_error}` : ''}); retried without plan-only filters.`);
          ({ res, payload } = await prospeoPost(fetchImpl, '/search-person', apiKey, { page, filters: prospeoFilters }));
        }

        const finalCode = String(payload?.error_code || '');
        if (res.status === 429) {
          return { leads, rawStatus: 429, rateLimited: true, error: 'Prospeo rate limit (429)', adaptationNote: notes.join(' ') || undefined, billableSearches };
        }
        if (finalCode === 'NO_RESULTS') break;
        if (finalCode === 'INSUFFICIENT_CREDITS') {
          return { leads, rawStatus: 402, quotaExceeded: true, error: 'Prospeo credits used up', adaptationNote: notes.join(' ') || undefined, billableSearches };
        }
        if (finalCode === 'INVALID_API_KEY') {
          return { leads, rawStatus: 401, error: 'Prospeo API key is invalid', billableSearches };
        }
        if (!res.ok || payload?.error) {
          return {
            leads,
            rawStatus: res.status || 500,
            error: `Prospeo error ${finalCode || res.status}`,
            adaptationNote: notes.join(' ') || undefined,
            billableSearches,
          };
        }

        const results: any[] = Array.isArray(payload?.results) ? payload.results : [];
        if (totalAvailable === null) totalAvailable = readProviderTotal(payload?.pagination?.total_count);
        // Prospeo bills a page that finds anyone (repeats from the last 30 days are free to us).
        if (results.length) billableSearches += 1;
        for (const item of results) {
          const lead = mapProspeoResultToLead(item);
          if (lead) leads.push(lead);
          if (leads.length >= wanted) break;
        }
        const totalPages = Number(payload?.pagination?.total_page || 0);
        if (results.length < PAGE_SIZE || (totalPages && page >= totalPages)) break;
      }

      return { leads, rawStatus: 200, adaptationNote: notes.join(' ') || undefined, totalAvailable, billableSearches };
    },
  };
}

export const prospeoLeadGenProvider = createProspeoLeadGenProvider();
