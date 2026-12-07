import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { isPlanSlug } from '@/lib/email/billing/plans';
import { calculatePlanChangePreview } from '@/lib/email/billing/proration';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const targetPlan = request.nextUrl.searchParams.get('target_plan');
    if (!isPlanSlug(targetPlan)) {
      return NextResponse.json(
        { success: false, error: 'Invalid target_plan parameter' },
        { status: 400 }
      );
    }

    const preview = await calculatePlanChangePreview(workspace.id, targetPlan);
    return NextResponse.json({
      success: true,
      preview,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('[razorpay/preview-plan-change] Error:', err);
    return NextResponse.json(
      { success: false, error: 'Unable to calculate plan change preview.' },
      { status: 500 }
    );
  }
}
