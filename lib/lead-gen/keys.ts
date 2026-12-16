import { decryptCredential, isEncryptedCredential } from '@/lib/email/crypto';
import type { LeadGenProviderId } from '@/lib/lead-gen/types';

const ENV_KEY_CANDIDATES: Record<LeadGenProviderId, string[]> = {
  apollo: ['APOLLO_API_KEY'],
  hunter: ['HUNTER_API_KEY'],
  pdl: ['PEOPLE_DATALAB_API_KEY', 'PDL_API_KEY'],
  prospeo: ['PROSPEO_API_KEY'],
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
