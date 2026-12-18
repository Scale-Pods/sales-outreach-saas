import { sanitizeIcpFilters, toPdlSqlQuery } from '@/lib/lead-gen/filter-resolver';
import {
  asCleanString,
  extractDomainFromUrlOrEmail,
  normalizeExternalUrl,
  toSmartTitleCase,
} from '@/lib/lead-gen/taxonomy';
import type {
  LeadEducationEntry,
  LeadEmailEntry,
  LeadExperienceEntry,
  LeadGenFilters,
  LeadGenProvider,
  LeadPhoneEntry,
  NormalizedLead,
  ProviderSearchResult,
} from '@/lib/lead-gen/types';
import { readProviderTotal } from '@/lib/lead-gen/types';

export function mapPdlRecordToLead(
  r: Record<string, any>,
  fallbackIndustry = '',
  isEnriched = false
): NormalizedLead | null {
  if (!r || typeof r !== 'object') return null;

  const isObfuscatedContact =
    typeof r?.work_email === 'boolean' ||
    typeof r?.mobile_phone === 'boolean' ||
    typeof r?.location_name === 'boolean' ||
    typeof r?.personal_emails === 'boolean' ||
    typeof r?.phone_numbers === 'boolean';

  // Collect ALL real string emails returned (NEVER hide paid PDL email data regardless of revealMode)
  const allEmails: LeadEmailEntry[] = [];
  const pushEmail = (val: unknown, type?: string) => {
    const s = asCleanString(val)?.toLowerCase();
    if (s && s.includes('@') && !allEmails.some((e) => e.address === s)) {
      allEmails.push({ address: s, type, status: 'verified' });
    }
  };

  pushEmail(r?.work_email, 'work');
  if (Array.isArray(r?.emails)) {
    for (const item of r.emails) {
      if (typeof item === 'string') pushEmail(item, 'other');
      else if (item && typeof item === 'object') pushEmail(item.address, asCleanString(item.type) || 'work');
    }
  }
  pushEmail(r?.recommended_personal_email, 'personal');
  if (Array.isArray(r?.personal_emails)) {
    for (const item of r.personal_emails) {
      if (typeof item === 'string') pushEmail(item, 'personal');
      else if (item && typeof item === 'object') pushEmail(item.address, 'personal');
    }
  }

  const email = allEmails[0]?.address || '';
  const hasEmailFlag = Boolean(
    email || r?.work_email === true || r?.emails === true || r?.personal_emails === true
  );

  // Collect ALL real phone strings returned (NEVER hide paid PDL phones regardless of revealMode)
  const phoneEntries: LeadPhoneEntry[] = [];
  const pushPhone = (val: unknown, type?: string) => {
    const s = asCleanString(val);
    if (s && !phoneEntries.some((x) => x.number === s)) {
      phoneEntries.push({ number: s, type });
    }
  };
  pushPhone(r?.mobile_phone, 'mobile');
  if (Array.isArray(r?.phone_numbers)) {
    for (const p of r.phone_numbers) {
      if (typeof p === 'string') pushPhone(p, 'direct');
      else if (p && typeof p === 'object') pushPhone(p.number, asCleanString(p.type) || 'direct');
    }
  }
  const rawPhone = phoneEntries[0]?.number || '';
  const hasPhoneFlag = Boolean(rawPhone || r?.mobile_phone === true || r?.phone_numbers === true);

  const first = toSmartTitleCase(asCleanString(r?.first_name));
  const last = toSmartTitleCase(asCleanString(r?.last_name));
  const rawFull = asCleanString(r?.full_name);
  const full = toSmartTitleCase(rawFull || `${first} ${last}`.trim()) || email || '';

  const linkedinUrl = normalizeExternalUrl(r?.linkedin_url);
  if (!full && !email && !linkedinUrl) return null;

  const website = normalizeExternalUrl(r?.job_company_website) || null;
  const domain = extractDomainFromUrlOrEmail(website || r?.job_company_website, email);

  const city = toSmartTitleCase(
    asCleanString(r?.location_locality) || asCleanString(r?.job_company_location_locality)
  );
  const state = toSmartTitleCase(
    asCleanString(r?.location_region) || asCleanString(r?.job_company_location_region)
  );
  const country = toSmartTitleCase(
    asCleanString(r?.location_country) || asCleanString(r?.job_company_location_country)
  );

  const personLocation =
    toSmartTitleCase(asCleanString(r?.location_name)) ||
    [
      toSmartTitleCase(asCleanString(r?.location_locality)),
      toSmartTitleCase(asCleanString(r?.location_region)),
      toSmartTitleCase(asCleanString(r?.location_country)),
    ]
      .filter(Boolean)
      .join(', ');
  const companyLocation =
    toSmartTitleCase(asCleanString(r?.job_company_location_name)) ||
    [
      toSmartTitleCase(asCleanString(r?.job_company_location_locality)),
      toSmartTitleCase(asCleanString(r?.job_company_location_region)),
      toSmartTitleCase(asCleanString(r?.job_company_location_country)),
    ]
      .filter(Boolean)
      .join(', ');
  const location = personLocation || companyLocation || '';

  const rawTitle = asCleanString(r?.job_title);
  const title = rawTitle ? toSmartTitleCase(rawTitle) : '';
  const company = toSmartTitleCase(asCleanString(r?.job_company_name)) || domain || '';

  const industryRaw =
    asCleanString(r?.job_company_industry_v2) ||
    asCleanString(r?.job_company_industry) ||
    asCleanString(r?.industry) ||
    asCleanString(fallbackIndustry) ||
    '';
  const industry = industryRaw ? toSmartTitleCase(industryRaw) : '';

  const seniority =
    Array.isArray(r?.job_title_levels) && asCleanString(r.job_title_levels[0])
      ? asCleanString(r.job_title_levels[0])!
      : null;
  const department = asCleanString(r?.job_title_class) || asCleanString(r?.job_title_role) || null;
  const foundedYear =
    typeof r?.job_company_founded === 'number' && Number.isFinite(r.job_company_founded)
      ? r.job_company_founded
      : null;

  const experience: LeadExperienceEntry[] = Array.isArray(r?.experience)
    ? r.experience
        .slice(0, 6)
        .map((exp: any) => ({
          title: toSmartTitleCase(asCleanString(exp?.title?.name ?? exp?.title)) || undefined,
          company: toSmartTitleCase(asCleanString(exp?.company?.name ?? exp?.company)) || undefined,
          start_date: asCleanString(exp?.start_date),
          end_date: asCleanString(exp?.end_date),
          is_primary: Boolean(exp?.is_primary),
        }))
        .filter((e: LeadExperienceEntry) => Boolean(e.title || e.company))
    : [];

  const education: LeadEducationEntry[] = Array.isArray(r?.education)
    ? r.education
        .slice(0, 4)
        .map((ed: any) => ({
          school: toSmartTitleCase(asCleanString(ed?.school?.name ?? ed?.school)) || undefined,
          degrees: Array.isArray(ed?.degrees)
            ? ed.degrees.map((d: any) => toSmartTitleCase(asCleanString(d))).filter(Boolean)
            : undefined,
          majors: Array.isArray(ed?.majors)
            ? ed.majors.map((m: any) => toSmartTitleCase(asCleanString(m))).filter(Boolean)
            : undefined,
          end_date: asCleanString(ed?.end_date),
        }))
        .filter((e: LeadEducationEntry) => Boolean(e.school || e.degrees?.length))
    : [];

  const skills = Array.isArray(r?.skills)
    ? r.skills
        .map((s: any) => asCleanString(s))
        .filter((s: string | undefined): s is string => Boolean(s))
        .slice(0, 15)
    : undefined;

  const languages = Array.isArray(r?.languages)
    ? r.languages
        .map((l: any) => toSmartTitleCase(asCleanString(typeof l === 'string' ? l : l?.name)))
        .filter(Boolean)
        .slice(0, 10)
    : undefined;

  const hasUnlockedContact = Boolean(email || rawPhone);
  const accessTier =
    isEnriched && hasUnlockedContact
      ? 'enriched'
      : hasUnlockedContact
      ? 'pdl_unlocked'
      : 'pdl_starter_masked';

  return {
    provider_person_id: asCleanString(r?.id) || null,
    first_name: first,
    last_name: last,
    full_name: full || 'Unknown',
    email,
    email_status: email ? 'verified' : null,
    all_emails: allEmails.length > 0 ? allEmails : undefined,
    phone: rawPhone || null,
    phone_numbers: phoneEntries.length > 0 ? phoneEntries : undefined,
    all_phones: phoneEntries.length > 0 ? phoneEntries : undefined,
    phone_status: rawPhone ? 'revealed' : hasPhoneFlag ? 'available' : null,
    title,
    headline: asCleanString(r?.headline) || asCleanString(r?.summary) || null,
    summary: asCleanString(r?.summary) || asCleanString(r?.headline) || null,
    seniority,
    department,
    company,
    domain,
    website,
    location,
    company_location: companyLocation || null,
    city: city || null,
    state: state || null,
    country: country || null,
    industry,
    company_size: asCleanString(r?.job_company_size) || null,
    founded_year: foundedYear,
    inferred_years_experience:
      typeof r?.inferred_years_experience === 'number' ? r.inferred_years_experience : null,
    inferred_salary: asCleanString(r?.inferred_salary) || null,
    experience: experience.length > 0 ? experience : undefined,
    education: education.length > 0 ? education : undefined,
    skills: skills?.length ? skills : undefined,
    languages: languages?.length ? languages : undefined,
    linkedin_url: linkedinUrl,
    company_linkedin_url: normalizeExternalUrl(r?.job_company_linkedin_url) || null,
    twitter_url: normalizeExternalUrl(r?.twitter_url) || null,
    company_twitter_url: normalizeExternalUrl(r?.job_company_twitter_url) || null,
    facebook_url: normalizeExternalUrl(r?.facebook_url) || null,
    github_url: normalizeExternalUrl(r?.github_url) || null,
    source_provider: 'pdl',
    record_kind: 'person',
    preview_only: !email && !rawPhone,
    enriched: hasUnlockedContact,
    enriched_by: hasUnlockedContact ? 'pdl' : null,
    enriched_at: hasUnlockedContact ? new Date().toISOString() : null,
    access_tier: accessTier,
    is_obfuscated_contact: isObfuscatedContact,
    has_email_available: hasEmailFlag,
    has_phone_available: hasPhoneFlag,
    availability: {
      has_email: hasEmailFlag,
      has_direct_phone: hasPhoneFlag,
      has_city: Boolean(city || r?.location_locality === true),
      has_state: Boolean(state || r?.location_region === true),
      has_country: Boolean(country || r?.location_country === true),
      has_industry: Boolean(industry),
      has_employee_count: Boolean(r?.job_company_size),
    },
    raw_metadata: {
      pdl_id: asCleanString(r?.id) || null,
      is_obfuscated_contact: isObfuscatedContact,
      access_tier: accessTier,
      company_founded_year: foundedYear,
    },
    raw_payload: r,
  };
}

export const pdlLeadGenProvider: LeadGenProvider = {
  id: 'pdl',

  async searchLeads(filters: LeadGenFilters, apiKey: string): Promise<ProviderSearchResult> {
    if (!apiKey) {
      return { leads: [], rawStatus: 401, error: 'Missing PEOPLE_DATALAB_API_KEY' };
    }

    const canonical = sanitizeIcpFilters(filters);
    const sql = toPdlSqlQuery(canonical);

    try {
      const res = await fetch('https://api.peopledatalabs.com/v5/person/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Api-Key': apiKey,
        },
        body: JSON.stringify({
          size: Math.min(Math.max(1, canonical.limit), 50),
          sql,
          ...(canonical.pdlScrollToken ? { scroll_token: canonical.pdlScrollToken } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });

      if (res.status === 429) {
        return { leads: [], rawStatus: 429, rateLimited: true, error: 'PDL rate limit (429)' };
      }
      if (res.status === 402 || res.status === 403) {
        return {
          leads: [],
          rawStatus: res.status,
          quotaExceeded: res.status === 402,
          error: `PDL quota/auth error (${res.status})`,
        };
      }

      // PDL answers 404 when no matching people are left (no credits used).
      if (res.status === 404) {
        return { leads: [], rawStatus: 404, nextCursor: null };
      }

      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          leads: [],
          rawStatus: res.status,
          error: payload?.error?.message || `PDL HTTP ${res.status}`,
        };
      }

      const records: any[] = Array.isArray(payload?.data) ? payload.data : [];
      const fallbackIndustry = canonical.industries?.[0] || '';
      const leads: NormalizedLead[] = [];

      for (const r of records) {
        const mapped = mapPdlRecordToLead(r, fallbackIndustry, false);
        if (mapped) leads.push(mapped);
      }

      const nextCursor =
        typeof payload?.scroll_token === 'string' && payload.scroll_token && records.length > 0
          ? payload.scroll_token
          : null;
      return { leads, rawStatus: res.status, nextCursor, totalAvailable: readProviderTotal(payload?.total) };
    } catch (err: any) {
      return {
        leads: [],
        rawStatus: 0,
        error: err?.message || 'PDL discovery request failed',
      };
    }
  },
};
