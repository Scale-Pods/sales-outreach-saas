import { escapeCsvCell } from '@/lib/email/workspace-audit';
import { asCleanString } from '@/lib/lead-gen/taxonomy';
import type { NormalizedLead } from '@/lib/lead-gen/types';

export const CANONICAL_EXPORT_HEADERS = [
  'email',
  'email_status',
  'email_confidence',
  'phone',
  'all_phones',
  'company_phone',
  'first_name',
  'last_name',
  'full_name',
  'title',
  'seniority',
  'department',
  'decision_maker',
  'record_kind',
  'company',
  'domain',
  'website',
  'location',
  'city',
  'state',
  'country',
  'industry',
  'company_size',
  'employee_count',
  'revenue',
  'founded_year',
  'funding_stage',
  'linkedin_url',
  'company_linkedin_url',
  'twitter_url',
  'facebook_url',
  'skills',
  'technologies',
  'keywords',
  'experience_summary',
  'education_summary',
  'source_provider',
  'enriched_by',
  'enriched',
  'enriched_at',
  'list_tag',
] as const;

export function toExportRecord(lead: NormalizedLead, listTag?: string | null) {
  const hasRealEmail = Boolean(lead.email && lead.email.includes('@') && !lead.email.startsWith('preview+'));
  const cleanEmail = hasRealEmail ? lead.email.trim().toLowerCase() : '';
  const isEnriched = Boolean(cleanEmail || lead.phone || lead.enriched || lead.enriched_at);

  const phonesList = Array.from(
    new Set(
      [
        asCleanString(lead.phone),
        ...(lead.all_phones || lead.phone_numbers || []).map((p) => asCleanString(p.number)),
      ].filter((p): p is string => Boolean(p))
    )
  );

  const experienceSummary = (lead.experience || [])
    .map((e) => {
      const role = asCleanString(e.title);
      const comp = asCleanString(e.company);
      const dates = [asCleanString(e.start_date), asCleanString(e.end_date)].filter(Boolean).join(' - ');
      const base = [role, comp ? `@ ${comp}` : ''].filter(Boolean).join(' ');
      return dates ? `${base} (${dates})` : base;
    })
    .filter(Boolean)
    .join('; ');

  const educationSummary = (lead.education || [])
    .map((ed) => {
      const degs = (ed.degrees || []).filter(Boolean).join('/');
      const school = asCleanString(ed.school);
      return [school, degs].filter(Boolean).join(' - ');
    })
    .filter(Boolean)
    .join('; ');

  return {
    email: cleanEmail,
    email_status: asCleanString(lead.email_status) || '',
    email_confidence: typeof lead.email_confidence === 'number' ? lead.email_confidence : '',
    phone: asCleanString(lead.phone) || '',
    all_phones: phonesList,
    company_phone: asCleanString(lead.company_phone) || '',
    first_name: asCleanString(lead.first_name) || '',
    last_name: asCleanString(lead.last_name) || '',
    full_name: asCleanString(lead.full_name) || '',
    title: asCleanString(lead.title) || '',
    seniority: asCleanString(lead.seniority) || '',
    department: asCleanString(lead.department) || '',
    decision_maker: typeof lead.decision_maker === 'boolean' ? String(lead.decision_maker) : '',
    record_kind: lead.record_kind || 'person',
    company: asCleanString(lead.company) || '',
    domain: asCleanString(lead.domain) || '',
    website: asCleanString(lead.website) || (asCleanString(lead.domain) ? `https://${lead.domain}` : ''),
    location: asCleanString(lead.location) || '',
    city: asCleanString(lead.city) || '',
    state: asCleanString(lead.state) || '',
    country: asCleanString(lead.country) || '',
    industry: asCleanString(lead.industry) || '',
    company_size: asCleanString(lead.company_size) || '',
    employee_count: typeof lead.employee_count === 'number' ? lead.employee_count : '',
    revenue: asCleanString(lead.annual_revenue) || '',
    founded_year: typeof lead.founded_year === 'number' ? lead.founded_year : '',
    funding_stage: asCleanString(lead.funding_stage) || '',
    linkedin_url: asCleanString(lead.linkedin_url) || '',
    company_linkedin_url: asCleanString(lead.company_linkedin_url) || '',
    twitter_url: asCleanString(lead.twitter_url) || '',
    facebook_url: asCleanString(lead.facebook_url) || '',
    skills: Array.isArray(lead.skills) ? lead.skills.filter(Boolean) : [],
    technologies: Array.isArray(lead.technologies) ? lead.technologies.filter(Boolean) : [],
    keywords: Array.isArray(lead.keywords) ? lead.keywords.filter(Boolean) : [],
    experience_summary: experienceSummary,
    education_summary: educationSummary,
    source_provider: asCleanString(lead.source_provider) || '',
    enriched_by: asCleanString(lead.enriched_by) || '',
    enriched: isEnriched,
    enriched_at: asCleanString(lead.enriched_at) || '',
    list_tag: listTag?.trim() || '',
    ...(lead.all_emails?.length ? { all_emails: lead.all_emails } : {}),
    ...(lead.experience?.length ? { experience: lead.experience } : {}),
    ...(lead.education?.length ? { education: lead.education } : {}),
    ...(lead.sources?.length ? { sources: lead.sources } : {}),
  };
}

/**
 * Generates RFC-4180 CSV with formula-injection neutralization matching ScalePods' CSV importer.
 */
export function formatDiscoveredLeadsCsv(leads: NormalizedLead[], listTag?: string | null): string {
  const lines = [CANONICAL_EXPORT_HEADERS.join(',')];

  for (const lead of leads) {
    const rec = toExportRecord(lead, listTag);
    const row = CANONICAL_EXPORT_HEADERS.map((col) => {
      if (col === 'enriched') return escapeCsvCell(rec.enriched ? 'true' : 'false');
      if (col === 'all_phones' || col === 'skills' || col === 'technologies' || col === 'keywords') {
        return escapeCsvCell(rec[col].join('; '));
      }
      return escapeCsvCell((rec as Record<string, any>)[col] ?? '');
    });
    lines.push(row.join(','));
  }

  return lines.join('\r\n');
}

export function formatDiscoveredLeadsJson(leads: NormalizedLead[], listTag?: string | null): string {
  return JSON.stringify(
    leads.map((lead) => toExportRecord(lead, listTag)),
    null,
    2
  );
}
