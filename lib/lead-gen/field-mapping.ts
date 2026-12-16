import { ALL_OFFICIAL_VARIABLES, extractTemplateVariables, normalizeVariableKey } from '@/lib/email/spintax';
import type { NormalizedLead } from '@/lib/lead-gen/types';

/** Lead Discovery fields a user can map into a campaign's own {{variables}}. */
export const DISCOVERED_LEAD_FIELDS: Array<{ key: string; label: string }> = [
  { key: 'title', label: 'Job title' },
  { key: 'headline', label: 'Headline' },
  { key: 'company', label: 'Company' },
  { key: 'domain', label: 'Company domain' },
  { key: 'website', label: 'Website' },
  { key: 'industry', label: 'Industry' },
  { key: 'company_size', label: 'Company size' },
  { key: 'employee_count', label: 'Employee count' },
  { key: 'annual_revenue', label: 'Revenue' },
  { key: 'founded_year', label: 'Founded year' },
  { key: 'funding_stage', label: 'Funding stage' },
  { key: 'seniority', label: 'Seniority' },
  { key: 'department', label: 'Department' },
  { key: 'location', label: 'Location' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'country', label: 'Country' },
  { key: 'linkedin_url', label: 'LinkedIn URL' },
  { key: 'technologies', label: 'Technologies' },
  { key: 'keywords', label: 'Keywords' },
];
const SOURCE_KEYS = new Set(DISCOVERED_LEAD_FIELDS.map((f) => f.key));

/**
 * Variables every lead saved from Lead Discovery already fills: the official
 * lead/sender variables (and their aliases) plus the keys saveDiscoveredLeads
 * writes into custom_fields / custom_variables.
 */
export const VARIABLES_FILLED_ON_SAVE = new Set<string>([
  'domain', 'city', 'state', 'country', 'location', 'industry', 'company_size', 'employee_count',
  'annual_revenue', 'revenue', 'founded_year', 'company_phone', 'seniority', 'department', 'keywords',
  'technologies', 'funding_stage', 'linkedin_url', 'company_linkedin_url', 'twitter_url', 'facebook_url',
  'source_provider', 'enriched_by', 'list_tag',
]);

const VAR_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;

/**
 * {{variables}} used in a campaign's steps that a lead saved from Lead Discovery
 * would leave empty, so the user can choose a field for each.
 */
export function findCampaignVariablesNeedingMapping(
  steps: Array<{ subject?: string | null; body?: string | null; variants?: any }>
): string[] {
  const texts: string[] = [];
  for (const s of steps || []) {
    if (s?.subject) texts.push(String(s.subject));
    if (s?.body) texts.push(String(s.body));
    if (Array.isArray(s?.variants)) {
      for (const v of s.variants) {
        if (v?.subject) texts.push(String(v.subject));
        if (v?.body) texts.push(String(v.body));
      }
    }
  }
  const official = new Set<string>(ALL_OFFICIAL_VARIABLES as readonly string[]);
  const out = new Set<string>();
  for (const t of texts) {
    for (const raw of extractTemplateVariables(t)) {
      const clean = raw.replace(/^(custom_variables|custom_fields)\./i, '').trim();
      if (!VAR_NAME_RE.test(clean)) continue;
      if (official.has(normalizeVariableKey(clean))) continue;
      if (VARIABLES_FILLED_ON_SAVE.has(clean.toLowerCase())) continue;
      out.add(clean);
    }
  }
  return Array.from(out).sort();
}

/** Keeps only valid "variable name -> lead field" pairs (at most 20). */
export function sanitizeFieldMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [varName, source] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= 20) break;
    if (!VAR_NAME_RE.test(varName) || typeof source !== 'string' || !SOURCE_KEYS.has(source)) continue;
    out[varName] = source;
  }
  return out;
}

function fieldValue(lead: Partial<NormalizedLead>, key: string): string {
  const v = (lead as any)?.[key];
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.filter((x) => typeof x === 'string' && x.trim()).slice(0, 5).join(', ');
  return String(v).trim().slice(0, 500);
}

/** The custom variables a mapping adds to one lead. Empty values are left out. */
export function mappedVariablesForLead(
  lead: Partial<NormalizedLead>,
  fieldMap: Record<string, string>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [varName, source] of Object.entries(fieldMap)) {
    const value = fieldValue(lead, source);
    if (value) out[varName] = value;
  }
  return out;
}
