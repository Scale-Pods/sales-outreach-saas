import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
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

    const webhookId = request.nextUrl.searchParams.get('webhookId') || undefined;
    const limit = parseInt(request.nextUrl.searchParams.get('limit') || '50', 10);

    let query = supabase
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
    console.error('GET /api/webhooks/deliveries error:', error);
    return safeApiError(error, { service: 'webhooks:deliveries', action: 'handler_error', fallbackMessage: 'Failed to fetch deliveries', request });
  }
}
