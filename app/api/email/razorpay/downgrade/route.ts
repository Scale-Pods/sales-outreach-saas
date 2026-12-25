import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { BILLING_PLANS, BillingPlanSlug, getRazorpayClient, getRazorpayPlanId, isPaidPlanSlug, isPlanSlug } from '@/lib/email/billing/plans';
import { PlanChangeError, scheduleDowngradeAtRazorpay, withdrawScheduledChange } from '@/lib/email/billing/plan-change';
import { enforceBillingRateLimit, isWorkspaceOwner } from '@/lib/email/billing/security';
import { readBoundedJson } from '@/lib/email/security';
import { recordAuditLog } from '@/lib/email/audit-log';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request, { verifyRevocation: true });
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    if (!isWorkspaceOwner(workspace, user.id)) {
      return NextResponse.json(
        { success: false, error: 'Only the workspace owner can schedule plan downgrades.' },
        { status: 403 }
      );
    }

    const rateLimited = await enforceBillingRateLimit('rzp_downgrade_sub', workspace.id, request);
    if (rateLimited) return rateLimited;

    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: {}, allowEmpty: true });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;
    const targetPlan = body.target_plan;

    const admin = createAdminClient();
    const { data: subRow } = await admin
      .from('workspace_subscriptions')
      .select('*')
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (body.action === 'cancel_scheduled') {
      if (subRow?.cancel_at_cycle_end) {
        return NextResponse.json(
          { success: false, error: 'This subscription is already set to end with the current period, and that cannot be undone. Subscribe again after it ends.' },
          { status: 400 }
        );
      }
      if (subRow?.razorpay_subscription_id && subRow.scheduled_plan_slug) {
        await withdrawScheduledChange(getRazorpayClient(), subRow.razorpay_subscription_id);
      }
      await admin
        .from('workspace_subscriptions')
        .update({
          scheduled_plan_slug: null,
          updated_at: new Date().toISOString(),
        })
        .eq('workspace_id', workspace.id);

      await recordAuditLog({
        workspaceId: workspace.id,
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'billing.downgrade_cancelled',
        resourceType: 'workspace_subscription',
        resourceId: subRow?.razorpay_subscription_id || workspace.id,
        request,
      });

      return NextResponse.json({ success: true, scheduled_plan_slug: null });
    }

    if (!isPlanSlug(targetPlan)) {
      return NextResponse.json(
        { success: false, error: 'Invalid target_plan specified.' },
        { status: 400 }
      );
    }

    const currentSlug = (subRow?.plan_slug as BillingPlanSlug) || 'free';
    const currentPlan = BILLING_PLANS[currentSlug] || BILLING_PLANS.free;
    const nextPlan = BILLING_PLANS[targetPlan];

    if (!subRow || !['active', 'authenticated', 'pending'].includes(subRow.subscription_status)) {
      return NextResponse.json(
        { success: false, error: 'No active paid subscription to downgrade.' },
        { status: 400 }
      );
    }

    if (nextPlan.rank >= currentPlan.rank) {
      return NextResponse.json(
        { success: false, error: 'Target plan must be lower than your current plan to schedule a downgrade.' },
        { status: 400 }
      );
    }

    if (subRow.cancel_at_cycle_end) {
      return NextResponse.json(
        { success: false, error: 'This subscription is already set to end with the current period. Subscribe to the plan you want after it ends.' },
        { status: 400 }
      );
    }
    if (!subRow.razorpay_subscription_id) {
      return NextResponse.json({ success: false, error: 'No Razorpay subscription found to change.' }, { status: 400 });
    }

    // Razorpay is changed first: the app must never show a downgrade that billing doesn't know about.
    const how = await scheduleDowngradeAtRazorpay({
      razorpay: getRazorpayClient(),
      subscriptionId: subRow.razorpay_subscription_id,
      targetPlanId: isPaidPlanSlug(targetPlan) ? getRazorpayPlanId(targetPlan) : null,
      confirmCancel: body.confirm_cancel === true,
      paymentMethod: subRow.payment_method_type,
    });

    const { error: saveErr } = await admin
      .from('workspace_subscriptions')
      .update({
        scheduled_plan_slug: targetPlan,
        ...(how === 'cancel_at_period_end' ? { cancel_at_cycle_end: true, autopay_enabled: false } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('workspace_id', workspace.id);
    if (saveErr) throw new Error(saveErr.message);

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'billing.downgrade_scheduled',
      resourceType: 'workspace_subscription',
      resourceId: subRow.razorpay_subscription_id || workspace.id,
      request,
      metadata: {
        from_plan: currentSlug,
        scheduled_plan_slug: targetPlan,
        effective_at: subRow.current_period_end,
        how,
      },
    });

    return NextResponse.json({
      success: true,
      scheduled_plan_slug: targetPlan,
      effective_at: subRow.current_period_end || null,
      how,
    });
  } catch (err: any) {
    if (err instanceof PlanChangeError) {
      return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: err.status });
    }
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('[razorpay/downgrade] Error:', err);
    return NextResponse.json(
      { success: false, error: 'Unable to schedule plan change right now.' },
      { status: 500 }
    );
  }
}
