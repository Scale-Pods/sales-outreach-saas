import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { enforceBillingRateLimit } from '@/lib/email/billing/security';
import { reconcileSubscription } from '@/lib/email/billing/sync';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const rateLimited = await enforceBillingRateLimit('rzp_sync', workspace.id, request);
    if (rateLimited) return rateLimited;

    const result = await reconcileSubscription(workspace.id);
    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    if (err?.statusCode === 403) {
      return NextResponse.json(
        { success: false, error: err.message || 'Subscription isolation check failed.' },
        { status: 403 }
      );
    }
    console.error('[razorpay/sync] Error:', err);
    return NextResponse.json(
      { success: false, error: 'Unable to sync subscription status right now.' },
      { status: 500 }
    );
  }
}
