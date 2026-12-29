import { decryptCredential, isEncryptedCredential } from '@/lib/email/crypto';
import type { LeadGenProviderId } from '@/lib/lead-gen/types';

const ENV_KEY_CANDIDATES: Record<LeadGenProviderId, string[]> = {
  apollo: ['APOLLO_API_KEY'],
  hunter: ['HUNTER_API_KEY'],
  pdl: ['PEOPLE_DATALAB_API_KEY', 'PDL_API_KEY'],
  prospeo: ['PROSPEO_API_KEY'],
  forager: ['FORAGER_API_KEY'],
  mock: ['MOCK_LEAD_GEN_KEY'],
};

/**
 * Resolves the API key for an ICP Lead Discovery provider:
 * 1. Workspace BYOK override (AES-256-GCM encrypted or raw)
 * 2. Environment variable fallback (.env.local)
 */
export function resolveLeadGenApiKey(
  providerId: LeadGenProviderId,
  byokOverrides?: Partial<Record<LeadGenProviderId, string | null | undefined>>
): string {
  const override = byokOverrides?.[providerId];
  if (override && typeof override === 'string' && override.trim().length > 0) {
    const trimmed = override.trim();
    return isEncryptedCredential(trimmed) ? decryptCredential(trimmed) || '' : trimmed;
  }

  if (providerId === 'mock') {
    return process.env.MOCK_LEAD_GEN_KEY || 'mock-discovery-key';
  }

  for (const envName of ENV_KEY_CANDIDATES[providerId] || []) {
    const val = process.env[envName]?.trim();
    if (val) return val;
  }
  return '';
}

/** Forager's account id goes in every request path, so a key without it can't be used. */
export function resolveForagerAccountId(): string {
  const id = process.env.FORAGER_ACCOUNT_ID?.trim() || '';
  return /^\d+$/.test(id) ? id : '';
}

/** Which providers have what they need to be asked. Booleans only; no key leaves the server. */
export function configuredProviders(): Record<Exclude<LeadGenProviderId, 'mock'>, boolean> {
  return {
    apollo: Boolean(resolveLeadGenApiKey('apollo')),
    hunter: Boolean(resolveLeadGenApiKey('hunter')),
    pdl: Boolean(resolveLeadGenApiKey('pdl')),
    prospeo: Boolean(resolveLeadGenApiKey('prospeo')),
    forager: Boolean(resolveLeadGenApiKey('forager') && resolveForagerAccountId()),
  };
}

/**
 * Which copy of the app is answering. A variable added in Vercel reaches neither a copy running on
 * someone's computer (that one reads .env.local) nor a deployment built before it was added.
 */
export function answeringServer(): string {
  if (!process.env.VERCEL) return 'the app running on a computer, which reads .env.local and not Vercel';
  const build = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7);
  const kind = process.env.VERCEL_ENV === 'production' ? 'the live site' : 'a Vercel preview';
  return build ? `${kind} (build ${build})` : kind;
}

/** Variables that look like they were meant for these providers but aren't read: a slip in the name. Names only. */
export function misnamedProviderSettings(): string[] {
  const read = ['PROSPEO_API_KEY', 'FORAGER_API_KEY', 'FORAGER_ACCOUNT_ID'];
  return Object.keys(process.env).filter((name) => /prospeo|forager/i.test(name) && !read.includes(name) && !/^PROVIDER_|_LIVE_TEST$/.test(name));
}

/**
 * What the server is missing for each provider that isn't set up: variable names only, never a value.
 * Read from the running deployment, so a variable added after it was built doesn't count until a redeploy.
 */
export function missingProviderSettings(): Partial<Record<Exclude<LeadGenProviderId, 'mock'>, string[]>> {
  const out: Partial<Record<Exclude<LeadGenProviderId, 'mock'>, string[]>> = {};
  for (const id of ['apollo', 'hunter', 'pdl', 'prospeo', 'forager'] as const) {
    const missing = resolveLeadGenApiKey(id) ? [] : [ENV_KEY_CANDIDATES[id][0]];
    if (id === 'forager' && !resolveForagerAccountId()) {
      missing.push(process.env.FORAGER_ACCOUNT_ID?.trim() ? 'FORAGER_ACCOUNT_ID (digits only)' : 'FORAGER_ACCOUNT_ID');
    }
    if (missing.length) out[id] = missing;
  }
  return out;
}
