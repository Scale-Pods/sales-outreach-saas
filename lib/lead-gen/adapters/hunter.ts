import {
  mapSenioritiesToHunter,
  sanitizeIcpFilters,
  toHunterDiscoverPayload,
  toHunterMultiDomainPayload,
} from '@/lib/lead-gen/filter-resolver';
import {
  getHunterIndustriesTaxonomy,
  mapTitlesAndDeptsToHunterDepartments,
  resolveHunterIndustriesSync,
} from '@/lib/lead-gen/hunter-taxonomy';
import { asCleanString, normalizeExternalUrl, toSmartTitleCase } from '@/lib/lead-gen/taxonomy';
import { parseFundingStages, toHunterFundingSeries } from '@/lib/lead-gen/revenue-funding';
import type {
  CanonicalIcpFilters,
  LeadGenFilters,
  LeadGenProvider,
  LeadSourceEntry,
  NormalizedLead,
  ProviderSearchResult,
} from '@/lib/lead-gen/types';

function extractHunterSources(rawSources: unknown): LeadSourceEntry[] | undefined {
  if (!Array.isArray(rawSources)) return undefined;
  const list = rawSources
    .slice(0, 5)
    .map((s: any) => ({
      domain: asCleanString(s?.domain),
      uri: asCleanString(s?.uri),
      extracted_on: asCleanString(s?.extracted_on),
    }))
    .filter((s: LeadSourceEntry) => Boolean(s.domain || s.uri));
  return list.length > 0 ? list : undefined;
}

export function mapHunterDomainContactToLead(params: {
  item: Record<string, any>;
  baseLead?: Partial<NormalizedLead>;
  companyName?: string;
  domain: string;
  location?: string;
  country?: string | null;
  industry?: string;
  companySize?: string | null;
  companyEmailCounts?: { personal?: number; generic?: number; total?: number } | null;
  discoverCompany?: Record<string, any>;
  creditsUsed?: number | null;
}): NormalizedLead | null {
  const { item, baseLead, companyName, domain, location, country, industry, companySize, companyEmailCounts, discoverCompany, creditsUsed } =
    params;
  const emailVal = typeof item?.value === 'string' ? item.value.trim().toLowerCase() : '';
  if (!emailVal) return null;

  const f = toSmartTitleCase(asCleanString(item?.first_name));
  const l = toSmartTitleCase(asCleanString(item?.last_name));
  const verStatus = asCleanString(item?.verification?.status);
  const phoneVal = asCleanString(item?.phone_number) || null;
  const twitterUrl = normalizeExternalUrl(item?.twitter) || null;
  const linkedinUrl = normalizeExternalUrl(item?.linkedin) || baseLead?.linkedin_url;
  const sources = extractHunterSources(item?.sources);
  const confidence = typeof item?.confidence === 'number' ? item.confidence : null;

  return {
    ...(baseLead || {}),
    first_name: f,
    last_name: l,
    full_name: `${f} ${l}`.trim() || emailVal,
    email: emailVal,
    email_status: verStatus === 'valid' ? 'verified' : verStatus || null,
    email_confidence: confidence,
    email_verified_at: asCleanString(item?.verification?.date) || null,
    all_emails: [{ address: emailVal, type: asCleanString(item?.type) || 'personal', status: verStatus || undefined }],
    phone: phoneVal,
    all_phones: phoneVal ? [{ number: phoneVal, type: 'direct' }] : undefined,
    phone_numbers: phoneVal ? [{ number: phoneVal, type: 'direct' }] : undefined,
    phone_status: phoneVal ? 'revealed' : null,
    title: asCleanString(item?.position) || '',
    seniority: asCleanString(item?.seniority) || baseLead?.seniority || null,
    department: asCleanString(item?.department) || baseLead?.department || null,
    decision_maker: typeof item?.decision_maker === 'boolean' ? item.decision_maker : null,
    company: companyName || baseLead?.company || domain,
    domain,
    website: `https://${domain}`,
    location: location ?? baseLead?.location ?? '',
    country: country ?? baseLead?.country ?? null,
    industry: industry ?? baseLead?.industry ?? '',
    company_size: companySize ?? baseLead?.company_size ?? null,
    linkedin_url: linkedinUrl,
    twitter_url: twitterUrl,
    sources,
    company_email_counts: companyEmailCounts ?? baseLead?.company_email_counts ?? null,
    source_provider: 'hunter',
    record_kind: 'person',
    preview_only: false,
    enriched: true,
    enriched_by: 'hunter',
    credits_used: creditsUsed ?? null,
    access_tier: 'enriched',
    has_email_available: true,
    has_phone_available: Boolean(phoneVal),
    enriched_at: new Date().toISOString(),
    raw_payload: {
      ...(discoverCompany ? { discover_company: discoverCompany } : baseLead?.raw_payload || {}),
      domain_contact: item,
    },
  };
}

function mapMultiDomainItem(item: any, fallbackIndustry: string): NormalizedLead | null {
  const first = toSmartTitleCase(asCleanString(item?.first_name));
  const last = toSmartTitleCase(asCleanString(item?.last_name));
  const full = toSmartTitleCase(asCleanString(item?.full_name) || asCleanString(item?.name) || `${first} ${last}`.trim());
  const email = typeof item?.email === 'string' && item.email.includes('@') ? item.email.trim().toLowerCase() : '';
  const domain = String(item?.domain || (email ? email.split('@')[1] : '')).trim().toLowerCase();
  const handle = item?.reveal_handle || item?.handle || item?.id || null;

  if (!first && !last && !full && !domain && !handle) return null;

  const companyRaw = asCleanString(item?.company) || asCleanString(item?.organization) || asCleanString(item?.company_name) || domain;
  const verStatus = asCleanString(item?.verification?.status);
  const hasPhoneAvail = Boolean(item?.phone_number || item?.phone_number_exists || item?.has_phone);

  return {
    first_name: first,
    last_name: last,
    full_name: full || email || domain || 'Hunter Contact',
    email,
    email_status: verStatus === 'valid' ? 'verified' : verStatus || null,
    email_confidence: typeof item?.confidence === 'number' ? item.confidence : null,
    email_verified_at: asCleanString(item?.verification?.date) || null,
    phone: asCleanString(item?.phone_number) || null,
    phone_status: item?.phone_number ? 'revealed' : hasPhoneAvail ? 'available' : null,
    title: asCleanString(item?.position) || asCleanString(item?.title) || '',
    seniority: asCleanString(item?.seniority) || null,
    department: asCleanString(item?.department) || null,
    decision_maker: typeof item?.decision_maker === 'boolean' ? item.decision_maker : null,
    company: toSmartTitleCase(companyRaw),
    domain,
    website: domain ? `https://${domain}` : null,
    location: [asCleanString(item?.city), asCleanString(item?.country)].filter(Boolean).join(', '),
    city: asCleanString(item?.city) || null,
    country: asCleanString(item?.country) || null,
    industry: asCleanString(item?.industry) || fallbackIndustry || '',
    company_size: asCleanString(item?.headcount) || null,
    linkedin_url: normalizeExternalUrl(item?.linkedin_url) || normalizeExternalUrl(item?.linkedin) || undefined,
    twitter_url: normalizeExternalUrl(item?.twitter) || null,
    source_provider: 'hunter',
    record_kind: 'person',
    reveal_handle: handle ? String(handle) : null,
    preview_only: !email,
    enriched: Boolean(email),
    enriched_by: email ? 'hunter' : null,
    access_tier: email ? 'enriched' : 'hunter_preview',
    has_email_available: Boolean(item?.has_email ?? handle ?? true),
    has_phone_available: hasPhoneAvail,
    availability: {
      has_email: Boolean(item?.has_email ?? handle ?? true),
      has_direct_phone: hasPhoneAvail,
    },
    raw_metadata: {
      reveal_handle: handle,
      confidence: item?.confidence ?? null,
      decision_maker: item?.decision_maker ?? null,
      linkedin_exists: item?.linkedin_exists ?? null,
    },
    raw_payload: item,
  };
}

/**
 * Pulls contacts for a Hunter domain/company row filtered by ICP department & seniority,
 * falling back once without `department` if department filter yields 0 contacts.
 * Captures `X-Credits-Used` response header so callers show exact credits burned.
 */
export async function expandHunterDomainContacts(params: {
  domain: string;
  apiKey: string;
  limit?: number;
  titles?: string[];
  departments?: string[];
  seniorities?: string[];
  baseLead?: Partial<NormalizedLead>;
  fetchFn?: typeof fetch;
}): Promise<{
  ok: boolean;
  leads: NormalizedLead[];
  creditsUsed: number;
  note?: string;
  error?: string;
}> {
  const { domain, apiKey, titles, departments, seniorities, baseLead, fetchFn = fetch } = params;
  const clampedLimit = Math.min(10, Math.max(1, Math.floor(params.limit || 5)));
  const titleTokens = (titles || []).map((t) => t.trim().toLowerCase()).filter(Boolean);
  const mappedDepts = mapTitlesAndDeptsToHunterDepartments(departments, titles);
  const mappedSeniorities = mapSenioritiesToHunter(seniorities as any);

  let totalCredits = 0;

  const callDomainSearch = async (useDepts?: string[]) => {
    const dsUrl = new URL('https://api.hunter.io/v2/domain-search');
    dsUrl.searchParams.set('domain', domain);
    dsUrl.searchParams.set('type', 'personal');
    dsUrl.searchParams.set('limit', String(clampedLimit));
    if (useDepts?.length) dsUrl.searchParams.set('department', useDepts.join(','));
    if (mappedSeniorities?.length) dsUrl.searchParams.set('seniority', mappedSeniorities.join(','));
    dsUrl.searchParams.set('api_key', apiKey);

    const res = await fetchFn(dsUrl.toString(), { method: 'GET', signal: AbortSignal.timeout(12_000) });
    const hdrCredits = Number(res.headers?.get?.('x-credits-used') ?? '0');
    if (Number.isFinite(hdrCredits) && hdrCredits > 0) totalCredits += hdrCredits;
    const json = await res.json().catch(() => ({}));
    return { res, json };
  };

  let { res, json } = await callDomainSearch(mappedDepts);
  if (!res.ok) {
    return {
      ok: false,
      leads: [],
      creditsUsed: totalCredits,
      error: json?.errors?.[0]?.details || `Hunter Domain Search HTTP ${res.status}`,
    };
  }

  let emails: any[] = Array.isArray(json?.data?.emails) ? json.data.emails : [];
  let note: string | undefined;

  // Retry once without `department` if department-filtered domain search returned 0 emails
  if (emails.length === 0 && mappedDepts?.length) {
    const fallbackCall = await callDomainSearch(undefined);
    if (fallbackCall.res.ok) {
      const fbEmails: any[] = Array.isArray(fallbackCall.json?.data?.emails) ? fallbackCall.json.data.emails : [];
      if (fbEmails.length > 0) {
        emails = fbEmails;
        json = fallbackCall.json;
        note = `No ${mappedDepts.join('/')}-tagged contacts; returned general decision-makers`;
      }
    }
  }

  if (emails.length === 0) {
    return {
      ok: true,
      leads: [],
      creditsUsed: totalCredits,
      error: 'No personal emails found on domain',
    };
  }

  // Hunter bills 1 credit per 1-10 returned emails on domain-search if header absent
  if (totalCredits === 0 && emails.length > 0) {
    totalCredits = 1;
  }

  const sorted = [...emails].sort((a, b) => {
    const aPos = String(a?.position || '').toLowerCase();
    const bPos = String(b?.position || '').toLowerCase();
    const aMatch = titleTokens.some((t) => aPos.includes(t)) ? 1 : 0;
    const bMatch = titleTokens.some((t) => bPos.includes(t)) ? 1 : 0;
    if (aMatch !== bMatch) return bMatch - aMatch;
    return Number(Boolean(b?.decision_maker)) - Number(Boolean(a?.decision_maker));
  });

  const orgName =
    asCleanString(json?.data?.organization) || asCleanString(baseLead?.company) || domain;
  const leads: NormalizedLead[] = [];

  sorted.slice(0, clampedLimit).forEach((item, idx) => {
    const mapped = mapHunterDomainContactToLead({
      item,
      baseLead: {
        ...baseLead,
        id: idx === 0 && baseLead?.id ? baseLead.id : baseLead?.id ? `${baseLead.id}::${idx}` : undefined,
      },
      companyName: orgName,
      domain,
      location:
        [asCleanString(json?.data?.city), asCleanString(json?.data?.country)].filter(Boolean).join(', ') ||
        baseLead?.location ||
        '',
      country: asCleanString(json?.data?.country) || baseLead?.country || null,
      industry: asCleanString(json?.data?.industry) || baseLead?.industry || '',
      companySize: asCleanString(json?.data?.headcount) || baseLead?.company_size || null,
      creditsUsed: idx === 0 ? totalCredits : 0,
    });
    if (mapped) leads.push(mapped);
  });

  return { ok: true, leads, creditsUsed: totalCredits, note };
}

/**
 * Executes Hunter Discover with pre-validated taxonomy + 1-step self-healing retry
 * on HTTP 400/422 (e.g. invalid industry or filter values moved into keywords/query).
 */
export async function executeHunterDiscoverWithHealing(params: {
  canonical: CanonicalIcpFilters;
  apiKey: string;
  taxonomyMap: Map<string, string>;
  fetchFn?: typeof fetch;
}): Promise<{
  ok: boolean;
  status: number;
  companies: any[];
  error?: string;
  adaptationNotes: string[];
}> {
  const { canonical, apiKey, taxonomyMap, fetchFn = fetch } = params;
  const industryRes = resolveHunterIndustriesSync(canonical.industries, taxonomyMap);
  const adaptationNotes = [...industryRes.adaptationNotes];
  const discoverBody = toHunterDiscoverPayload(canonical, taxonomyMap);

  const runDiscover = async (body: Record<string, any>) => {
    const res = await fetchFn(
      `https://api.hunter.io/v2/discover?api_key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12_000),
      }
    );
    const payload = await res.json().catch(() => ({}));
    return { res, payload };
  };

  let { res, payload } = await runDiscover(discoverBody);

  if ((res.status === 400 || res.status === 422 || (res.status === 403 && discoverBody.funding)) && payload) {
    const errText = JSON.stringify(payload?.errors || payload).toLowerCase();
    const healedBody: Record<string, any> = { ...discoverBody };
    let mutated = false;

    if (errText.includes('industry') && healedBody.industry?.include) {
      const dropped = Array.isArray(healedBody.industry.include) ? healedBody.industry.include : [];
      delete healedBody.industry;
      const existingKw = Array.isArray(healedBody.keywords?.include) ? healedBody.keywords.include : [];
      const mergedKw = Array.from(new Set([...existingKw, ...dropped]));
      if (mergedKw.length > 0) healedBody.keywords = { include: mergedKw, match: 'any' };
      adaptationNotes.push(`Healed invalid Hunter industry (${dropped.join(', ')}) into keywords`);
      mutated = true;
    }

    if (errText.includes('company_type') && healedBody.company_type) {
      delete healedBody.company_type;
      adaptationNotes.push('Dropped unsupported Hunter company_type filter on retry');
      mutated = true;
    }

    if ((errText.includes('funding') || res.status === 403) && healedBody.funding) {
      delete healedBody.funding;
      adaptationNotes.push('Hunter did not take the funding filter (it needs a paid Hunter plan), so it was left out');
      mutated = true;
    }

    if (errText.includes('technology') && healedBody.technology) {
      const droppedTech = Array.isArray(healedBody.technology.include) ? healedBody.technology.include : [];
      delete healedBody.technology;
      const existingKw = Array.isArray(healedBody.keywords?.include) ? healedBody.keywords.include : [];
      const mergedKw = Array.from(new Set([...existingKw, ...droppedTech]));
      if (mergedKw.length > 0) healedBody.keywords = { include: mergedKw, match: 'any' };
      adaptationNotes.push('Moved Hunter technology filter to keywords on retry');
      mutated = true;
    }

    if (!mutated && errText.includes('invalid')) {
      delete healedBody.industry;
      delete healedBody.headcount;
      delete healedBody.company_type;
      const queryParts = [
        ...(canonical.industries || []),
        ...(canonical.keywords || []),
        ...(canonical.personLocations || []),
      ].filter(Boolean);
      if (queryParts.length > 0) {
        healedBody.query = queryParts.join(' ');
      }
      adaptationNotes.push('Switched Hunter Discover to natural-language query fallback');
      mutated = true;
    }

    if (mutated) {
      const retry = await runDiscover(healedBody);
      res = retry.res;
      payload = retry.payload;
    }
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      companies: [],
      error: payload?.errors?.[0]?.details || `Hunter Discover HTTP ${res.status}`,
      adaptationNotes,
    };
  }

  return {
    ok: true,
    status: res.status,
    companies: Array.isArray(payload?.data) ? payload.data : [],
    adaptationNotes,
  };
}

/** True when the funding filter maps to at least one Hunter series. */
function discoverFundingSet(canonical: { fundingStage?: string }): boolean {
  return toHunterFundingSeries(parseFundingStages(canonical.fundingStage).stages).length > 0;
}

export const hunterLeadGenProvider: LeadGenProvider = {
  id: 'hunter',

  async searchLeads(filters: LeadGenFilters, apiKey: string): Promise<ProviderSearchResult> {
    if (!apiKey) {
      return { leads: [], rawStatus: 401, error: 'Missing HUNTER_API_KEY' };
    }

    const canonical = sanitizeIcpFilters(filters);
    const isPreviewOnly = canonical.revealMode === 'preview';
    const leads: NormalizedLead[] = [];
    const seenKeys = new Set<string>();
    const fallbackIndustry = canonical.industries?.[0] || '';
    const adaptationNotes: string[] = [];

    try {
      const taxonomyMap = await getHunterIndustriesTaxonomy();
      const needsDiscoverScope = Boolean(
        (canonical.industries && canonical.industries.length > 0) ||
          (canonical.keywords && canonical.keywords.length > 0) ||
          (canonical.technologies && canonical.technologies.length > 0) ||
          Boolean(discoverFundingSet(canonical))
      );

      let discoveredCompanies: any[] = [];
      let discoveredDomains: string[] = [];

      if (needsDiscoverScope || !isPreviewOnly) {
        const discoverOut = await executeHunterDiscoverWithHealing({
          canonical,
          apiKey,
          taxonomyMap,
        });
        adaptationNotes.push(...discoverOut.adaptationNotes);

        if (discoverOut.status === 429) {
          return {
            leads: [],
            rawStatus: 429,
            rateLimited: true,
            error: 'Hunter Discover rate limit (429)',
            adaptationNote: adaptationNotes.join(' · ') || undefined,
          };
        }
        if (discoverOut.status === 402) {
          return {
            leads: [],
            rawStatus: 402,
            quotaExceeded: true,
            error: 'Hunter Discover quota exceeded (402)',
            adaptationNote: adaptationNotes.join(' · ') || undefined,
          };
        }

        if (discoverOut.ok) {
          discoveredCompanies = discoverOut.companies;
          discoveredDomains = discoveredCompanies
            .map((c) => (typeof c?.domain === 'string' ? c.domain.trim().toLowerCase() : ''))
            .filter(Boolean)
            .slice(0, 25);
        } else if (discoverOut.error && !needsDiscoverScope) {
          adaptationNotes.push(discoverOut.error);
        } else if (!discoverOut.ok && !canonical.personLocations?.length && !canonical.companyDomains?.length) {
          return {
            leads: [],
            rawStatus: discoverOut.status,
            error: discoverOut.error,
            adaptationNote: adaptationNotes.join(' · ') || undefined,
          };
        }
      }

      // 1. Hunter V2 Multi-Domain Search (0 credits; cleanly falls back on 403/404 or empty)
      if (!needsDiscoverScope || discoveredDomains.length > 0 || canonical.companyDomains?.length) {
        const multiBody = toHunterMultiDomainPayload(canonical, discoveredDomains);
        const multiRes = await fetch(
          `https://api.hunter.io/v2/multi-domain-search?api_key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(multiBody),
            signal: AbortSignal.timeout(12_000),
          }
        );

        if (multiRes.status === 429 && leads.length === 0) {
          return {
            leads: [],
            rawStatus: 429,
            rateLimited: true,
            error: 'Hunter Multi-Domain rate limit (429)',
            adaptationNote: adaptationNotes.join(' · ') || undefined,
          };
        }
        if (multiRes.status === 402 && leads.length === 0) {
          return {
            leads: [],
            rawStatus: 402,
            quotaExceeded: true,
            error: 'Hunter quota exceeded (402)',
            adaptationNote: adaptationNotes.join(' · ') || undefined,
          };
        }

        if (multiRes.status === 403 || multiRes.status === 404) {
          adaptationNotes.push(`Hunter Multi-Domain Search unavailable (${multiRes.status}); using Discover fallback`);
        } else if (multiRes.ok) {
          const multiPayload = await multiRes.json().catch(() => ({}));
          const rows: any[] = Array.isArray(multiPayload?.data)
            ? multiPayload.data
            : Array.isArray(multiPayload?.data?.contacts)
            ? multiPayload.data.contacts
            : Array.isArray(multiPayload?.data?.emails)
            ? multiPayload.data.emails
            : [];

          for (const row of rows) {
            if (leads.length >= canonical.limit) break;
            const mapped = mapMultiDomainItem(row, fallbackIndustry);
            if (!mapped) continue;
            const dedupKey = mapped.reveal_handle || `${mapped.full_name.toLowerCase()}|${mapped.domain}`;
            if (seenKeys.has(dedupKey)) continue;
            seenKeys.add(dedupKey);
            leads.push(mapped);
          }
        }
      }

      if (isPreviewOnly && leads.length >= canonical.limit) {
        return {
          leads: leads.slice(0, canonical.limit),
          rawStatus: 200,
          adaptationNote: adaptationNotes.join(' · ') || undefined,
        };
      }

      // 2. Fallback / Supplement via Discover company profiles
      if (leads.length < canonical.limit && discoveredCompanies.length === 0) {
        const discoverOut = await executeHunterDiscoverWithHealing({
          canonical,
          apiKey,
          taxonomyMap,
        });
        adaptationNotes.push(...discoverOut.adaptationNotes);
        if (!discoverOut.ok && leads.length === 0) {
          return {
            leads: [],
            rawStatus: discoverOut.status,
            rateLimited: discoverOut.status === 429,
            quotaExceeded: discoverOut.status === 402,
            error: discoverOut.error,
            adaptationNote: adaptationNotes.join(' · ') || undefined,
          };
        }
        discoveredCompanies = discoverOut.companies;
      }

      if (isPreviewOnly) {
        for (const comp of discoveredCompanies) {
          if (leads.length >= canonical.limit) break;
          const domain = typeof comp?.domain === 'string' ? comp.domain.trim().toLowerCase() : '';
          if (!domain || seenKeys.has(`company:${domain}`)) continue;
          seenKeys.add(`company:${domain}`);

          const countPersonal = Number(comp?.emails_count?.personal || 0);
          const countGeneric = Number(comp?.emails_count?.generic || 0);
          const countTotal = Number(comp?.emails_count?.total || 0);
          const orgName = String(comp?.organization || domain).trim();

          leads.push({
            first_name: '',
            last_name: '',
            full_name: orgName,
            email: '',
            phone: null,
            title: '',
            company: orgName,
            domain,
            website: `https://${domain}`,
            location: String(comp?.country || canonical.personLocations?.[0] || '').trim(),
            country: comp?.country ? String(comp.country) : null,
            industry: String(comp?.industry || fallbackIndustry).trim(),
            company_size: comp?.headcount ? String(comp.headcount) : null,
            technologies: Array.isArray(comp?.technologies) ? comp.technologies : undefined,
            company_email_counts: {
              personal: countPersonal,
              generic: countGeneric,
              total: countTotal,
            },
            source_provider: 'hunter',
            record_kind: 'company',
            contacts_count: countPersonal || countTotal,
            preview_only: true,
            enriched: false,
            access_tier: 'hunter_preview',
            has_email_available: countTotal > 0,
            has_phone_available: false,
            raw_metadata: {
              record_kind: 'company',
              emails_count: comp?.emails_count || null,
              personal_emails_count: countPersonal,
            },
            raw_payload: { discover_company: comp },
          });
        }
        return {
          leads,
          rawStatus: 200,
          adaptationNote: adaptationNotes.join(' · ') || undefined,
        };
      }

      // 3. Paid email-reveal mode: expand companies via Hunter Domain Search (ICP-filtered)
      for (const comp of discoveredCompanies) {
        if (leads.length >= canonical.limit) break;
        const domain = typeof comp?.domain === 'string' ? comp.domain.trim().toLowerCase() : '';
        if (!domain) continue;

        const orgName = String(comp?.organization || domain).trim();
        const expanded = await expandHunterDomainContacts({
          domain,
          apiKey,
          limit: Math.min(10, Math.max(1, canonical.limit - leads.length)),
          titles: canonical.titles,
          departments: canonical.departments,
          seniorities: canonical.seniorities,
          baseLead: {
            company: orgName,
            location: String(comp?.country || canonical.personLocations?.[0] || '').trim(),
            country: comp?.country ? String(comp.country) : null,
            industry: String(comp?.industry || fallbackIndustry).trim(),
            company_size: comp?.headcount ? String(comp.headcount) : null,
            company_email_counts: comp?.emails_count || null,
            raw_payload: { discover_company: comp },
          },
        });
        if (expanded.note) adaptationNotes.push(expanded.note);
        for (const item of expanded.leads) {
          if (leads.length >= canonical.limit) break;
          if (item.email && seenKeys.has(item.email)) continue;
          if (item.email) seenKeys.add(item.email);
          leads.push(item);
        }
      }

      return {
        leads,
        rawStatus: 200,
        adaptationNote: adaptationNotes.join(' · ') || undefined,
      };
    } catch (err: any) {
      return {
        leads,
        rawStatus: 0,
        error: err?.message || 'Hunter discovery request failed',
        adaptationNote: adaptationNotes.join(' · ') || undefined,
      };
    }
  },
};
