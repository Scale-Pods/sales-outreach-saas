import { sanitizeIcpFilters, toForagerSearchBody, type ForagerIds } from '@/lib/lead-gen/filter-resolver';
import { asCleanString, extractDomainFromUrlOrEmail, normalizeExternalUrl, toSmartTitleCase } from '@/lib/lead-gen/taxonomy';
import { resolveForagerAccountId } from '@/lib/lead-gen/keys';
import type {
  CanonicalIcpFilters,
  LeadGenFilters,
  LeadGenProvider,
  NormalizedLead,
  ProviderSearchResult,
} from '@/lib/lead-gen/types';
import { readProviderTotal } from '@/lib/lead-gen/types';

/**
 * Forager (https://www.forager.ai/docs). Built from its public API docs; not yet run against
 * the live API.
 * - Role search: 1 Forager credit per page of 10 (a page with no results is free). Totals and
 *   autocomplete are free.
 * - Locations, industries, keywords, technologies and companies are numeric ids, looked up
 *   through the autocomplete endpoints first.
 * - Work email lookup (5 credits) answers later: submit, then poll. A new address can take about
 *   a minute, and Forager says to keep asking for two. An answered lookup is cached, so asking
 *   again is quick. Phone lookup (15 credits) answers at once. Both are charged by Forager only
 *   when something is found.
 */
const FORAGER_BASE = 'https://api-v2.forager.ai';
export const FORAGER_PAGE_SIZE = 10;
export const FORAGER_MAX_PAGES = 20;
/** The longest one request waits for Forager's email lookups. */
export const FORAGER_EMAIL_WAIT_MS = 120_000;
const POLL_MS = 2_000;
const MAX_POLL_MS = 10_000;
/** Asked at least this often even past the deadline, so a cached answer is still picked up. */
const MIN_POLLS = 3;

type FetchLike = typeof fetch;

interface ForagerClient {
  fetchImpl: FetchLike;
  apiKey: string;
  accountId: string;
}

async function call(client: ForagerClient, method: 'GET' | 'POST', path: string, body?: unknown) {
  const res = await client.fetchImpl(`${FORAGER_BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-API-KEY': client.apiKey },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  });
  const payload: any = await res.json().catch(() => null);
  return { res, payload };
}

/** How long Forager asks us to wait before the next request. */
function retryAfterMs(res: Response): number {
  const seconds = Number(res.headers?.get?.('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(MAX_POLL_MS, seconds * 1000) : POLL_MS;
}

/** Plain words for a failed Forager call. */
export function foragerError(status: number): string {
  if (status === 402) return 'Forager credits used up';
  if (status === 403 || status === 401) return `Forager rejected the key (${status})`;
  if (status === 429) return 'Forager rate limit (429)';
  return `Forager error ${status}`;
}

type LookupKind = 'locations' | 'industries' | 'organization_keywords' | 'web_technologies' | 'organizations';

async function lookupIds(client: ForagerClient, kind: LookupKind, values: string[] | undefined) {
  const ids: number[] = [];
  const unresolved: string[] = [];
  for (const raw of (values || []).slice(0, 20)) {
    const query = String(raw || '').trim();
    if (!query) continue;
    const { res, payload } = await call(
      client,
      'GET',
      `/api/${client.accountId}/datastorage/autocomplete/${kind}/?q=${encodeURIComponent(query)}`
    );
    // A bad key or a rate limit is not "no such place": say so rather than searching without it.
    if (!res.ok) throw Object.assign(new Error(foragerError(res.status)), { status: res.status });
    const results: any[] = Array.isArray(payload?.results) ? payload.results : [];
    const match =
      results.find((r) => String(r?.text || '').toLowerCase() === query.toLowerCase()) || results[0];
    const id = Number(match?.id);
    if (Number.isInteger(id)) {
      if (!ids.includes(id)) ids.push(id);
    } else {
      unresolved.push(query);
    }
  }
  return { ids, unresolved };
}

/**
 * Looks up every id the filters need. `blocked` names a filter the user set that Forager
 * matched nothing for: searching without it would bill for the wrong people.
 */
async function resolveForagerIds(client: ForagerClient, f: CanonicalIcpFilters) {
  const ids: ForagerIds = {};
  const notes: string[] = [];
  const blocked: string[] = [];
  const wanted: Array<[keyof ForagerIds, LookupKind, string[] | undefined, string]> = [
    ['personLocations', 'locations', f.personLocations, 'location'],
    ['companyLocations', 'locations', f.companyLocations, 'company location'],
    ['industries', 'industries', f.industries, 'industry'],
    ['keywords', 'organization_keywords', f.keywords, 'keyword'],
    ['technologies', 'web_technologies', f.technologies, 'technology'],
    ['organizations', 'organizations', f.companyNames, 'company name'],
  ];
  for (const [key, kind, values, label] of wanted) {
    if (!values?.length) continue;
    const out = await lookupIds(client, kind, values);
    if (out.ids.length) {
      ids[key] = out.ids;
      if (out.unresolved.length) notes.push(`Forager did not recognise ${label}: ${out.unresolved.join(', ')}`);
    } else {
      blocked.push(`${label} "${values.join(', ')}"`);
    }
  }
  return { ids, notes, blocked };
}

export function mapForagerResultToLead(item: any): NormalizedLead | null {
  const person = item?.person;
  if (!person || typeof person !== 'object') return null;
  const org = item?.organization && typeof item.organization === 'object' ? item.organization : {};

  const first = toSmartTitleCase(asCleanString(person.first_name));
  const last = toSmartTitleCase(asCleanString(person.last_name));
  const fullName = toSmartTitleCase(asCleanString(person.full_name)) || [first, last].filter(Boolean).join(' ');
  if (!fullName) return null;

  const slug = asCleanString(person.linkedin_info?.public_identifier);
  const linkedin =
    normalizeExternalUrl(person.linkedin_info?.public_profile_url) ||
    (slug ? `https://www.linkedin.com/in/${slug}` : undefined);
  const website = normalizeExternalUrl(org.website) || null;
  const domain = extractDomainFromUrlOrEmail(org.domain || org.website);
  const location = asCleanString(person.location?.name) || '';
  const employees = typeof org.employees_amount === 'number' ? org.employees_amount : null;
  const founded = Number(String(org.founded_date || '').slice(0, 4));
  const personId = person.id != null ? String(person.id) : null;

  return {
    provider_person_id: personId,
    reveal_handle: personId,
    first_name: first,
    last_name: last,
    full_name: fullName,
    email: '',
    phone: null,
    title: asCleanString(item.role_title) || '',
    headline: asCleanString(person.headline) || null,
    company: asCleanString(org.name) || '',
    domain: domain || '',
    website,
    location,
    company_location: asCleanString(org.location?.name) || null,
    industry: asCleanString(person.linkedin_info?.industry?.name) || '',
    company_size: asCleanString(org.employees_range) || (employees != null ? String(employees) : null),
    employee_count: employees,
    annual_revenue: org.finance_info?.revenue ? `$${Number(org.finance_info.revenue).toLocaleString('en-US')}` : null,
    founded_year: Number.isFinite(founded) && founded > 1700 ? founded : null,
    linkedin_url: linkedin,
    company_linkedin_url: normalizeExternalUrl(org.linkedin_info?.public_profile_url) || null,
    source_provider: 'forager',
    record_kind: 'person',
    preview_only: true,
    is_obfuscated_contact: true,
    access_tier: 'forager_preview',
    // Search results don't say whether an email or phone exists.
  };
}

export function createForagerLeadGenProvider(
  fetchImpl: FetchLike = fetch,
  accountId: () => string = resolveForagerAccountId
): LeadGenProvider {
  return {
    id: 'forager',
    async searchLeads(filters: LeadGenFilters, apiKey: string): Promise<ProviderSearchResult> {
      if (!apiKey) return { leads: [], rawStatus: 401, error: 'Missing FORAGER_API_KEY' };
      const account = accountId();
      if (!account) return { leads: [], rawStatus: 401, error: 'Missing FORAGER_ACCOUNT_ID' };
      const client = { fetchImpl, apiKey, accountId: account };
      const canonical = sanitizeIcpFilters(filters);
      const leads: NormalizedLead[] = [];
      let billableSearches = 0;
      let notes: string[] = [];
      const note = () => notes.join(' ') || undefined;

      try {
        const resolved = await resolveForagerIds(client, canonical);
        notes = resolved.notes;
        if (resolved.blocked.length) {
          return {
            leads: [],
            rawStatus: 400,
            error: `Forager did not recognise ${resolved.blocked.join(' or ')}, so it was not searched`,
          };
        }
        const body = toForagerSearchBody(canonical, resolved.ids);
        if (Object.keys(body).every((k) => k === 'role_is_current')) {
          return { leads: [], rawStatus: 400, error: 'Forager needs at least one filter (job title, location, keyword, company…)' };
        }

        const path = `/api/${account}/datastorage/person_role_search/`;
        const wanted = Math.min(Math.max(1, canonical.limit), FORAGER_PAGE_SIZE * FORAGER_MAX_PAGES);
        const pages = Math.ceil(wanted / FORAGER_PAGE_SIZE);
        const firstPage = (Math.max(1, canonical.page ?? 1) - 1) * pages;
        const seen = new Set<string>();

        for (let page = firstPage; page < firstPage + pages && leads.length < wanted; page++) {
          const { res, payload } = await call(client, 'POST', path, { ...body, page });
          if (!res.ok) {
            return {
              leads,
              rawStatus: res.status,
              rateLimited: res.status === 429,
              quotaExceeded: res.status === 402,
              error: foragerError(res.status),
              adaptationNote: note(),
              billableSearches,
            };
          }
          const results: any[] = Array.isArray(payload?.search_results) ? payload.search_results : [];
          // Forager bills a page that returns people.
          if (results.length) billableSearches += 1;
          for (const item of results) {
            const lead = mapForagerResultToLead(item);
            if (!lead || seen.has(lead.provider_person_id || lead.full_name)) continue;
            seen.add(lead.provider_person_id || lead.full_name);
            leads.push(lead);
            if (leads.length >= wanted) break;
          }
          if (results.length < FORAGER_PAGE_SIZE) break;
        }

        let totalAvailable: number | null = null;
        if (leads.length > 0) {
          const totals = await call(client, 'POST', `${path}totals/`, body).catch(() => null);
          if (totals?.res.ok) totalAvailable = readProviderTotal(totals.payload?.total_persons);
        }
        return { leads, rawStatus: 200, adaptationNote: note(), totalAvailable, billableSearches };
      } catch (err: any) {
        const status = Number(err?.status || 0);
        return {
          leads,
          rawStatus: status,
          rateLimited: status === 429,
          quotaExceeded: status === 402,
          error: err?.message || 'Forager discovery request failed',
          adaptationNote: note(),
          billableSearches,
        };
      }
    },
  };
}

export const foragerLeadGenProvider = createForagerLeadGenProvider();

function linkedinSlug(url?: string | null): string {
  return String(url || '').match(/linkedin\.com\/in\/([^/?#]+)/i)?.[1] || '';
}

function firstEmail(emails: unknown): string {
  for (const e of Array.isArray(emails) ? emails : []) {
    const value = typeof e === 'string' ? e : (e as any)?.email;
    if (typeof value === 'string' && value.includes('@') && !value.includes('*')) return value.trim().toLowerCase();
  }
  return '';
}

export interface ForagerRevealResult {
  email: string;
  phone: string;
  /** Forager's own credits used. */
  credits: number;
  error?: string;
  /** Set when the rest of the batch shouldn't call Forager either. */
  stop?: boolean;
}

/** Looks up a work email and/or phone for one person Forager's search returned. */
export async function revealForagerContact(params: {
  lead: NormalizedLead;
  wantEmail: boolean;
  wantPhone: boolean;
  apiKey: string;
  accountId: string;
  fetchFn?: FetchLike;
  /** Set to 0 in tests to skip the real waits. */
  pollDelayMs?: number;
  /** When to stop waiting for an email. Shared by every lookup of one request. */
  deadline?: number;
}): Promise<ForagerRevealResult> {
  const { lead, wantEmail, wantPhone, apiKey, accountId, fetchFn = fetch, pollDelayMs } = params;
  const deadline = params.deadline ?? Date.now() + FORAGER_EMAIL_WAIT_MS;
  const sleep = (ms: number) =>
    pollDelayMs === 0 ? Promise.resolve() : new Promise<void>((r) => setTimeout(r, pollDelayMs ?? ms));
  const client = { fetchImpl: fetchFn, apiKey, accountId };
  const out: ForagerRevealResult = { email: '', phone: '', credits: 0 };
  const slug = linkedinSlug(lead.linkedin_url);
  const personId = lead.source_provider === 'forager' ? Number(lead.reveal_handle || lead.provider_person_id) : NaN;
  const fail = (status: number) => {
    out.error = foragerError(status);
    out.stop = status === 401 || status === 402 || status === 403 || status === 429;
  };

  if (wantEmail) {
    const who = slug
      ? { linkedin_public_identifier: slug }
      : lead.first_name && lead.last_name && lead.domain
        ? { first_name: lead.first_name, last_name: lead.last_name, domain: lead.domain }
        : null;
    if (!who) {
      out.error = 'Forager needs a LinkedIn profile or a name and company domain';
    } else {
      const path = `/api/v2/${accountId}/datastorage/person_contacts_lookup/work_emails/`;
      let { res, payload } = await call(client, 'POST', path, who);
      if (res.status === 429) {
        await sleep(retryAfterMs(res));
        ({ res, payload } = await call(client, 'POST', path, who));
      }
      if (!res.ok) {
        fail(res.status);
      } else {
        const jobId = asCleanString(payload?.job_id) || asCleanString(payload?.id);
        const done = () => payload?.status === 'completed' || payload?.status === 'failed';
        let wait = retryAfterMs(res);
        let waited = 0;
        let refused = 0;
        // The status path is built here, so the key is only ever sent to Forager.
        for (let polls = 0; jobId && !done(); polls++) {
          if (polls >= MIN_POLLS && (waited >= FORAGER_EMAIL_WAIT_MS || Date.now() + wait > deadline)) break;
          await sleep(wait);
          waited += wait;
          // A busy or slow answer to a status check says nothing about the lookup: ask again.
          const next = await call(client, 'GET', `${path}${encodeURIComponent(jobId)}/`).catch(() => null);
          if (next?.res.ok) payload = next.payload;
          else if (next && next.res.status !== 429 && next.res.status < 500) {
            refused = next.res.status;
            break;
          }
          wait = next ? retryAfterMs(next.res) : POLL_MS;
        }
        if (refused) fail(refused);
        else if (payload?.status === 'failed') out.error = 'Forager could not look up this email';
        else if (!done()) out.error = 'Forager is still looking for this email. Try again in a minute.';
        else {
          out.email = firstEmail(payload?.emails);
          if (out.email) out.credits += 5;
        }
      }
    }
  }

  if (wantPhone && !out.stop) {
    const who = Number.isInteger(personId) && personId > 0 ? { person_id: personId } : slug ? { linkedin_public_identifier: slug } : null;
    if (!who) {
      out.error = out.error || 'Forager needs a LinkedIn profile to look up a phone';
    } else {
      const { res, payload } = await call(
        client,
        'POST',
        `/api/${accountId}/datastorage/person_contacts_lookup/phone_numbers/`,
        who
      );
      if (!res.ok) fail(res.status);
      else {
        out.phone = asCleanString(Array.isArray(payload) ? payload[0]?.phone_number : undefined) || '';
        if (out.phone) out.credits += 15;
      }
    }
  }
  return out;
}
