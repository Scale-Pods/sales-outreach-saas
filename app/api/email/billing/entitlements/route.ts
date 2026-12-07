import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { BILLING_PLANS } from '@/lib/email/billing/plans';
import { getWorkspaceEntitlements } from '@/lib/email/billing/quotas';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const entitlements = await getWorkspaceEntitlements(workspace.id);
    const isOwner = workspace.owner_id === user.id;

    const {
      last_webhook_event_at: _omitLastWebhookEventAt,
      razorpay_short_url,
      razorpay_customer_id,
      ...publicSubFields
    } = (entitlements.subscription || {}) as Record<string, any>;

    const scopedEntitlements = {
      ...entitlements,
      subscription: {
        ...publicSubFields,
        razorpay_short_url: isOwner ? (razorpay_short_url ?? null) : null,
        razorpay_customer_id: isOwner ? (razorpay_customer_id ?? null) : null,
      },
    };

    return NextResponse.json({
      success: true,
      entitlements: scopedEntitlements,
      plans: Object.values(BILLING_PLANS),
      is_owner: isOwner,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'billing:entitlements', action: 'handler_error', fallbackMessage: 'Failed to load billing entitlements', request });
  }
}
