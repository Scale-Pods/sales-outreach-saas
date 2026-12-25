import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { BillingPlanSlug, getRazorpayClient } from '@/lib/email/billing/plans';
import { hasUnexpiredPaidPeriod, syncWorkspaceQuotasRow } from '@/lib/email/billing/quotas';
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
        { success: false, error: 'Only the workspace owner can cancel billing subscriptions.' },
        { status: 403 }
      );
    }

    const rateLimited = await enforceBillingRateLimit('rzp_cancel_sub', workspace.id, request);
    if (rateLimited) return rateLimited;

    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: {}, allowEmpty: true });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;
    const mode: 'cycle_end' | 'immediate' | 'resume' =
      body.mode === 'immediate' || body.mode === 'resume' ? body.mode : 'cycle_end';

    const admin = createAdminClient();
    const { data: subRow } = await admin
      .from('workspace_subscriptions')
      .select('*')
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (!subRow?.razorpay_subscription_id) {
      return NextResponse.json(
        { success: false, error: 'No active Razorpay subscription found.' },
        { status: 404 }
      );
    }

    const razorpay = getRazorpayClient();

    if (mode === 'resume') {
      // This only changes our own record. With a cancellation or plan change already booked at
      // Razorpay, saying "resumed" would be wrong: Razorpay would still carry it out.
      if (subRow.cancel_at_cycle_end || subRow.scheduled_plan_slug) {
        return NextResponse.json(
          {
            success: false,
            error: subRow.cancel_at_cycle_end
              ? 'Razorpay has already booked the end of this subscription. You can start a fresh one once this period ends.'
              : 'A plan change is booked for the end of this period. Choose "keep current plan" to withdraw it.',
          },
          { status: 409 }
        );
      }
      const fetched: any = await razorpay.subscriptions.fetch(subRow.razorpay_subscription_id);
      if (fetched?.status === 'cancelled' || fetched?.ended_at) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Razorpay already locked end-of-cycle cancellation for this mandate. You can start a fresh subscription once this cycle ends.',
          },
          { status: 400 }
        );
      }

      await admin
        .from('workspace_subscriptions')
        .update({
          cancel_at_cycle_end: false,
          scheduled_plan_slug: null,
          autopay_enabled: true,
          updated_at: new Date().toISOString(),
        })
        .eq('workspace_id', workspace.id);

      await recordAuditLog({
        workspaceId: workspace.id,
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'billing.subscription_resumed',
        resourceType: 'workspace_subscription',
        resourceId: subRow.razorpay_subscription_id,
        request,
      });

      return NextResponse.json({
        success: true,
        cancel_at_cycle_end: false,
        scheduled_plan_slug: null,
        subscription_status: subRow.subscription_status,
      });
    }

    const cancelAtCycleEnd = mode === 'cycle_end';
    try {
      // Razorpay Node SDK accepts raw boolean 2nd argument: true = cycle end, false = immediate
      await razorpay.subscriptions.cancel(subRow.razorpay_subscription_id, cancelAtCycleEnd);
    } catch (rzpErr: any) {
      const msg =
        rzpErr?.error?.description ||
        rzpErr?.description ||
        rzpErr?.message ||
        'Razorpay could not cancel this subscription.';
      console.error('[razorpay/cancel-subscription] Razorpay cancel error:', rzpErr);
      return NextResponse.json(
        {
          success: false,
          code: 'RAZORPAY_CANCEL_FAILED',
          error: `Razorpay rejected cancellation: ${msg}`,
        },
        { status: 502 }
      );
    }

    // Fetch authoritative Razorpay subscription state after cancelling
    const fetched: any = await razorpay.subscriptions.fetch(subRow.razorpay_subscription_id);
    const periodStart = fetched?.current_start
      ? new Date(Number(fetched.current_start) * 1000).toISOString()
      : subRow.current_period_start;
    const endedOrChargeTs = fetched?.ended_at || fetched?.charge_at || fetched?.current_end;
    const periodEnd = endedOrChargeTs
      ? new Date(Number(endedOrChargeTs) * 1000).toISOString()
      : subRow.current_period_end;

    const isImmediatelyCancelled = !cancelAtCycleEnd || fetched?.status === 'cancelled';

    if (isImmediatelyCancelled) {
      const keepPaidThroughPeriod = hasUnexpiredPaidPeriod({
        plan_slug: subRow.plan_slug,
        subscription_status: 'cancelled',
        current_period_end: periodEnd,
      });
      const nextPlanSlug: BillingPlanSlug = keepPaidThroughPeriod
        ? ((subRow.plan_slug as BillingPlanSlug) || 'free')
        : 'free';

      await admin
        .from('workspace_subscriptions')
        .update({
          plan_slug: nextPlanSlug,
          subscription_status: 'cancelled',
          current_period_start: periodStart,
          current_period_end: periodEnd,
          cancel_at_cycle_end: keepPaidThroughPeriod,
          scheduled_plan_slug: keepPaidThroughPeriod ? 'free' : null,
          autopay_enabled: false,
          razorpay_short_url: fetched?.short_url || subRow.razorpay_short_url || null,
          updated_at: new Date().toISOString(),
        })
        .eq('workspace_id', workspace.id);

      await syncWorkspaceQuotasRow(workspace.id, nextPlanSlug);

      await recordAuditLog({
        workspaceId: workspace.id,
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'billing.subscription_cancelled_immediately',
        resourceType: 'workspace_subscription',
        resourceId: subRow.razorpay_subscription_id,
        request,
        metadata: {
          mode,
          rzp_status: fetched?.status || 'cancelled',
          keep_paid_through_period: keepPaidThroughPeriod,
          plan_slug: nextPlanSlug,
        },
      });

      return NextResponse.json({
        success: true,
        mode: 'immediate',
        subscription_status: 'cancelled',
        plan_slug: nextPlanSlug,
        cancel_at_cycle_end: keepPaidThroughPeriod,
        current_period_end: periodEnd,
      });
    }

    // Cycle-end cancellation confirmed by Razorpay
    const cycleEndConfirmed = Boolean(
      fetched?.ended_at || fetched?.has_scheduled_changes || fetched?.status === 'cancelled'
    );
    if (!cycleEndConfirmed) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Razorpay did not confirm end-of-cycle cancellation yet. Please try immediate cancellation or Refresh to check status.',
        },
        { status: 502 }
      );
    }

    await admin
      .from('workspace_subscriptions')
      .update({
        cancel_at_cycle_end: true,
        scheduled_plan_slug: 'free',
        autopay_enabled: false,
        current_period_start: periodStart,
        current_period_end: periodEnd,
        razorpay_short_url: fetched?.short_url || subRow.razorpay_short_url || null,
        updated_at: new Date().toISOString(),
      })
      .eq('workspace_id', workspace.id);

    await syncWorkspaceQuotasRow(workspace.id, subRow.plan_slug as BillingPlanSlug);

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'billing.subscription_cancelled',
      resourceType: 'workspace_subscription',
      resourceId: subRow.razorpay_subscription_id,
      request,
      metadata: {
        mode: 'cycle_end',
        cancel_at_cycle_end: true,
        ended_at: fetched?.ended_at || null,
      },
    });

    return NextResponse.json({
      success: true,
      mode: 'cycle_end',
      subscription_status: fetched?.status || subRow.subscription_status,
      plan_slug: subRow.plan_slug,
      cancel_at_cycle_end: true,
      current_period_end: periodEnd,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('[razorpay/cancel-subscription] Error:', err);
    return NextResponse.json(
      { success: false, error: 'Unable to cancel subscription right now. Please try again.' },
      { status: 500 }
    );
  }
}
