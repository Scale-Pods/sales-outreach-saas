/**
 * In-House Custom Tracking Domains (CNAME Verification & Management)
 * Resolves CNAME records using native Node dns.promises with 3000ms timeouts.
 */

import dns from 'dns';
import { createAdminClient } from './supabase/admin';
import { withDnsTimeout } from './deliverability';
import { CustomTrackingDomainRecord, DEFAULT_CNAME_TARGET } from './types';

export type { CustomTrackingDomainRecord };
export { DEFAULT_CNAME_TARGET };

/**
 * Normalizes domain strings: strips protocols, trailing slashes, and paths.
 */
export function normalizeDomain(rawInput: string): string {
  let cleaned = (rawInput || '').trim().toLowerCase();
  cleaned = cleaned.replace(/^https?:\/\//i, '');
  cleaned = cleaned.replace(/\/.*$/, '');
  cleaned = cleaned.replace(/^\.+|\.+$/g, '');
  return cleaned;
}

/**
 * Validates whether a domain matches standard hostname syntax with a subdomain.
 * e.g., 'track.company.com'
 */
export function isValidDomainFormat(domain: string): boolean {
  if (!domain || domain.length > 253) return false;
  const domainRegex = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
  return domainRegex.test(domain);
}

/**
 * Verifies DNS CNAME for a custom tracking domain with a 3000ms timeout guard.
 */
export async function verifyCnameRecord(
  domainInput: string,
  targetInput: string = DEFAULT_CNAME_TARGET
): Promise<{ verified: boolean; resolvedCnames: string[]; error?: string }> {
  const domain = normalizeDomain(domainInput);
  const target = normalizeDomain(targetInput);

  if (!isValidDomainFormat(domain)) {
    return { verified: false, resolvedCnames: [], error: 'Invalid domain format' };
  }

  try {
    const cnames = await withDnsTimeout(dns.promises.resolveCname(domain), 3000);
    const normalizedResolved = (cnames || []).map((c) => normalizeDomain(c));

    const matches = normalizedResolved.some(
      (resolved) => resolved === target || resolved.endsWith(`.${target}`)
    );

    return {
      verified: matches,
      resolvedCnames: normalizedResolved,
      error: matches ? undefined : `CNAME points to [${normalizedResolved.join(', ')}], expected ${target}`,
    };
  } catch (err: any) {
    const code = err?.code || '';
    const msg = err?.message || 'DNS CNAME resolution failed';
    return {
      verified: false,
      resolvedCnames: [],
      error: code === 'ENODATA' || code === 'ENOTFOUND'
        ? `No CNAME record found for ${domain}. Please point a CNAME record to ${target}.`
        : msg,
    };
  }
}

/**
 * Creates a new tracking domain for a workspace in 'pending' status.
 */
export async function createTrackingDomain(
  workspaceId: string,
  domainInput: string
): Promise<CustomTrackingDomainRecord> {
  const domain = normalizeDomain(domainInput);
  if (!isValidDomainFormat(domain)) {
    throw new Error('Please enter a valid subdomain (e.g. track.yourdomain.com)');
  }

  const admin = createAdminClient();

  const { data, error } = await admin
    .from('custom_tracking_domains')
    .insert({
      workspace_id: workspaceId,
      domain,
      cname_target: DEFAULT_CNAME_TARGET,
      status: 'pending',
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505') {
      throw new Error(`Tracking domain "${domain}" is already registered in this workspace.`);
    }
    throw new Error('The tracking domain could not be saved or loaded. Please try again.');
  }

  return data;
}

/**
 * Checks DNS CNAME and updates tracking domain verification status.
 */
export async function checkAndVerifyTrackingDomain(
  workspaceId: string,
  domainId: string
): Promise<{ domain: CustomTrackingDomainRecord; verification: { verified: boolean; error?: string } }> {
  const admin = createAdminClient();

  const { data: existing, error: fetchErr } = await admin
    .from('custom_tracking_domains')
    .select('*')
    .eq('id', domainId)
    .eq('workspace_id', workspaceId)
    .single();

  if (fetchErr || !existing) {
    throw new Error('Tracking domain not found in this workspace.');
  }

  const verification = await verifyCnameRecord(existing.domain, existing.cname_target);
  const nextStatus = verification.verified ? 'verified' : 'failed';
  const nowIso = new Date().toISOString();

  const { data: updated, error: updateErr } = await admin
    .from('custom_tracking_domains')
    .update({
      status: nextStatus,
      last_checked_at: nowIso,
    })
    .eq('id', domainId)
    .eq('workspace_id', workspaceId)
    .select('*')
    .single();

  if (updateErr) {
    throw new Error('The tracking domain could not be updated. Please try again.');
  }

  return { domain: updated, verification };
}

/**
 * Lists all custom tracking domains for a workspace.
 */
export async function listTrackingDomains(workspaceId: string): Promise<CustomTrackingDomainRecord[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from('custom_tracking_domains')
    .select('*')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: false });

  if (error) throw new Error('The tracking domain could not be saved or loaded. Please try again.');
  return data || [];
}

/**
 * Deletes a tracking domain.
 */
export async function deleteTrackingDomain(workspaceId: string, domainId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { error } = await admin
    .from('custom_tracking_domains')
    .delete()
    .eq('id', domainId)
    .eq('workspace_id', workspaceId);

  if (error) throw new Error('The tracking domain could not be saved or loaded. Please try again.');
  return true;
}
