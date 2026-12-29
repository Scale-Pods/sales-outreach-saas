import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError, requireWorkspaceRole } from '@/lib/email/workspace';
import { requirePlanFeature } from '@/lib/email/billing/quotas';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { recordWorkspaceAuditLog } from '@/lib/email/workspace-audit';
import {
  API_KEY_SCOPES,
  API_KEY_SCOPE_LABELS,
  MAX_ACTIVE_API_KEYS,
  createApiKey,
  listApiKeys,
  publicApiKey,
  revokeApiKey,
  validateApiKeyInput,
} from '@/lib/email/api-keys';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NEEDS_UPDATE = 'API keys need a database update first.';

async function guard(request: NextRequest, action: string) {
  const { supabase, user } = await getSessionUser(request);
  if (!user) return { response: NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 }) };
  const workspace = await getActiveWorkspace(supabase, user, request);
  const featureGate = await requirePlanFeature(workspace.id, 'webhooks_api');
  if (featureGate) return { response: featureGate };
  const access = await requireWorkspaceRole(supabase, workspace, user.id, ['owner', 'admin'], action);
  if (!access.authorized) return { response: access.response };
  return { user, workspace };
}

/** GET /api/email/api-keys: the workspace's keys (owners and admins). */
export async function GET(request: NextRequest) {
  try {
    const g = await guard(request, 'Viewing API keys');
    if ('response' in g) return g.response;
    const { available, keys } = await listApiKeys(createAdminClient(), g.workspace.id);
    return NextResponse.json({
      success: true,
      available,
      keys: keys.map(publicApiKey),
      scopes: API_KEY_SCOPES.map((s) => ({ scope: s, label: API_KEY_SCOPE_LABELS[s] })),
      max_active: MAX_ACTIVE_API_KEYS,
    });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'api_keys', action: 'list', fallbackMessage: 'Failed to load API keys', request });
  }
}

/** POST /api/email/api-keys { name, scopes? }: makes a key. The full key is in this answer only. */
export async function POST(request: NextRequest) {
  try {
    const g = await guard(request, 'Creating API keys');
    if ('response' in g) return g.response;
    const limited = await enforcePersistentRateLimit({
      namespace: 'api_keys_create',
      limit: 10,
      windowMs: 60 * 60_000,
      userId: g.workspace.id,
      request,
    });
    if (limited) return limited;

    const body = await readBoundedJson<Record<string, any>>(request, { input: { names: { name: 'Key name' }, limits: { name: 80 } }, maxBytes: 4 * 1024 });
    if (!body.ok) return body.response;
    const input = validateApiKeyInput(body.data);
    if (!input.ok) return NextResponse.json({ success: false, error: input.error }, { status: 400 });

    const made = await createApiKey(createAdminClient(), {
      workspaceId: g.workspace.id,
      userId: g.user.id,
      name: input.value.name,
      scopes: input.value.scopes,
    });
    if (!made.ok) {
      return NextResponse.json(
        { success: false, error: made.reason === 'missing_table' ? NEEDS_UPDATE : made.error },
        { status: 409 }
      );
    }

    await recordWorkspaceAuditLog({
      workspaceId: g.workspace.id,
      actorUserId: g.user.id,
      userName: g.user.email || null,
      activityType: 'api_key.created',
      request,
      apiKeyId: made.row.id,
      details: { name: made.row.name, prefix: made.row.key_prefix, scopes: made.row.scopes },
    });

    return NextResponse.json({ success: true, key: made.key, api_key: publicApiKey(made.row) }, { status: 201 });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'api_keys', action: 'create', fallbackMessage: 'Failed to create the API key', request });
  }
}

/** DELETE /api/email/api-keys?id=<key id>: revokes a key. Requests with it stop working at once. */
export async function DELETE(request: NextRequest) {
  try {
    const g = await guard(request, 'Revoking API keys');
    if ('response' in g) return g.response;
    const id = new URL(request.url).searchParams.get('id') || '';
    if (!UUID.test(id)) return NextResponse.json({ success: false, error: 'Missing or invalid key id' }, { status: 400 });

    const revoked = await revokeApiKey(createAdminClient(), { workspaceId: g.workspace.id, keyId: id, userId: g.user.id });
    if (!revoked.ok) {
      if (revoked.reason === 'missing_table') {
        return NextResponse.json({ success: false, error: NEEDS_UPDATE }, { status: 409 });
      }
      return NextResponse.json({ success: false, error: 'Key not found or already revoked' }, { status: 404 });
    }

    await recordWorkspaceAuditLog({
      workspaceId: g.workspace.id,
      actorUserId: g.user.id,
      userName: g.user.email || null,
      activityType: 'api_key.revoked',
      request,
      apiKeyId: revoked.row.id,
      details: { name: revoked.row.name, prefix: revoked.row.key_prefix },
    });

    return NextResponse.json({ success: true, api_key: publicApiKey(revoked.row) });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'api_keys', action: 'revoke', fallbackMessage: 'Failed to revoke the API key', request });
  }
}
