import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError, requireWorkspaceRole } from '@/lib/email/workspace';
import { requirePlanFeature } from '@/lib/email/billing/quotas';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'webhooks_api');
    if (featureGate) return featureGate;

    const guard = await requireWorkspaceRole(supabase, workspace, user.id, ['owner', 'admin'], 'Viewing webhook deliveries');
    if (!guard.authorized) return guard.response;

    const webhookId = request.nextUrl.searchParams.get('webhookId') || undefined;
    const rawLimit = parseInt(request.nextUrl.searchParams.get('limit') || '50', 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 200) : 50;

    let query = createAdminClient()
      .from('webhook_deliveries')
      .select('*, webhooks(name, url)')
      .eq('workspace_id', workspace.id)
      .order('delivered_at', { ascending: false })
      .limit(limit);

    if (webhookId) {
      query = query.eq('webhook_id', webhookId);
    }

    const { data: deliveries, error } = await query;

    if (error) {
      return safeApiError(error, { service: 'webhooks:deliveries', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({
      success: true,
      deliveries: deliveries || [],
      count: deliveries?.length || 0,
    });
  } catch (error: any) {
    const wsErr = handleWorkspaceError(error);
    if (wsErr) return wsErr;
    console.error('GET /api/webhooks/deliveries error:', error);
    return safeApiError(error, { service: 'webhooks:deliveries', action: 'handler_error', fallbackMessage: 'Failed to fetch deliveries', request });
  }
}
