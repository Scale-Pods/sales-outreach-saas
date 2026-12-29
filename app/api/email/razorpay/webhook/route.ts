import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import {
  BillingPlanSlug,
  getPlanSlugByRazorpayPlanId,
  isPaidPlanSlug,
} from '@/lib/email/billing/plans';
import { SubscriptionStatus, hasUnexpiredPaidPeriod, syncWorkspaceQuotasRow } from '@/lib/email/billing/quotas';
import { extractSafePaymentMetadata, upsertWorkspaceInvoice } from '@/lib/email/billing/invoices';
import { finalizeReplacedSubscription } from '@/lib/email/billing/sync';
import { grantPaidCycle } from '@/lib/email/billing/plan-credits';
import { recordAuditLog } from '@/lib/email/audit-log';
import { recordBillingWebhookEvent, recordOpsErrorEvent } from '@/lib/email/ops-telemetry';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_WEBHOOK_BYTES = 256 * 1024; // 256 KB

function verifyWebhookSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(signature.trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  // If applying an event fails after it was marked as seen, forget that, so Razorpay's retry is applied.
  const seen: { eventId?: string } = {};
  try {
    return await handleEvent(request, seen);
  } catch (e: any) {
    console.error('[razorpay/webhook] apply failed:', e?.message || e);
    if (seen.eventId) await createAdminClient().from('razorpay_webhook_events').delete().eq('event_id', seen.eventId);
    // Keep a record so the failure shows in the admin ops log.
    await recordOpsErrorEvent({
      source: 'api',
      route: '/api/email/razorpay/webhook',
      statusCode: 500,
      errorCode: 'razorpay_webhook_unhandled',
      message: e?.message || String(e),
    });
    return NextResponse.json({ ok: false, error: 'Webhook processing error' }, { status: 500 });
  }
}

async function handleEvent(request: NextRequest, seen: { eventId?: string }) {
  const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  if (!webhookSecret) {
    // Leave a trace: with no secret every delivery fails, and Razorpay disables
    // the webhook after 24 hours. One row per event (same body = same row).
    const rawBody = await request.text().catch(() => '');
    const bodyHash = crypto.createHash('sha256').update(rawBody).digest('hex').slice(0, 24);
    let claimed = '';
    try {
      claimed = String(JSON.parse(rawBody)?.event || '').slice(0, 60);
    } catch {
      claimed = '';
    }
    await recordBillingWebhookEvent({
      razorpayEventId: `no_secret_${bodyHash}`,
      rawBody,
      eventType: 'webhook_secret_missing',
      workspaceId: null,
      rawPayload: { claimed_event: claimed || null, body_bytes: Buffer.byteLength(rawBody, 'utf8') },
      signatureValid: false,
      errorMessage: 'RAZORPAY_WEBHOOK_SECRET is not set on this deployment',
    });
    return NextResponse.json(
      { ok: false, error: 'Webhook verification is not configured.' },
      { status: 503 }
    );
  }

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_WEBHOOK_BYTES) {
    return NextResponse.json(
      { ok: false, error: 'Webhook payload exceeds 256 KB limit.' },
      { status: 413 }
    );
  }

  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_WEBHOOK_BYTES) {
    return NextResponse.json(
      { ok: false, error: 'Webhook payload exceeds 256 KB limit.' },
      { status: 413 }
    );
  }

  const signature = request.headers.get('x-razorpay-signature');
  const headerEventId = (request.headers.get('x-razorpay-event-id') || '').trim();
  let parsedForTelemetry: Record<string, any> = {};
  try {
    parsedForTelemetry = JSON.parse(rawBody);
  } catch {
    parsedForTelemetry = {};
  }

  if (!verifyWebhookSignature(rawBody, signature, webhookSecret)) {
    // Unsigned bodies are untrusted: never reuse the sender's event id (it could overwrite
    // the record of a real event) and never store their payload. Keep only a small summary.
    const bodyHash = crypto.createHash('sha256').update(rawBody).digest('hex').slice(0, 24);
    await recordBillingWebhookEvent({
      razorpayEventId: `invalid_sig_${bodyHash}`,
      rawBody,
      eventType: 'invalid_signature',
      workspaceId: null,
      rawPayload: {
        claimed_event: String(parsedForTelemetry?.event || '').slice(0, 60) || null,
        claimed_event_id: headerEventId ? headerEventId.slice(0, 60) : null,
        body_bytes: Buffer.byteLength(rawBody, 'utf8'),
        has_signature_header: Boolean(signature),
      },
      signatureValid: false,
      errorMessage: 'Invalid webhook signature',
    });
    return NextResponse.json({ ok: false, error: 'Invalid webhook signature' }, { status: 400 });
  }

  let event: any;
  try {
    event = JSON.parse(rawBody);
  } catch {
    await recordBillingWebhookEvent({
      razorpayEventId: headerEventId || null,
      rawBody,
      eventType: 'invalid_json',
      workspaceId: null,
      rawPayload: { raw_parse_error: true },
      signatureValid: true,
      errorMessage: 'Invalid JSON payload',
    });
    return NextResponse.json({ ok: false, error: 'Invalid JSON payload' }, { status: 400 });
  }

  const eventType = String(event?.event || '');
  const eventCreatedAt = Number(event?.created_at || 0);
  const subEntity = event?.payload?.subscription?.entity || null;
  const payEntity = event?.payload?.payment?.entity || null;
  const invEntity = event?.payload?.invoice?.entity || null;

  const subNotesApp = subEntity?.notes?.app;
  const payNotesApp = payEntity?.notes?.app;
  const invNotesApp = invEntity?.notes?.app;
  const subscriptionId: string | null =
    subEntity?.id || payEntity?.subscription_id || invEntity?.subscription_id || null;

  // Shared Razorpay account isolation: ignore any event not belonging to sales_saas
  const isSalesSaasApp =
    subNotesApp === 'sales_saas' || payNotesApp === 'sales_saas' || invNotesApp === 'sales_saas';
  if (!isSalesSaasApp || !subscriptionId) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const admin = createAdminClient();
  let { data: subRow } = await admin
    .from('workspace_subscriptions')
    .select('*')
    .eq('razorpay_subscription_id', subscriptionId)
    .maybeSingle();

  const replacesSubId =
    subEntity?.notes?.replaces_subscription_id || payEntity?.notes?.replaces_subscription_id || null;
  const notesWorkspaceId =
    subEntity?.notes?.workspace_id || payEntity?.notes?.workspace_id || null;
  let isUpgradeReplacement = false;

  const UPGRADE_ACTIVATION_EVENTS = new Set([
    'subscription.authenticated',
    'subscription.activated',
    'subscription.charged',
    'invoice.paid',
  ]);

  if (!subRow && replacesSubId && notesWorkspaceId && UPGRADE_ACTIVATION_EVENTS.has(eventType)) {
    const { data: replacedRow } = await admin
      .from('workspace_subscriptions')
      .select('*')
      .eq('workspace_id', notesWorkspaceId)
      .eq('razorpay_subscription_id', replacesSubId)
      .maybeSingle();
    if (replacedRow) {
      subRow = replacedRow;
      isUpgradeReplacement = true;
    }
  }

  const resolvedWorkspaceId: string | null = subRow?.workspace_id || notesWorkspaceId || null;

  if (!subRow) {
    await recordBillingWebhookEvent({
      razorpayEventId: headerEventId || null,
      rawBody,
      eventType,
      workspaceId: resolvedWorkspaceId,
      rawPayload: event,
      signatureValid: true,
      errorMessage: 'Subscription row not found; ignored',
    });
    return NextResponse.json({ ok: true, ignored: true });
  }

  // A charge adds that billing period's credits. This runs before the order and duplicate checks because it
  // is safe to repeat (once per subscription and period), and a charge arriving late must still count.
  if (eventType === 'subscription.charged' && subEntity?.current_start) {
    const mapped = getPlanSlugByRazorpayPlanId(subEntity.plan_id);
    const paidPlan =
      mapped !== 'free' ? mapped : isPaidPlanSlug(subEntity.notes?.plan_slug) ? subEntity.notes.plan_slug : subRow.plan_slug;
    await grantPaidCycle(
      {
        workspaceId: subRow.workspace_id,
        planSlug: paidPlan,
        subscriptionId,
        periodStart: new Date(Number(subEntity.current_start) * 1000),
        periodEnd: subEntity.current_end ? new Date(Number(subEntity.current_end) * 1000) : null,
      },
      admin
    );
  }

  // Out-of-order webhook guard: ignore stale events older than last applied event
  const lastEventAt = Number(subRow.last_webhook_event_at || 0);
  if (eventCreatedAt > 0 && lastEventAt > 0 && eventCreatedAt < lastEventAt) {
    await recordBillingWebhookEvent({
      razorpayEventId: headerEventId || null,
      rawBody,
      eventType,
      workspaceId: subRow.workspace_id,
      rawPayload: event,
      signatureValid: true,
      errorMessage: 'Stale out-of-order webhook ignored',
    });
    return NextResponse.json({ ok: true, stale: true });
  }

  // Strict webhook idempotency via x-razorpay-event-id
  const eventId = headerEventId;
  if (eventId) {
    const { data: insertedEvent, error: dedupErr } = await admin
      .from('razorpay_webhook_events')
      .upsert(
        {
          event_id: eventId,
          event_type: eventType,
          subscription_id: subscriptionId,
        },
        { onConflict: 'event_id', ignoreDuplicates: true }
      )
      .select('event_id');

    if (dedupErr) {
      console.error('[razorpay/webhook] Dedup insert error:', dedupErr);
      await recordBillingWebhookEvent({
        razorpayEventId: eventId,
        rawBody,
        eventType,
        workspaceId: subRow.workspace_id,
        rawPayload: event,
        signatureValid: true,
        errorMessage: dedupErr.message || 'Webhook dedup insert error',
      });
      return NextResponse.json({ ok: false, error: 'Webhook processing error' }, { status: 500 });
    }
    if (!insertedEvent || insertedEvent.length === 0) {
      await recordBillingWebhookEvent({
        razorpayEventId: eventId,
        rawBody,
        eventType,
        workspaceId: subRow.workspace_id,
        rawPayload: event,
        signatureValid: true,
        errorMessage: null,
      });
      return NextResponse.json({ ok: true, duplicate: true });
    }
    seen.eventId = eventId;
  }

  const nowIso = new Date().toISOString();
  const periodStart = subEntity?.current_start
    ? new Date(Number(subEntity.current_start) * 1000).toISOString()
    : subRow.current_period_start;
  const periodEnd = subEntity?.current_end
    ? new Date(Number(subEntity.current_end) * 1000).toISOString()
    : subRow.current_period_end;

  let nextStatus: SubscriptionStatus = subRow.subscription_status;
  let nextPlanSlug: BillingPlanSlug = subRow.plan_slug;
  let nextPlanId: string | null = subRow.razorpay_plan_id;
  let nextSubId: string = subRow.razorpay_subscription_id || subscriptionId;
  let nextScheduledSlug: BillingPlanSlug | null = subRow.scheduled_plan_slug || null;
  let nextCancelAtCycleEnd: boolean = Boolean(subRow.cancel_at_cycle_end);
  let nextAutopayEnabled: boolean = subRow.autopay_enabled ?? true;
  let nextRetryCount: number = Number(subRow.retry_count || 0);
  let lastError: string | null = subRow.last_payment_error;
  let effectiveQuotaSlug: BillingPlanSlug = subRow.plan_slug;

  if (isUpgradeReplacement && subEntity?.notes?.plan_slug && isPaidPlanSlug(subEntity.notes.plan_slug)) {
    nextSubId = subscriptionId;
    nextPlanSlug = subEntity.notes.plan_slug;
    nextPlanId = subEntity.plan_id || nextPlanId;
    nextScheduledSlug = null;
    nextCancelAtCycleEnd = false;
  }

  if (
    [
      'subscription.authenticated',
      'subscription.activated',
      'subscription.charged',
      'subscription.resumed',
      'invoice.paid',
    ].includes(eventType)
  ) {
    nextStatus = 'active';
    lastError = null;
    nextRetryCount = 0;
    nextAutopayEnabled = !subEntity?.ended_at;
    if (subEntity?.ended_at) {
      nextCancelAtCycleEnd = true;
    }
    // The plan Razorpay is charging for: a downgrade scheduled for this period has now taken effect.
    const chargedPlan = getPlanSlugByRazorpayPlanId(subEntity?.plan_id);
    if (chargedPlan !== 'free' && !isUpgradeReplacement) {
      nextPlanSlug = chargedPlan;
      nextPlanId = String(subEntity.plan_id);
      if (nextScheduledSlug === chargedPlan) nextScheduledSlug = null;
    }
    effectiveQuotaSlug = nextPlanSlug;
  } else if (eventType === 'subscription.pending' || eventType === 'payment.failed') {
    nextStatus = 'pending';
    nextRetryCount = nextRetryCount + 1;
    nextAutopayEnabled = true;
    lastError =
      payEntity?.error_description ||
      payEntity?.error_reason ||
      'Payment failed — Razorpay Autopay will retry automatically.';
    effectiveQuotaSlug = nextPlanSlug;
  } else if (
    [
      'subscription.halted',
      'subscription.cancelled',
      'subscription.paused',
      'subscription.completed',
    ].includes(eventType)
  ) {
    nextStatus = eventType.split('.')[1] as SubscriptionStatus;
    nextAutopayEnabled = false;
    if (eventType === 'subscription.cancelled') {
      const keepPaid = hasUnexpiredPaidPeriod({
        plan_slug: nextPlanSlug,
        subscription_status: 'cancelled',
        current_period_end: periodEnd,
      });
      nextCancelAtCycleEnd = keepPaid;
      nextScheduledSlug = keepPaid ? (subRow.cancel_at_cycle_end && nextScheduledSlug) || 'free' : null;
      effectiveQuotaSlug = keepPaid ? nextPlanSlug : 'free';
    } else {
      if (eventType === 'subscription.halted') {
        lastError = 'Subscription halted after payment retries failed.';
      }
      effectiveQuotaSlug = 'free';
    }
  } else if (eventType === 'subscription.updated') {
    if (subEntity?.plan_id) {
      nextPlanId = String(subEntity.plan_id);
      nextPlanSlug = getPlanSlugByRazorpayPlanId(nextPlanId);
      if (nextScheduledSlug === nextPlanSlug) nextScheduledSlug = null;
      effectiveQuotaSlug =
        nextStatus === 'active' || nextStatus === 'authenticated' || nextStatus === 'pending'
          ? nextPlanSlug
          : 'free';
    }
  }

  const safePaymentMeta = extractSafePaymentMetadata(payEntity);

  const { error: applyErr } = await admin
    .from('workspace_subscriptions')
    .update({
      plan_slug: nextPlanSlug,
      subscription_status: nextStatus,
      razorpay_subscription_id: nextSubId,
      razorpay_plan_id: nextPlanId,
      current_period_start: periodStart,
      current_period_end: periodEnd,
      cancel_at_cycle_end: nextCancelAtCycleEnd,
      scheduled_plan_slug: nextScheduledSlug,
      autopay_enabled: nextAutopayEnabled,
      retry_count: nextRetryCount,
      razorpay_short_url: subEntity?.short_url || subRow.razorpay_short_url || null,
      ...(safePaymentMeta.payment_method_type
        ? {
            payment_method_type: safePaymentMeta.payment_method_type,
            payment_method_label: safePaymentMeta.payment_method_label,
          }
        : {}),
      last_payment_error: lastError,
      last_webhook_event_at: Math.max(lastEventAt, eventCreatedAt),
      updated_at: nowIso,
    })
    .eq('workspace_id', subRow.workspace_id);
  if (applyErr) throw new Error(applyErr.message);

  await syncWorkspaceQuotasRow(subRow.workspace_id, effectiveQuotaSlug);

  if (isUpgradeReplacement && replacesSubId) {
    await finalizeReplacedSubscription({
      workspaceId: subRow.workspace_id,
      oldSubscriptionId: replacesSubId,
      newSubscriptionId: subscriptionId,
      prorationCreditPaise: Number(subEntity?.notes?.proration_credit_paise || 0),
    });
  }

  if (['subscription.charged', 'invoice.paid'].includes(eventType)) {
    const rawAmount =
      typeof payEntity?.amount === 'number'
        ? payEntity.amount
        : typeof invEntity?.amount_paid === 'number'
        ? invEntity.amount_paid
        : undefined;
    await upsertWorkspaceInvoice({
      workspaceId: subRow.workspace_id,
      planSlug: nextPlanSlug,
      razorpayInvoiceId: invEntity?.id || payEntity?.invoice_id || null,
      razorpayPaymentId: payEntity?.id || null,
      totalPaise: rawAmount,
      creditAppliedPaise: Number(subEntity?.notes?.proration_credit_paise || 0),
      status: 'paid',
      hostedUrl: invEntity?.short_url || subEntity?.short_url || null,
      issuedAtIso:
        eventCreatedAt > 0 ? new Date(eventCreatedAt * 1000).toISOString() : nowIso,
    });
  }

  await recordBillingWebhookEvent({
    razorpayEventId: eventId || null,
    rawBody,
    eventType,
    workspaceId: subRow.workspace_id,
    rawPayload: event,
    signatureValid: true,
    processedAt: nowIso,
    errorMessage: lastError || null,
  });

  await recordAuditLog({
    workspaceId: subRow.workspace_id,
    action:
      eventType === 'payment.failed' || eventType === 'subscription.pending'
        ? 'billing.payment_failed'
        : 'billing.webhook_applied',
    resourceType: 'workspace_subscription',
    resourceId: nextSubId,
    request,
    metadata: { event_type: eventType, subscription_status: nextStatus, plan_slug: nextPlanSlug },
  });

  return NextResponse.json({
    ok: true,
    event_type: eventType,
    subscription_status: nextStatus,
  });
}
