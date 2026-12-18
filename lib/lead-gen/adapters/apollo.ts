import { sanitizeIcpFilters, toApolloSearchPayload } from '@/lib/lead-gen/filter-resolver';
import { asCleanString, extractDomainFromUrlOrEmail, normalizeExternalUrl } from '@/lib/lead-gen/taxonomy';
import type {
  LeadAvailabilityFlags,
  LeadEmailEntry,
  LeadExperienceEntry,
  LeadGenFilters,
  LeadGenProvider,
  LeadPhoneEntry,
  NormalizedLead,
  ProviderSearchResult,
} from '@/lib/lead-gen/types';
import { readProviderTotal } from '@/lib/lead-gen/types';

const APOLLO_OBJECT_ID_RE = /^[a-f0-9]{24}$/i;

export function buildApolloMatchPayload(
  lead: Pick<
    NormalizedLead,
    | 'id'
    | 'provider_person_id'
    | 'source_provider'
    | 'first_name'
    | 'last_name'
    | 'full_name'
    | 'email'
    | 'domain'
    | 'company'
    | 'linkedin_url'
    | 'raw_payload'
    | 'raw_metadata'
  >,
  opts: { needEmail: boolean; needPhone: boolean }
): Record<string, any> {
  const payload: Record<string, any> = {
    reveal_personal_emails: opts.needEmail,
    reveal_phone_number: opts.needPhone,
  };

  // Strict Apollo ID guard: NEVER pass PDL or Hunter IDs (e.g. PZdHcZRbKOPdO0f3scIw_0000) to Apollo
  const isApolloSource = (lead.source_provider || '').toLowerCase() === 'apollo';
  const candidateApolloId = asCleanString(
    lead.provider_person_id || lead.raw_metadata?.apollo_id || (isApolloSource ? lead.raw_payload?.id : undefined)
  );
  if (isApolloSource && candidateApolloId && APOLLO_OBJECT_ID_RE.test(candidateApolloId)) {
    payload.id = candidateApolloId;
  }

  if (lead.first_name) payload.first_name = lead.first_name;
  if (lead.last_name && !lead.last_name.includes('*')) payload.last_name = lead.last_name;
  if (lead.full_name && !lead.full_name.includes('*')) payload.name = lead.full_name;
  if (lead.email && lead.email.includes('@') && !lead.email.startsWith('preview+')) {
    payload.email = lead.email;
  }
  if (lead.domain) payload.domain = lead.domain;
  if (lead.company) payload.organization_name = lead.company;
  if (lead.linkedin_url) payload.linkedin_url = lead.linkedin_url;

  if (opts.needPhone) {
    payload.poll_only = true;
  }

  return payload;
}

export function extractApolloPhones(p: Record<string, any>): {
  phoneNumbers: LeadPhoneEntry[];
  primaryPhone: string | null;
  companyPhone: string | null;
} {
  const phoneNumbers: LeadPhoneEntry[] = [];
  if (Array.isArray(p?.phone_numbers)) {
    for (const item of p.phone_numbers) {
      const num = asCleanString(item?.sanitized_number) || asCleanString(item?.raw_number);
      if (!num) continue;
      if (!phoneNumbers.some((x) => x.number === num)) {
        phoneNumbers.push({
          number: num,
          type: asCleanString(item?.type),
          status: asCleanString(item?.status),
        });
      }
    }
  }
  const directSanitized = asCleanString(p?.sanitized_phone);
  if (directSanitized && !phoneNumbers.some((x) => x.number === directSanitized)) {
    phoneNumbers.push({ number: directSanitized, type: 'direct' });
  }

  const org = (p?.organization || {}) as Record<string, any>;
  const companyPhone = asCleanString(org?.sanitized_phone) || asCleanString(org?.phone) || null;
  const primaryPhone = phoneNumbers[0]?.number || null;

  return { phoneNumbers, primaryPhone, companyPhone };
}

export async function pollApolloPhoneResult(params: {
  requestId: string;
  apiKey: string;
  fetchFn?: typeof fetch;
  maxPolls?: number;
  pollDelayMs?: number;
}): Promise<{
  status: 'completed' | 'pending' | 'error';
  phone: string | null;
  phoneNumbers: LeadPhoneEntry[];
  companyPhone: string | null;
  rawPerson?: Record<string, any> | null;
  error?: string;
}> {
  const { requestId, apiKey, fetchFn = fetch, maxPolls = 3, pollDelayMs = 2000 } = params;
  const cleanId = requestId.trim();
  if (!cleanId) {
    return { status: 'error', phone: null, phoneNumbers: [], companyPhone: null, error: 'Missing requestId' };
  }

  for (let attempt = 0; attempt < Math.max(1, maxPolls); attempt += 1) {
    if (attempt > 0 && pollDelayMs > 0) {
      await new Promise((r) => setTimeout(r, pollDelayMs));
    }

    try {
      const res = await fetchFn(
        `https://api.apollo.io/api/v1/webhook_result/${encodeURIComponent(cleanId)}`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
          },
          signal: AbortSignal.timeout(10_000),
        }
      );

      if (res.status === 404 || res.status === 202) {
        continue;
      }

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          status: 'error',
          phone: null,
          phoneNumbers: [],
          companyPhone: null,
          error: json?.error || json?.message || `Apollo poll HTTP ${res.status}`,
        };
      }

      const pollPerson =
        json?.person ||
        (Array.isArray(json?.people) ? json.people[0] : null) ||
        (Array.isArray(json?.matches) ? json.matches[0] : null) ||
        (Array.isArray(json?.data?.people) ? json.data.people[0] : null) ||
        (json?.phone_numbers ? json : null);

      if (pollPerson) {
        const extracted = extractApolloPhones(pollPerson);
        if (extracted.primaryPhone || extracted.companyPhone) {
          return {
            status: 'completed',
            phone: extracted.primaryPhone,
            phoneNumbers: extracted.phoneNumbers,
            companyPhone: extracted.companyPhone,
            rawPerson: pollPerson,
          };
        }
      }

      const enrStatus = String(json?.phone_enrichment?.status || json?.status || '').toLowerCase();
      if (enrStatus === 'completed' || enrStatus === 'failed' || enrStatus === 'no_data') {
        return {
          status: 'completed',
          phone: null,
          phoneNumbers: [],
          companyPhone: null,
          rawPerson: pollPerson || null,
        };
      }
    } catch (err: any) {
      if (attempt === maxPolls - 1) {
        return {
          status: 'error',
          phone: null,
          phoneNumbers: [],
          companyPhone: null,
          error: err?.message || 'Apollo phone poll failed',
        };
      }
    }
  }

  return { status: 'pending', phone: null, phoneNumbers: [], companyPhone: null };
}

export function mapApolloPersonToLead(
  p: Record<string, any>,
  fallbackIndustry = '',
  isEnriched = false
): NormalizedLead | null {
  const rawEmail = typeof p?.email === 'string' ? p.email.trim().toLowerCase() : '';
  const isLockedEmail = !rawEmail || rawEmail.includes('email_not_unlocked');
  const email = isLockedEmail ? '' : rawEmail;
  const { phoneNumbers, primaryPhone, companyPhone } = extractApolloPhones(p);

  const allEmails: LeadEmailEntry[] = [];
  if (email) {
    allEmails.push({
      address: email,
      type: 'work',
      status: asCleanString(p?.email_status),
    });
  }
  if (Array.isArray(p?.personal_emails)) {
    for (const pe of p.personal_emails) {
      const addr = asCleanString(pe)?.toLowerCase();
      if (addr && addr.includes('@') && !allEmails.some((e) => e.address === addr)) {
        allEmails.push({ address: addr, type: 'personal' });
      }
    }
  }

  const first = String(p?.first_name || '').trim();
  const last = String(p?.last_name || p?.last_name_obfuscated || '').trim();
  const full = String(p?.name || `${first} ${last}`).trim();
  const org = (p?.organization || {}) as Record<string, any>;
  const company = String(org?.name || '').trim();
  const website = normalizeExternalUrl(org?.website_url) || null;
  const domain = extractDomainFromUrlOrEmail(org?.primary_domain || website, email);
  const linkedinUrl = normalizeExternalUrl(p?.linkedin_url);

  if (!full && !email && !linkedinUrl) return null;

  const city = asCleanString(p?.city) || null;
  const state = asCleanString(p?.state) || null;
  const country = asCleanString(p?.country) || null;
  const location = [city, state, country].filter(Boolean).join(', ');
  const employeeCount =
    typeof org?.estimated_num_employees === 'number' && Number.isFinite(org.estimated_num_employees)
      ? org.estimated_num_employees
      : null;
  const foundedYear =
    typeof org?.founded_year === 'number' && Number.isFinite(org.founded_year) ? org.founded_year : null;

  const experience: LeadExperienceEntry[] = Array.isArray(p?.employment_history)
    ? p.employment_history.slice(0, 6).map((eh: any) => ({
        title: asCleanString(eh?.title),
        company: asCleanString(eh?.organization_name),
        start_date: asCleanString(eh?.start_date),
        end_date: asCleanString(eh?.end_date),
        is_primary: Boolean(eh?.current),
      }))
    : [];

  const availability: LeadAvailabilityFlags = {
    has_email: Boolean(p?.has_email || !isLockedEmail),
    has_direct_phone: Boolean(p?.has_direct_phone === 'Yes' || p?.has_direct_phone === true || primaryPhone),
    has_city: Boolean(p?.has_city || city),
    has_state: Boolean(p?.has_state || state),
    has_country: Boolean(p?.has_country || country),
    has_industry: Boolean(org?.has_industry || org?.industry),
    has_employee_count: Boolean(org?.has_employee_count || employeeCount != null),
    has_revenue: Boolean(org?.has_revenue || org?.annual_revenue_printed || org?.organization_revenue_printed),
    has_phone: Boolean(org?.has_phone || companyPhone),
    last_refreshed_at: typeof p?.last_refreshed_at === 'string' ? p.last_refreshed_at : null,
  };

  const hasUnlockedContact = Boolean(!isLockedEmail || primaryPhone);
  const enrichedFlag = Boolean(isEnriched && hasUnlockedContact) || Boolean(!isLockedEmail || primaryPhone);
  const providerPersonId = typeof p?.id === 'string' && APOLLO_OBJECT_ID_RE.test(p.id) ? p.id : null;

  return {
    provider_person_id: providerPersonId,
    first_name: first,
    last_name: last,
    full_name: full || email || 'Unknown',
    email,
    email_status: typeof p?.email_status === 'string' ? p.email_status : null,
    all_emails: allEmails.length > 0 ? allEmails : undefined,
    phone: primaryPhone,
    phone_numbers: phoneNumbers.length > 0 ? phoneNumbers : undefined,
    all_phones: phoneNumbers.length > 0 ? phoneNumbers : undefined,
    phone_status: primaryPhone ? 'revealed' : availability.has_direct_phone ? 'available' : null,
    company_phone: companyPhone,
    title: String(p?.title || '').trim(),
    headline: typeof p?.headline === 'string' ? p.headline : null,
    summary: asCleanString(org?.short_description) || asCleanString(p?.headline) || null,
    seniority: typeof p?.seniority === 'string' ? p.seniority : null,
    department: Array.isArray(p?.departments) && p.departments[0] ? String(p.departments[0]) : null,
    company,
    domain,
    website,
    location,
    city,
    state,
    country,
    industry: String(org?.industry || fallbackIndustry).trim(),
    company_size: employeeCount != null ? String(employeeCount) : null,
    employee_count: employeeCount,
    annual_revenue:
      asCleanString(org?.annual_revenue_printed) ||
      asCleanString(org?.organization_revenue_printed) ||
      null,
    founded_year: foundedYear,
    experience: experience.length > 0 ? experience : undefined,
    keywords: Array.isArray(org?.keywords) ? org.keywords.slice(0, 15).map(String) : undefined,
    technologies: Array.isArray(org?.technology_names)
      ? org.technology_names.slice(0, 20).map(String)
      : undefined,
    funding_stage: asCleanString(org?.latest_funding_stage) || null,
    linkedin_url: linkedinUrl,
    company_linkedin_url: normalizeExternalUrl(org?.linkedin_url) || null,
    twitter_url: normalizeExternalUrl(p?.twitter_url) || null,
    company_twitter_url: normalizeExternalUrl(org?.twitter_url) || null,
    facebook_url: normalizeExternalUrl(p?.facebook_url) || normalizeExternalUrl(org?.facebook_url) || null,
    source_provider: 'apollo',
    record_kind: 'person',
    preview_only: isLockedEmail && !primaryPhone,
    enriched: enrichedFlag,
    enriched_by: enrichedFlag ? 'apollo' : null,
    access_tier: enrichedFlag ? 'enriched' : 'apollo_preview',
    has_email_available: availability.has_email,
    has_phone_available: availability.has_direct_phone,
    last_refreshed_at: availability.last_refreshed_at,
    enriched_at: enrichedFlag ? new Date().toISOString() : null,
    availability,
    raw_metadata: {
      apollo_id: providerPersonId,
      availability,
    },
    raw_payload: p,
  };
}

export const apolloLeadGenProvider: LeadGenProvider = {
  id: 'apollo',

  async searchLeads(filters: LeadGenFilters, apiKey: string): Promise<ProviderSearchResult> {
    if (!apiKey) {
      return { leads: [], rawStatus: 401, error: 'Missing APOLLO_API_KEY' };
    }

    const canonical = sanitizeIcpFilters(filters);
    const body = toApolloSearchPayload(canonical);

    try {
      const res = await fetch('https://api.apollo.io/api/v1/mixed_people/api_search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache',
          'x-api-key': apiKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });

      if (res.status === 429) {
        return { leads: [], rawStatus: 429, rateLimited: true, error: 'Apollo rate limit (429)' };
      }
      if (res.status === 402 || res.status === 403) {
        return {
          leads: [],
          rawStatus: res.status,
          quotaExceeded: res.status === 402,
          error: `Apollo quota/auth error (${res.status})`,
        };
      }

      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          leads: [],
          rawStatus: res.status,
          error: payload?.error || payload?.message || `Apollo HTTP ${res.status}`,
        };
      }

      const people: any[] = Array.isArray(payload?.people) ? payload.people : [];
      const fallbackIndustry = canonical.industries?.[0] || '';
      const leads: NormalizedLead[] = [];

      for (const p of people) {
        const mapped = mapApolloPersonToLead(p, fallbackIndustry, false);
        if (mapped) leads.push(mapped);
      }

      return { leads, rawStatus: res.status, totalAvailable: readProviderTotal(payload?.total_entries ?? payload?.pagination?.total_entries) };
    } catch (err: any) {
      return {
        leads: [],
        rawStatus: 0,
        error: err?.message || 'Apollo discovery request failed',
      };
    }
  },
};
