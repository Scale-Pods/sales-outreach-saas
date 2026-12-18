/**
 * Shared checks for the public API (/api/v1/*): the API key and its permission,
 * the workspace plan, and a per-key rate limit.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { requirePlanFeature } from '@/lib/email/billing/quotas';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { authenticateApiKey, type ApiKeyScope } from '@/lib/email/api-keys';

/** Requests per minute for one key on one endpoint. */
export const PUBLIC_API_RATE_LIMIT = 60;

export type PublicApiContext = { admin: any; workspaceId: string; keyId: string };

export async function requirePublicApiKey(
  request: NextRequest,
  scope: ApiKeyScope,
  endpoint: string
): Promise<{ ok: true; ctx: PublicApiContext } | { ok: false; response: NextResponse }> {
  const admin = createAdminClient();
  const auth = await authenticateApiKey(admin, request, scope);
  if (!auth.ok) {
    return { ok: false, response: NextResponse.json({ success: false, error: auth.error }, { status: auth.status }) };
  }
  const featureGate = await requirePlanFeature(auth.workspaceId, 'webhooks_api');
  if (featureGate) return { ok: false, response: featureGate };
  const limited = await enforcePersistentRateLimit({
    namespace: `api_v1:${endpoint}`,
    limit: PUBLIC_API_RATE_LIMIT,
    windowMs: 60_000,
    userId: auth.keyId,
    request,
  });
  if (limited) return { ok: false, response: limited };
  return { ok: true, ctx: { admin, workspaceId: auth.workspaceId, keyId: auth.keyId } };
}
