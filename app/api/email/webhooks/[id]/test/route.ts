import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import {
  getActiveWorkspace,
  handleWorkspaceError,
  requireWorkspaceRole,
} from '@/lib/email/workspace';
import { deliverWebhook, WebhookRecord } from '@/lib/email/supabase-webhooks';
import { requirePlanFeature } from '@/lib/email/billing/quotas';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'webhooks_api');
    if (featureGate) return featureGate;

    const guard = await requireWorkspaceRole(
      supabase,
      workspace,
      user.id,
      ['owner', 'admin'],
      'Testing webhooks'
    );
    if (!guard.authorized) return guard.response;

    const { data: webhook, error: fetchErr } = await createAdminClient()
      .from('webhooks')
      .select('*')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .single();

    if (fetchErr || !webhook) {
      return NextResponse.json({ success: false, error: 'Webhook not found' }, { status: 404 });
    }

    const testPayload = {
      test: true,
      message: 'ScalePods test webhook delivery ping',
      workspace_id: workspace.id,
      timestamp: Date.now(),
    };

    const delivery = await deliverWebhook(webhook as WebhookRecord, 'ping', testPayload, { retry: false });

    return NextResponse.json({
      success: delivery.success,
      delivery,
    });
  } catch (error: any) {
    const wsErr = handleWorkspaceError(error);
    if (wsErr) return wsErr;
    console.error('POST /api/webhooks/[id]/test error:', error);
    return safeApiError(error, { service: 'webhooks:[id]:test', action: 'handler_error', fallbackMessage: 'Failed to test webhook', request });
  }
}
