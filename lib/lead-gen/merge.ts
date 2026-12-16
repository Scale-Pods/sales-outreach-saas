import type { NormalizedLead } from '@/lib/lead-gen/types';

function leadKeys(lead: NormalizedLead): string[] {
  const keys: string[] = [];
  const email = typeof lead.email === 'string' ? lead.email.trim().toLowerCase() : '';
  if (email) keys.push(`e:${email}`);
  const li = typeof lead.linkedin_url === 'string'
    ? lead.linkedin_url.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '')
    : '';
  if (li) keys.push(`l:${li}`);
  const name = typeof lead.full_name === 'string' ? lead.full_name.trim().toLowerCase() : '';
  const domain = typeof lead.domain === 'string' ? lead.domain.trim().toLowerCase() : '';
  if (name && domain) keys.push(`n:${name}@${domain}`);
  return keys;
}

/**
 * Appends a "Find more" batch to the leads already on screen, dropping anyone
 * we already have (same email, LinkedIn profile, or name at the same domain).
 */
export function mergeLeadBatches(
  existing: NormalizedLead[],
  incoming: NormalizedLead[]
): { leads: NormalizedLead[]; added: NormalizedLead[]; duplicates: number } {
  const seen = new Set<string>();
  const seenIds = new Set<string>();
  for (const lead of existing) {
    for (const k of leadKeys(lead)) seen.add(k);
    if (lead.id) seenIds.add(lead.id);
  }
  const added: NormalizedLead[] = [];
  let duplicates = 0;
  for (const lead of incoming) {
    const keys = leadKeys(lead);
    if (keys.some((k) => seen.has(k)) || (lead.id && seenIds.has(lead.id))) {
      duplicates++;
      continue;
    }
    for (const k of keys) seen.add(k);
    if (lead.id) seenIds.add(lead.id);
    added.push(lead);
  }
  return { leads: [...existing, ...added], added, duplicates };
}
