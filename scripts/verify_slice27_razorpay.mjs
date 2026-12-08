import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import {
  assertCanAddInbox,
  canDispatchForWorkspace,
  getDispatchInboxPolicyForWorkspace,
  getWorkspaceEntitlements,
} from '../lib/email/billing/quotas';
import { calculatePlanChangePreview } from '../lib/email/billing/proration';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
const WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET;
const BASE_URL = (process.env.QA_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');

assert(SUPABASE_URL && ANON_KEY && SERVICE_KEY, 'Supabase credentials missing');
assert(WEBHOOK_SECRET, 'RAZORPAY_WEBHOOK_SECRET missing');

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function signWebhook(rawBody) {
  return crypto.createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest('hex');
}

async function sendWebhook(payloadObj, eventId, signatureOverride = null) {
  const rawBody = JSON.stringify(payloadObj);
  const sig = signatureOverride ?? signWebhook(rawBody);
  const res = await fetch(`${BASE_URL}/api/email/razorpay/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': sig,
      ...(eventId ? { 'x-razorpay-event-id': eventId } : {}),
    },
    body: rawBody,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function main() {
  const runId = crypto.randomBytes(4).toString('hex');
  const email = `verify-27-${runId}@scalepods-test.local`;
  const password = `Pass!${runId}99`;
  let userId = null;
  let memberUserId = null;
  let workspaceId = null;
  let crossTenantWsId = null;
  const testEventIds = [];

  try {
    // 1. Seed isolated [VERIFY 27] user & workspace
    const { data: u } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    userId = u.user.id;
    await admin.from('workspaces').delete().eq('owner_id', userId);

    const { data: ws } = await admin
      .from('workspaces')
      .insert({ name: `[VERIFY 27] ${runId}`, owner_id: userId })
      .select()
      .single();
    workspaceId = ws.id;
    await admin.from('workspace_members').insert({ workspace_id: workspaceId, user_id: userId, role: 'owner' });

    const subId = `sub_test_${runId}`;
    await admin.from('workspace_subscriptions').insert({
      workspace_id: workspaceId,
      plan_slug: 'pro_monthly',
      subscription_status: 'created',
      razorpay_subscription_id: subId,
      razorpay_plan_id: process.env.RAZORPAY_PLAN_PRO_MONTHLY || 'plan_pro_test',
    });

    // TEST 1: Invalid webhook signature -> 400
    const badSigRes = await sendWebhook(
      { event: 'subscription.charged', payload: { subscription: { entity: { id: subId, notes: { app: 'sales_saas' } } } } },
      `evt_bad_${runId}`,
      '0000000000000000000000000000000000000000000000000000000000000000'
    );
    assert.equal(badSigRes.status, 400, `Expected 400 for invalid signature, got ${badSigRes.status}`);
    console.log('✓ Test 1 passed: Invalid webhook signature rejected with HTTP 400');

    // TEST 2: Valid signature for foreign app (notes.app = "hr_saas") -> 200 { ignored: true } with 0 DB writes
    const foreignEventId = `evt_hr_${runId}`;
    const foreignRes = await sendWebhook(
      {
        event: 'subscription.charged',
        payload: {
          subscription: {
            entity: {
              id: subId,
              notes: { app: 'hr_saas' },
            },
          },
        },
      },
      foreignEventId
    );
    assert.equal(foreignRes.status, 200);
    assert.equal(foreignRes.json.ignored, true);
    const { data: foreignEventRow } = await admin
      .from('razorpay_webhook_events')
      .select('event_id')
      .eq('event_id', foreignEventId)
      .maybeSingle();
    assert.equal(foreignEventRow, null, 'Foreign app event must not write to razorpay_webhook_events');
    console.log('✓ Test 2 passed: Foreign app (hr_saas) webhook ignored with 0 DB writes');

    // TEST 3: Valid subscription.charged -> active; replay same x-razorpay-event-id -> 200 { duplicate: true }
    const chargedEventId = `evt_charged_${runId}`;
    testEventIds.push(chargedEventId);
    const nowSec = Math.floor(Date.now() / 1000);
    const chargedPayload = {
      event: 'subscription.charged',
      payload: {
        subscription: {
          entity: {
            id: subId,
            current_start: nowSec,
            current_end: nowSec + 30 * 86400,
            notes: { app: 'sales_saas', workspace_id: workspaceId },
          },
        },
      },
    };
    const chargedRes = await sendWebhook(chargedPayload, chargedEventId);
    assert.equal(chargedRes.status, 200);
    assert.equal(chargedRes.json.subscription_status, 'active');

    const replayRes = await sendWebhook(chargedPayload, chargedEventId);
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.json.duplicate, true, 'Replayed event_id must return duplicate: true');
    console.log('✓ Test 3 passed: subscription.charged activated workspace & duplicate event_id deduplicated');

    // TEST 4: subscription.pending sets grace period while preserving paid quotas; subscription.halted revokes paid quotas
    const pendingEventId = `evt_pending_${runId}`;
    testEventIds.push(pendingEventId);
    const pendingRes = await sendWebhook(
      {
        event: 'subscription.pending',
        payload: {
          subscription: { entity: { id: subId, notes: { app: 'sales_saas' } } },
          payment: { entity: { error_description: 'Card declined (test)', notes: { app: 'sales_saas' } } },
        },
      },
      pendingEventId
    );
    assert.equal(pendingRes.status, 200);
    const entPending = await getWorkspaceEntitlements(workspaceId);
    assert.equal(entPending.is_grace_period, true);
    assert.equal(entPending.effective_plan.slug, 'pro_monthly', 'Pending grace period must preserve Pro quotas');

    const haltedEventId = `evt_halted_${runId}`;
    testEventIds.push(haltedEventId);
    const haltedRes = await sendWebhook(
      {
        event: 'subscription.halted',
        payload: {
          subscription: { entity: { id: subId, notes: { app: 'sales_saas' } } },
        },
      },
      haltedEventId
    );
    assert.equal(haltedRes.status, 200);
    const entHalted = await getWorkspaceEntitlements(workspaceId);
    assert.equal(entHalted.is_halted, true);
    assert.equal(entHalted.effective_plan.slug, 'free', 'Halted subscription must downgrade effective quotas to free');

    const dispatchCheck = await canDispatchForWorkspace(workspaceId);
    assert.equal(dispatchCheck.allowed, false);
    assert.equal(dispatchCheck.code, 'SUBSCRIPTION_HALTED');
    console.log('✓ Test 4 passed: pending preserves grace period; halted revokes paid quotas & blocks dispatch');

    // TEST 5: Quota guard blocks exceeding plan inbox limits with PLAN_LIMIT_EXCEEDED
    await admin.from('email_accounts').insert({
      workspace_id: workspaceId,
      user_id: userId,
      email: `inbox1-${runId}@scalepods-test.local`,
      provider: 'google_oauth',
      esp_type: 'google',
      credentials_encrypted: 'test',
      is_active: true,
      status: 'connected',
      connection_status: 'connected',
    });
    let quotaErr = null;
    try {
      await assertCanAddInbox(workspaceId);
    } catch (e) {
      quotaErr = e;
    }
    assert(quotaErr, 'Expected assertCanAddInbox to throw when Free limit (1 inbox) reached');
    assert.equal(quotaErr.code, 'PLAN_LIMIT_EXCEEDED');
    assert.equal(quotaErr.statusCode, 402);
    console.log('✓ Test 5 passed: Quota guard blocks exceeding inbox limit with PLAN_LIMIT_EXCEEDED (402)');

    // TEST 6: Non-owner member receives 403 on create/verify/cancel billing endpoints
    const memberEmail = `verify-27-member-${runId}@scalepods-test.local`;
    const { data: mu } = await admin.auth.admin.createUser({
      email: memberEmail,
      password,
      email_confirm: true,
    });
    memberUserId = mu.user.id;
    await admin.from('workspaces').delete().eq('owner_id', memberUserId);
    await admin.from('workspace_members').insert({
      workspace_id: workspaceId,
      user_id: memberUserId,
      role: 'member',
    });

    const anonMember = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: memberSignIn, error: memberSignInErr } = await anonMember.auth.signInWithPassword({
      email: memberEmail,
      password,
    });
    assert(!memberSignInErr && memberSignIn?.session?.access_token, 'Member sign-in failed');
    const memberHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${memberSignIn.session.access_token}`,
      'x-workspace-id': workspaceId,
    };

    for (const [path, body] of [
      ['/api/email/razorpay/create-subscription', { plan_slug: 'pro_monthly' }],
      ['/api/email/razorpay/verify-subscription', { razorpay_payment_id: 'pay_test', razorpay_signature: 'sig_test' }],
      ['/api/email/razorpay/cancel-subscription', {}],
    ]) {
      const r = await fetch(`${BASE_URL}${path}`, {
        method: 'POST',
        headers: memberHeaders,
        body: JSON.stringify(body),
      });
      assert.equal(r.status, 403, `Expected 403 for non-owner on ${path}, got ${r.status}`);
    }
    console.log('✓ Test 6 passed: Non-owner member blocked with HTTP 403 on create/verify/cancel');

    // TEST 7: Active subscription rejects same/lower create-subscription with 409; scheduled downgrade works cleanly
    await admin
      .from('workspace_subscriptions')
      .update({
        subscription_status: 'active',
        plan_slug: 'pro_monthly',
        current_period_start: new Date(nowSec * 1000).toISOString(),
        current_period_end: new Date((nowSec + 30 * 86400) * 1000).toISOString(),
      })
      .eq('workspace_id', workspaceId);

    const anonOwner = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: ownerSignIn, error: ownerSignInErr } = await anonOwner.auth.signInWithPassword({
      email,
      password,
    });
    assert(!ownerSignInErr && ownerSignIn?.session?.access_token, 'Owner sign-in failed');
    const ownerHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ownerSignIn.session.access_token}`,
      'x-workspace-id': workspaceId,
    };

    const createLowerRes = await fetch(`${BASE_URL}/api/email/razorpay/create-subscription`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ plan_slug: 'basic_monthly' }),
    });
    const createLowerJson = await createLowerRes.json().catch(() => ({}));
    assert.equal(
      createLowerRes.status,
      409,
      `Expected 409 for active same/lower subscription, got ${createLowerRes.status}: ${JSON.stringify(createLowerJson)}`
    );
    assert.equal(createLowerJson.code, 'SUBSCRIPTION_ALREADY_ACTIVE');

    const schedDownRes = await fetch(`${BASE_URL}/api/email/razorpay/downgrade`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ target_plan: 'basic_monthly' }),
    });
    assert.equal(schedDownRes.status, 200);
    const schedDownJson = await schedDownRes.json();
    assert.equal(schedDownJson.scheduled_plan_slug, 'basic_monthly');

    const undoDownRes = await fetch(`${BASE_URL}/api/email/razorpay/downgrade`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ action: 'cancel_scheduled' }),
    });
    assert.equal(undoDownRes.status, 200);
    console.log('✓ Test 7 passed: Same/lower active plan blocked with 409; scheduled downgrade & undo verified');

    // TEST 8: Stale out-of-order webhook (created_at < last_webhook_event_at) -> 200 { ok: true, stale: true } without reverting halted
    const newerTs = nowSec + 500;
    await admin
      .from('workspace_subscriptions')
      .update({ subscription_status: 'halted', last_webhook_event_at: newerTs })
      .eq('workspace_id', workspaceId);

    const staleEventId = `evt_stale_${runId}`;
    testEventIds.push(staleEventId);
    const staleRes = await sendWebhook(
      {
        event: 'subscription.charged',
        created_at: newerTs - 120,
        payload: {
          subscription: {
            entity: {
              id: subId,
              current_start: newerTs - 120,
              current_end: newerTs + 30 * 86400,
              notes: { app: 'sales_saas', workspace_id: workspaceId },
            },
          },
        },
      },
      staleEventId
    );
    assert.equal(staleRes.status, 200);
    assert.equal(staleRes.json.ok, true);
    assert.equal(staleRes.json.stale, true, 'Out-of-order webhook must return stale: true');
    const { data: afterStaleSub } = await admin
      .from('workspace_subscriptions')
      .select('subscription_status')
      .eq('workspace_id', workspaceId)
      .single();
    assert.equal(afterStaleSub?.subscription_status, 'halted', 'Stale webhook must not revert halted status');
    console.log('✓ Test 8 passed: Stale out-of-order webhook ignored with { ok: true, stale: true }');

    // TEST 9: Oversized webhook payload (> 256 KB) -> 413 Payload Too Large
    const hugeBody = JSON.stringify({
      event: 'subscription.charged',
      pad: 'x'.repeat(270 * 1024),
    });
    const hugeRes = await fetch(`${BASE_URL}/api/email/razorpay/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': signWebhook(hugeBody),
        'x-razorpay-event-id': `evt_huge_${runId}`,
      },
      body: hugeBody,
    });
    assert.equal(hugeRes.status, 413, `Expected 413 for >256KB payload, got ${hugeRes.status}`);
    console.log('✓ Test 9 passed: Oversized (>256 KB) webhook payload rejected with HTTP 413');

    // TEST 10: Usage-adjusted mid-cycle upgrade proration preview (Basic -> Pro)
    await admin
      .from('workspace_subscriptions')
      .update({
        plan_slug: 'basic_monthly',
        subscription_status: 'active',
        cancel_at_cycle_end: false,
        current_period_start: new Date((nowSec - 5 * 86400) * 1000).toISOString(),
        current_period_end: new Date((nowSec + 25 * 86400) * 1000).toISOString(),
      })
      .eq('workspace_id', workspaceId);

    const previewRes = await fetch(`${BASE_URL}/api/email/razorpay/preview-plan-change?target_plan=pro_monthly`, {
      headers: ownerHeaders,
    });
    assert.equal(previewRes.status, 200);
    const previewJson = await previewRes.json();
    assert.equal(previewJson.preview.action, 'upgrade');
    assert.equal(previewJson.preview.replaces_subscription_id, subId);
    assert(previewJson.preview.proration_credit_paise > 0, 'Expected non-zero proration credit for active Basic plan');
    const directPreview = await calculatePlanChangePreview(workspaceId, 'pro_monthly');
    assert.equal(directPreview.action, 'upgrade');
    console.log(`✓ Test 10 passed: Upgrade proration calculated cleanly (${directPreview.proration_credit_paise} paise credit, ${directPreview.unused_quota_pct}% quota unused)`);

    // TEST 11: cancel-subscription never falsely marks Supabase cancelled if Razorpay rejects/errors
    const failCancelRes = await fetch(`${BASE_URL}/api/email/razorpay/cancel-subscription`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ mode: 'cycle_end' }),
    });
    assert.equal(failCancelRes.status, 502, `Expected 502 when Razorpay rejects unknown test sub, got ${failCancelRes.status}`);
    const { data: afterFailCancel } = await admin
      .from('workspace_subscriptions')
      .select('cancel_at_cycle_end')
      .eq('workspace_id', workspaceId)
      .single();
    assert.equal(afterFailCancel?.cancel_at_cycle_end, false, 'Failed Razorpay cancel must not mutate DB cancel_at_cycle_end');
    console.log('✓ Test 11 passed: Cancel failure leaves Supabase untouched (no false cancel state)');

    // TEST 12: GSTIN validation + Billing Profile + GST Invoice download & cross-tenant isolation
    const badGstinRes = await fetch(`${BASE_URL}/api/email/razorpay/billing-profile`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ legal_name: 'Test Co', gstin: 'INVALID123' }),
    });
    assert.equal(badGstinRes.status, 400);

    const okProfileRes = await fetch(`${BASE_URL}/api/email/razorpay/billing-profile`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        legal_name: 'ScalePods QA LLP',
        gstin: '29ABCDE1234F1Z5',
        billing_state: 'KA',
        billing_country: 'IN',
        billing_address: 'Bengaluru KA',
        billing_email: email,
      }),
    });
    assert.equal(okProfileRes.status, 200);

    const { data: invList } = await admin
      .from('workspace_invoices')
      .select('id, total_paise, gst_paise')
      .eq('workspace_id', workspaceId)
      .limit(1);
    assert(invList && invList.length > 0, 'Expected subscription.charged webhook to create a workspace_invoices row');
    const invoiceId = invList[0].id;

    const dlOwnerRes = await fetch(`${BASE_URL}/api/email/razorpay/invoices/${invoiceId}/download`, {
      headers: { Authorization: `Bearer ${ownerSignIn.session.access_token}`, 'x-workspace-id': workspaceId },
    });
    assert.equal(dlOwnerRes.status, 200);
    const dlHtml = await dlOwnerRes.text();
    assert(dlHtml.includes('SAC: 998314') && dlHtml.includes('TAX INVOICE'), 'Rendered invoice must contain GST SAC 998314');

    // Cross-tenant isolation check
    const { data: crossWs } = await admin
      .from('workspaces')
      .insert({ name: `[VERIFY 27 CROSS] ${runId}`, owner_id: memberUserId })
      .select()
      .single();
    crossTenantWsId = crossWs.id;
    await admin.from('workspace_members').insert({ workspace_id: crossTenantWsId, user_id: memberUserId, role: 'owner' });

    const crossDlRes = await fetch(`${BASE_URL}/api/email/razorpay/invoices/${invoiceId}/download`, {
      headers: { Authorization: `Bearer ${memberSignIn.session.access_token}`, 'x-workspace-id': crossTenantWsId },
    });
    assert.equal(crossDlRes.status, 404, 'Other workspace must not access another tenant invoice');
    console.log('✓ Test 12 passed: GSTIN validated, GST invoice rendered, and cross-tenant download blocked (404)');

    // TEST 13: Over-limit inbox runtime cap (4 inboxes on 3-inbox Basic plan -> caps active dispatchable to oldest 3)
    for (let idx = 2; idx <= 4; idx++) {
      await admin.from('email_accounts').insert({
        workspace_id: workspaceId,
        user_id: userId,
        email: `inbox${idx}-${runId}@scalepods-test.local`,
        provider: 'google_oauth',
        esp_type: 'google',
        credentials_encrypted: 'test',
        is_active: true,
        status: 'connected',
        connection_status: 'connected',
      });
    }
    const inboxPolicy = await getDispatchInboxPolicyForWorkspace(workspaceId);
    assert(inboxPolicy.allowedAccountIds, 'Expected non-null allowedAccountIds when 4 inboxes on 3-inbox plan');
    assert.equal(inboxPolicy.allowedAccountIds.size, 3, 'Must cap active dispatchable inboxes to 3');
    assert.equal(inboxPolicy.pausedAccountIds.size, 1, 'Must pause the 1 excess newest inbox');
    console.log('✓ Test 13 passed: Over-limit inbox runtime cap restricted 4 inboxes on 3-inbox plan to oldest 3');

    // TEST 14: Feature gates return 403 FEATURE_NOT_IN_PLAN on Free tier
    await admin
      .from('workspace_subscriptions')
      .update({ plan_slug: 'free', subscription_status: 'free' })
      .eq('workspace_id', workspaceId);

    for (const [method, path, body] of [
      ['GET', '/api/email/crm/deals', null],
      ['GET', '/api/email/webhooks', null],
      ['POST', '/api/email/unibox/polish', { draftText: 'Hello' }],
    ]) {
      const r = await fetch(`${BASE_URL}${path}`, {
        method,
        headers: ownerHeaders,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const j = await r.json().catch(() => ({}));
      assert.equal(r.status, 403, `Expected 403 on ${path} for Free tier, got ${r.status}`);
      assert.equal(j.code, 'FEATURE_NOT_IN_PLAN');
    }
    console.log('✓ Test 14 passed: Server-side feature gates enforced (403 FEATURE_NOT_IN_PLAN) on Free tier');

    // Verify Founder Test's Workspace untouched
    const { data: liveWs } = await admin
      .from('workspaces')
      .select('id, name')
      .eq('id', '6fca95dd-4322-49dd-9f07-ddc857a300e2')
      .single();
    assert.equal(liveWs?.name, "Founder Test's Workspace");
    console.log('✓ Live workspace verified intact');

    console.log('\nALL SLICE 27 + 27B + 27C RAZORPAY BILLING CHECKS PASSED (14/14)');
  } finally {
    if (testEventIds.length > 0) {
      await admin.from('razorpay_webhook_events').delete().in('event_id', testEventIds);
    }
    if (crossTenantWsId) await admin.from('workspaces').delete().eq('id', crossTenantWsId);
    if (workspaceId) await admin.from('workspaces').delete().eq('id', workspaceId);
    if (memberUserId) await admin.auth.admin.deleteUser(memberUserId);
    if (userId) await admin.auth.admin.deleteUser(userId);
  }
}

main().catch((err) => {
  console.error('Slice 27 Razorpay verification failed:', err);
  process.exit(1);
});
