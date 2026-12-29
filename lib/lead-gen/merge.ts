import type { NormalizedLead, ProviderRunTelemetry } from '@/lib/lead-gen/types';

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

/** What a later batch sends so these people aren't returned, or paid for, again. */
export function seenKeysOf(leads: NormalizedLead[]): { emails: string[]; linkedin: string[]; nameDomain: string[] } {
  const out = { emails: [] as string[], linkedin: [] as string[], nameDomain: [] as string[] };
  for (const lead of leads.slice(-2000)) {
    for (const key of leadKeys(lead)) {
      const value = key.slice(2);
      if (key.startsWith('e:')) out.emails.push(value);
      else if (key.startsWith('l:')) out.linkedin.push(value);
      // The server keys a name and company as "name|domain".
      else out.nameDomain.push(value.replace(/@([^@]*)$/, '|$1').replace(/\s+/g, ' '));
    }
  }
  return out;
}

/** One line per provider across the batches of a run. */
export function mergeProviderRuns(
  earlier: ProviderRunTelemetry[],
  latest: ProviderRunTelemetry[]
): ProviderRunTelemetry[] {
  const byId = new Map(earlier.map((r) => [r.provider_id, r]));
  for (const run of latest) {
    const prev = byId.get(run.provider_id);
    if (!prev) {
      byId.set(run.provider_id, run);
      continue;
    }
    const accepted = prev.accepted_count + run.accepted_count;
    byId.set(run.provider_id, {
      ...run,
      accepted_count: accepted,
      returned_count: prev.returned_count + run.returned_count,
      duplicates_skipped: prev.duplicates_skipped + run.duplicates_skipped,
      // A later batch with nothing left doesn't make the provider a failure.
      status: accepted > 0 && run.status !== 'rate_limited' ? 'success' : run.status,
      total_available: run.total_available ?? prev.total_available,
      error_message: run.error_message || prev.error_message,
    });
  }
  return Array.from(byId.values());
}
