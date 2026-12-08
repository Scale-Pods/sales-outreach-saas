#!/usr/bin/env node
/**
 * Phase 4: Pre-OWASP ZAP Automated Security Verification Suite
 *
 * Usage:
 *   set -a; source .env.local; set +a
 *   NODE_OPTIONS="--dns-result-order=ipv4first" node scripts/verify_phase4_security.mjs
 */

import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pwPath = require.resolve('playwright-core', {
  paths: [process.cwd(), path.resolve(process.cwd(), '../Internal Outreach')],
});
const { chromium } = require(pwPath);

const BASE_URL = (process.env.QA_BASE_URL || 'http://127.0.0.1:3037').replace(/\/$/, '');
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
const CHROME_PATH = process.env.CHROME_PATH || '/usr/bin/google-chrome';

if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
  console.error('Missing Supabase env vars');
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anonClient = createClient(SUPABASE_URL, ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const createdUserIds = [];
const createdWorkspaceIds = [];
let passed = 0;
let failed = 0;

function pass(name, detail = '') {
  passed++;
  console.log(`✅ PASS: ${name}${detail ? ` — ${detail}` : ''}`);
}

async function runCheck(name, fn) {
  try {
    const detail = await fn();
    pass(name, typeof detail === 'string' ? detail : '');
  } catch (err) {
    failed++;
    console.error(`❌ FAIL: ${name} — ${err?.stack || err?.message || err}`);
    throw err;
  }
}

async function apiReq(token, path, options = {}, workspaceId = null) {
  const headers = {
    Authorization: `Bearer ${token}`,
    ...(workspaceId ? { 'x-workspace-id': workspaceId } : {}),
    ...(options.rawBody !== undefined || options.body !== undefined
      ? { 'Content-Type': 'application/json' }
      : {}),
    ...(options.headers || {}),
  };
  const payload =
    options.rawBody !== undefined
      ? options.rawBody
      : options.body !== undefined
      ? JSON.stringify(options.body)
      : undefined;

  const res = await fetch(`${BASE_URL}${path}`, {
    method: options.method || 'GET',
    headers,
    body: payload,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, text, json, headers: res.headers };
}

async function createTenant(label) {
  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const email = `sec_p4_${label}_${suffix}@scalepods-qa.test`;
  const password = `SecP4!${crypto.randomBytes(8).toString('hex')}Aa1`;

  const { data: uRes, error: uErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: `[SEC P4] ${label}` },
  });
  if (uErr || !uRes?.user) throw new Error(`Create user failed: ${uErr?.message}`);
  createdUserIds.push(uRes.user.id);

  let wsId = null;
  const { data: mem } = await admin
    .from('workspace_members')
    .select('workspace_id')
    .eq('user_id', uRes.user.id)
    .limit(1)
    .maybeSingle();

  if (mem?.workspace_id) {
    wsId = mem.workspace_id;
  } else {
    const { data: ws } = await admin
      .from('workspaces')
      .insert({ name: `[SEC P4] ${label} ${suffix}`, owner_id: uRes.user.id })
      .select('id')
      .single();
    wsId = ws.id;
    await admin.from('workspace_members').insert({
      workspace_id: wsId,
      user_id: uRes.user.id,
      role: 'owner',
    });
  }
  createdWorkspaceIds.push(wsId);

  const { data: signInData, error: sErr } = await anonClient.auth.signInWithPassword({
    email,
    password,
  });
  if (sErr || !signInData?.session?.access_token) throw new Error(`Sign-in failed: ${sErr?.message}`);

  return {
    email,
    password,
    userId: uRes.user.id,
    workspaceId: wsId,
    token: signInData.session.access_token,
  };
}

async function cleanup() {
  for (const wsId of createdWorkspaceIds) {
    try {
      await admin.from('rate_limit_buckets').delete().like('bucket_key', `%${wsId}%`);
      await admin.from('workspace_invoices').delete().eq('workspace_id', wsId);
      await admin.from('workspace_billing_profiles').delete().eq('workspace_id', wsId);
      await admin.from('workspace_subscriptions').delete().eq('workspace_id', wsId);
      await admin.from('workspace_quotas').delete().eq('workspace_id', wsId);
      await admin.from('crm_activities').delete().eq('workspace_id', wsId);
      await admin.from('crm_tasks').delete().eq('workspace_id', wsId);
      await admin.from('crm_deals').delete().eq('workspace_id', wsId);
      await admin.from('messages').delete().eq('workspace_id', wsId);
      await admin.from('webhooks').delete().eq('workspace_id', wsId);
      await admin.from('campaign_leads').delete().eq('workspace_id', wsId);
      await admin.from('campaign_steps').delete().eq('workspace_id', wsId);
      await admin.from('campaign_accounts').delete().eq('workspace_id', wsId);
      await admin.from('campaigns').delete().eq('workspace_id', wsId);
      await admin.from('global_blocklist').delete().eq('workspace_id', wsId);
      await admin.from('leads').delete().eq('workspace_id', wsId);
      await admin.from('email_accounts').delete().eq('workspace_id', wsId);
      await admin.from('audit_logs').delete().eq('workspace_id', wsId);
      await admin.from('workspace_members').delete().eq('workspace_id', wsId);
      await admin.from('workspaces').delete().eq('id', wsId);
    } catch {}
  }
  for (const uid of createdUserIds) {
    try {
      await admin.auth.admin.deleteUser(uid);
    } catch {}
  }
}

async function main() {
  console.log(`\n🛡️  ScalePods Phase 4 Security Verification Suite against ${BASE_URL}\n`);

  try {
    const tenantA = await createTenant('alpha');
    const tenantB = await createTenant('beta');

    // Upgrade both tenants to Pro so CRM/Webhooks IDOR endpoints aren't masked by Free 403 gating
    for (const t of [tenantA, tenantB]) {
      await admin.from('workspace_subscriptions').upsert(
        {
          workspace_id: t.workspaceId,
          plan_slug: 'pro_monthly',
          subscription_status: 'active',
          razorpay_subscription_id: `sub_sec_${t.workspaceId.slice(0, 8)}`,
          razorpay_plan_id: process.env.RAZORPAY_PLAN_PRO_MONTHLY || 'plan_pro_test',
          current_period_start: new Date().toISOString(),
          current_period_end: new Date(Date.now() + 30 * 86400 * 1000).toISOString(),
          autopay_enabled: true,
        },
        { onConflict: 'workspace_id' }
      );
      await admin.from('workspace_quotas').upsert(
        {
          workspace_id: t.workspaceId,
          plan_name: 'pro_monthly',
          max_inboxes: 15,
          max_active_leads: 15000,
          max_monthly_emails: 50000,
          ai_unibox_enabled: true,
          ai_copilot_enabled: true,
          crm_enabled: true,
          webhooks_enabled: true,
        },
        { onConflict: 'workspace_id' }
      );
    }

    // 1. Security Headers, Tightened Production CSP, Strict API CSP, Permissions-Policy & Cookies
    await runCheck('1. Tightened Production CSP, Strict API CSP & Security Headers', async () => {
      for (const path of ['/', '/api/email/health']) {
        const res = await fetch(`${BASE_URL}${path}`);
        assert.equal(res.headers.get('x-powered-by'), null, `X-Powered-By exposed on ${path}`);
        const hsts = res.headers.get('strict-transport-security') || '';
        assert.ok(hsts.includes('max-age=63072000') && hsts.includes('preload'), `Weak HSTS on ${path}: ${hsts}`);
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(res.headers.get('x-frame-options'), 'DENY');
        assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
        assert.equal(res.headers.get('x-permitted-cross-domain-policies'), 'none');
        assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
        const perms = res.headers.get('permissions-policy') || '';
        assert.ok(perms.includes('payment=(self "https://checkout.razorpay.com")'), `Permissions-Policy missing Razorpay payment: ${perms}`);

        const csp = res.headers.get('content-security-policy') || '';
        assert.ok(csp.includes("frame-ancestors 'none'"), `Missing frame-ancestors none on ${path}`);
        if (path === '/api/email/health') {
          assert.equal(csp, "default-src 'none'; frame-ancestors 'none'", `Expected strict API CSP on ${path}, got: ${csp}`);
        } else {
          assert.ok(!csp.includes("'unsafe-eval'"), `Production HTML CSP must not contain unsafe-eval: ${csp}`);
          assert.ok(!csp.includes('https://api.openai.com'), `HTML CSP must not expose api.openai.com: ${csp}`);
          assert.ok(csp.includes("font-src 'self' data:") && !csp.includes("font-src *"), `Tight font-src missing: ${csp}`);
          assert.ok(!csp.includes('*.supabase.co'), `Wildcard *.supabase.co must not appear in CSP: ${csp}`);
          assert.ok(!/\bimg-src[^;]*\bhttps:(?!\/\/)/.test(csp), `Bare https: wildcard must not appear in img-src: ${csp}`);
          const acao = res.headers.get('access-control-allow-origin');
          assert.notEqual(acao, '*', `Access-Control-Allow-Origin must not be wildcard * on ${path}`);
          assert.ok(csp.includes('https://cdn.razorpay.com') && csp.includes('https://checkout.razorpay.com'));
        }
      }

      const ctxRes = await apiReq(tenantA.token, '/api/email/workspace/context', {}, tenantA.workspaceId);
      assert.equal(ctxRes.status, 200);
      const setCookie = ctxRes.headers.get('set-cookie') || '';
      assert.ok(setCookie.includes('__Host-sp_workspace_id='), `__Host-sp_workspace_id cookie missing: ${setCookie}`);
      assert.ok(/httponly/i.test(setCookie), `__Host-sp_workspace_id must be HttpOnly: ${setCookie}`);
      assert.ok(/samesite=lax/i.test(setCookie), `__Host-sp_workspace_id must have SameSite=Lax: ${setCookie}`);
      assert.ok(/;\s*secure/i.test(setCookie), `__Host-sp_workspace_id must have Secure: ${setCookie}`);
      assert.ok(/;\s*path=\//i.test(setCookie), `__Host-sp_workspace_id must have Path=/: ${setCookie}`);
      assert.ok(!/(?:^|[;,])\s*domain=/i.test(setCookie), `__Host-sp_workspace_id must NEVER set Domain=: ${setCookie}`);
      return 'prod CSP + strict API CSP + host-only __Host-sp_workspace_id (no Domain=) verified';
    });

    // Seed Tenant A resources for exhaustive IDOR matrix
    const { data: accA } = await admin
      .from('email_accounts')
      .insert({
        workspace_id: tenantA.workspaceId,
        user_id: tenantA.userId,
        email: `sec_sender_${Date.now()}@scalepods-qa.test`,
        display_name: 'Sec Sender A',
        provider: 'custom_imap_smtp',
        esp_type: 'other',
        smtp_host: 'smtp.scalepods-qa.test',
        smtp_port: 465,
        credentials_encrypted: 'sec_placeholder',
        key_version: 1,
        status: 'connected',
        connection_status: 'connected',
        is_active: true,
      })
      .select('id')
      .single();

    const campA = await apiReq(
      tenantA.token,
      '/api/email/campaigns',
      { method: 'POST', body: { name: '[SEC P4] Tenant A Campaign', account_ids: [accA.id] } },
      tenantA.workspaceId
    );
    assert.ok(campA.json?.campaign?.id, `Campaign A failed: ${campA.text}`);
    const campaignAId = campA.json.campaign.id;

    const leadImportA = await apiReq(
      tenantA.token,
      `/api/email/campaigns/${campaignAId}/leads`,
      { method: 'POST', body: { leads: [{ email: 'target.a@example.test', first_name: 'Target' }] } },
      tenantA.workspaceId
    );
    assert.equal(leadImportA.status, 200);
    const leadAId = leadImportA.json.leadIds[0];

    const { data: clA } = await admin
      .from('campaign_leads')
      .select('id')
      .eq('campaign_id', campaignAId)
      .eq('lead_id', leadAId)
      .single();

    const threadKeyA = `sec_thread_${Date.now()}`;
    await admin.from('messages').insert({
      workspace_id: tenantA.workspaceId,
      campaign_id: campaignAId,
      campaign_lead_id: clA.id,
      lead_id: leadAId,
      email_account_id: accA.id,
      thread_key: threadKeyA,
      direction: 'inbound',
      from_email: 'target.a@example.test',
      to_email: 'sec_sender@scalepods-qa.test',
      subject: 'Private Tenant A Thread',
      body_text: 'Confidential Tenant A message',
      message_id: `<sec-${Date.now()}@example.test>`,
      received_at: new Date().toISOString(),
    });

    const dealARes = await apiReq(
      tenantA.token,
      '/api/email/crm/deals',
      { method: 'POST', body: { title: 'Confidential Tenant A Deal', value_dollars: 9000 } },
      tenantA.workspaceId
    );
    const dealAId = dealARes.json.deal.id;

    const taskARes = await apiReq(
      tenantA.token,
      `/api/email/crm/deals/${dealAId}/tasks`,
      { method: 'POST', body: { title: 'Confidential Tenant A Task' } },
      tenantA.workspaceId
    );
    const taskAId = taskARes.json.task.id;

    const whARes = await apiReq(
      tenantA.token,
      '/api/email/webhooks',
      { method: 'POST', body: { name: 'Sec WH A', url: 'https://example.com/webhook' } },
      tenantA.workspaceId
    );
    const webhookAId = whARes.json?.webhook?.id;
    assert.ok(webhookAId, `Webhook A failed: ${whARes.text}`);

    const { data: invA } = await admin
      .from('workspace_invoices')
      .insert({
        workspace_id: tenantA.workspaceId,
        invoice_number: `INV-SEC-${Date.now()}`,
        plan_slug: 'pro_monthly',
        subtotal_paise: 169,
        gst_paise: 31,
        total_paise: 200,
        status: 'paid',
      })
      .select('id')
      .single();

    // 2. Cross-Tenant IDOR / BOLA Matrix (Tenant B probing Tenant A UUIDs)
    await runCheck('2. Cross-Tenant IDOR / BOLA Matrix (All Tenant A Resources Denied to Tenant B)', async () => {
      const checks = [
        ['GET campaign', await apiReq(tenantB.token, `/api/email/campaigns/${campaignAId}`, {}, tenantB.workspaceId)],
        ['DELETE campaign', await apiReq(tenantB.token, `/api/email/campaigns/${campaignAId}`, { method: 'DELETE' }, tenantB.workspaceId)],
        ['DELETE campaign lead', await apiReq(tenantB.token, `/api/email/campaigns/${campaignAId}/leads/${leadAId}`, { method: 'DELETE' }, tenantB.workspaceId)],
        ['GET CRM deal', await apiReq(tenantB.token, `/api/email/crm/deals/${dealAId}`, {}, tenantB.workspaceId)],
        ['PATCH CRM deal', await apiReq(tenantB.token, `/api/email/crm/deals/${dealAId}`, { method: 'PATCH', body: { stage: 'won' } }, tenantB.workspaceId)],
        ['DELETE CRM deal', await apiReq(tenantB.token, `/api/email/crm/deals/${dealAId}`, { method: 'DELETE' }, tenantB.workspaceId)],
        ['PATCH CRM task', await apiReq(tenantB.token, `/api/email/crm/tasks/${taskAId}`, { method: 'PATCH', body: { completed: true } }, tenantB.workspaceId)],
        ['GET CRM lead 360', await apiReq(tenantB.token, `/api/email/crm/leads/${leadAId}`, {}, tenantB.workspaceId)],
        ['PATCH CRM lead 360', await apiReq(tenantB.token, `/api/email/crm/leads/${leadAId}`, { method: 'PATCH', body: { crm_status: 'won' } }, tenantB.workspaceId)],
        ['POST CRM bulk leads', await apiReq(tenantB.token, '/api/email/crm/leads/bulk', { method: 'POST', body: { action: 'update_stage', leadIds: [leadAId], stage: 'won' } }, tenantB.workspaceId)],
        ['GET Unibox thread', await apiReq(tenantB.token, `/api/email/unibox/threads/${encodeURIComponent(threadKeyA)}`, {}, tenantB.workspaceId)],
        ['POST Unibox triage', await apiReq(tenantB.token, '/api/email/unibox/triage', { method: 'POST', body: { mode: 'single', threadKey: threadKeyA } }, tenantB.workspaceId)],
        ['DELETE email account', await apiReq(tenantB.token, `/api/email/email-accounts/${accA.id}`, { method: 'DELETE' }, tenantB.workspaceId)],
        ['POST test webhook', await apiReq(tenantB.token, `/api/email/webhooks/${webhookAId}/test`, { method: 'POST' }, tenantB.workspaceId)],
        ['GET GST invoice', await apiReq(tenantB.token, `/api/email/razorpay/invoices/${invA.id}/download`, {}, tenantB.workspaceId)],
        ['x-workspace-id spoof to Tenant A', await apiReq(tenantB.token, '/api/email/crm/deals', {}, tenantA.workspaceId)],
      ];

      for (const [label, res] of checks) {
        assert.ok(
          res.status === 403 || res.status === 404,
          `IDOR leak on ${label}: expected 403/404, got ${res.status} (${res.text.slice(0, 120)})`
        );
      }
      return `${checks.length} cross-tenant probes denied cleanly (403/404)`;
    });

    // 3. Mass Assignment, Malformed Input, 413 Body Cap & Zero Error Leakage
    await runCheck('3. Mass-Assignment Rejection, 413 Oversized Payloads & Sanitized Errors', async () => {
      // Mass assignment attempts
      const maDeal = await apiReq(
        tenantA.token,
        '/api/email/crm/deals',
        { method: 'POST', body: { title: 'Exploit', workspace_id: tenantB.workspaceId, role: 'owner' } },
        tenantA.workspaceId
      );
      assert.equal(maDeal.status, 400);
      assert.equal(maDeal.json?.code, 'MASS_ASSIGNMENT_REJECTED');

      const maBulk = await apiReq(
        tenantA.token,
        '/api/email/crm/leads/bulk',
        { method: 'POST', body: { action: 'update_stage', leadIds: [leadAId], workspace_id: tenantB.workspaceId, role: 'owner' } },
        tenantA.workspaceId
      );
      assert.equal(maBulk.status, 400);
      assert.equal(maBulk.json?.code, 'MASS_ASSIGNMENT_REJECTED');

      const maProfile = await apiReq(
        tenantA.token,
        '/api/email/razorpay/billing-profile',
        { method: 'POST', body: { legal_name: 'Hack', credit_balance_paise: 9999999, plan_slug: 'enterprise_monthly' } },
        tenantA.workspaceId
      );
      assert.equal(maProfile.status, 400);
      assert.equal(maProfile.json?.code, 'MASS_ASSIGNMENT_REJECTED');

      // String passed for numeric campaign field -> 400 (never 500 Format String / Postgres cast crash)
      const badCampTypeRes = await apiReq(
        tenantA.token,
        `/api/email/campaigns/${campaignAId}`,
        { method: 'PATCH', body: { auto_pause_bounce_rate: 'not-a-number' } },
        tenantA.workspaceId
      );
      assert.equal(badCampTypeRes.status, 400, `Expected 400 on string auto_pause_bounce_rate, got ${badCampTypeRes.status}: ${badCampTypeRes.text}`);

      // Oversized payload >256 KB -> 413
      const hugeTitle = 'A'.repeat(270 * 1024);
      const bigRes = await apiReq(
        tenantA.token,
        '/api/email/crm/deals',
        { method: 'POST', body: { title: hugeTitle } },
        tenantA.workspaceId
      );
      assert.equal(bigRes.status, 413, `Expected 413, got ${bigRes.status}`);

      // Malformed JSON -> 400 with zero stack/Postgres leakage
      const badJsonRes = await apiReq(
        tenantA.token,
        '/api/email/campaigns',
        { method: 'POST', rawBody: '{invalid-json' },
        tenantA.workspaceId
      );
      assert.equal(badJsonRes.status, 400);
      assert.ok(!/postgres|supabase|syntaxerror|relation\s+"/i.test(badJsonRes.text));

      // Non-existent UUID causing query error check (zero Postgres hint/table leakage)
      const notFoundUuid = '00000000-0000-4000-8000-000000000000';
      const missingRes = await apiReq(tenantA.token, `/api/email/crm/deals/${notFoundUuid}`, {}, tenantA.workspaceId);
      assert.equal(missingRes.status, 404);
      assert.ok(!/postgres|pgrst|relation\s+"/i.test(missingRes.text));
      return 'mass_assignment=400 + >256KB=413 + zero internal error leakage';
    });

    // 4. Open-Redirect Checks on /auth/callback?returnTo=... & /?returnTo=...
    await runCheck('4. Open-Redirect Prevention on /auth/callback & / (Playwright)', async () => {
      const badTargets = ['//evil.com', '/\\evil.com', 'https://evil.com/phish', 'javascript:alert(1)'];
      const allowedOrigins = new Set([new URL(BASE_URL).origin]);
      if (process.env.NEXT_PUBLIC_APP_URL) {
        allowedOrigins.add(new URL(process.env.NEXT_PUBLIC_APP_URL).origin);
      }
      for (const bad of badTargets) {
        const cbCheck = await fetch(`${BASE_URL}/auth/callback?returnTo=${encodeURIComponent(bad)}`, {
          redirect: 'manual',
        });
        const loc = cbCheck.headers.get('location') || '';
        const parsedLoc = new URL(loc, BASE_URL);
        assert.ok(allowedOrigins.has(parsedLoc.origin), `Open redirect escaped allowed origins: ${loc}`);
        assert.equal(parsedLoc.searchParams.get('returnTo'), '/', `Expected sanitized returnTo=/, got ${loc}`);
      }
      const browser = await chromium.launch({
        executablePath: CHROME_PATH,
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      });
      try {
        for (const bad of badTargets) {
          const context = await browser.newContext();
          const page = await context.newPage();
          await page.goto(`${BASE_URL}/?returnTo=${encodeURIComponent(bad)}`, { waitUntil: 'networkidle' });
          assert.equal(new URL(page.url()).origin, new URL(BASE_URL).origin);
          await context.close();
        }
      } finally {
        await browser.close();
      }
      return '4 open-redirect vectors safely clamped to local origin & returnTo=/';
    });

    // 5. Persistent Postgres Rate Limiter Verification (429 + Retry-After)
    await runCheck('5. Persistent Postgres Rate Limiter Trips 429 + Retry-After', async () => {
      let tripped429 = false;
      let retryAfterHeader = null;
      for (let i = 0; i < 7; i++) {
        const res = await apiReq(
          tenantB.token,
          '/api/email/razorpay/billing-profile',
          { method: 'POST', body: { legal_name: `RateLimit Check ${i}`, billing_state: 'KA' } },
          tenantB.workspaceId
        );
        if (res.status === 429) {
          tripped429 = true;
          retryAfterHeader = res.headers.get('retry-after');
          break;
        }
        assert.equal(res.status, 200, `Unexpected non-200 before rate limit: ${res.status} ${res.text}`);
      }
      assert.ok(tripped429, 'Expected 429 Too Many Requests on 6th request inside 60s');
      assert.ok(Number(retryAfterHeader) >= 1, `Missing valid Retry-After header: ${retryAfterHeader}`);

      // Verify persistent bucket exists in Postgres table `rate_limit_buckets`
      const { data: bucket } = await admin
        .from('rate_limit_buckets')
        .select('bucket_key, hit_count')
        .like('bucket_key', `%rzp_billing_profile%${tenantB.workspaceId}%`)
        .maybeSingle();
      assert.ok(bucket && bucket.hit_count > 5, 'Persistent Postgres rate_limit_buckets row missing');
      return `429 tripped with Retry-After=${retryAfterHeader}s, Postgres bucket hits=${bucket.hit_count}`;
    });

    // 6. Billing Entitlements Field Minimization (Owner vs Non-Owner Member) + Invoice HTML CSP Exception
    await runCheck('6. Billing Entitlements Field Minimization & HTML Invoice CSP', async () => {
      await admin
        .from('workspace_subscriptions')
        .update({
          razorpay_short_url: 'https://rzp.io/i/secret_mandate_qa',
          razorpay_customer_id: 'cust_secret_qa_123',
          last_webhook_event_at: Math.floor(Date.now() / 1000),
        })
        .eq('workspace_id', tenantA.workspaceId);

      // Owner gets short_url & customer_id, never last_webhook_event_at
      const ownerEnt = await apiReq(tenantA.token, '/api/email/billing/entitlements', {}, tenantA.workspaceId);
      assert.equal(ownerEnt.status, 200);
      const ownerSub = ownerEnt.json?.entitlements?.subscription;
      assert.equal(ownerEnt.json?.is_owner, true);
      assert.equal('last_webhook_event_at' in ownerSub, false, 'last_webhook_event_at leaked to owner');
      assert.equal(ownerSub.razorpay_short_url, 'https://rzp.io/i/secret_mandate_qa');
      assert.equal(ownerSub.razorpay_customer_id, 'cust_secret_qa_123');

      // Add Tenant B temporarily as non-owner 'member' of Tenant A workspace
      await admin.from('workspace_members').insert({
        workspace_id: tenantA.workspaceId,
        user_id: tenantB.userId,
        role: 'member',
      });
      const memberEnt = await apiReq(tenantB.token, '/api/email/billing/entitlements', {}, tenantA.workspaceId);
      await admin
        .from('workspace_members')
        .delete()
        .eq('workspace_id', tenantA.workspaceId)
        .eq('user_id', tenantB.userId);

      assert.equal(memberEnt.status, 200);
      const memberSub = memberEnt.json?.entitlements?.subscription;
      assert.equal(memberEnt.json?.is_owner, false);
      assert.equal('last_webhook_event_at' in memberSub, false, 'last_webhook_event_at leaked to member');
      assert.equal(memberSub.razorpay_short_url, null, 'razorpay_short_url leaked to non-owner member!');
      assert.equal(memberSub.razorpay_customer_id, null, 'razorpay_customer_id leaked to non-owner member!');

      // Invoice HTML download keeps browser HTML CSP (NOT default-src 'none')
      const invRes = await fetch(`${BASE_URL}/api/email/razorpay/invoices/${invA.id}/download`, {
        headers: {
          Authorization: `Bearer ${tenantA.token}`,
          'x-workspace-id': tenantA.workspaceId,
        },
      });
      assert.equal(invRes.status, 200);
      const invCsp = invRes.headers.get('content-security-policy') || '';
      assert.ok(invCsp.includes("style-src 'self' 'unsafe-inline'") && !invCsp.startsWith("default-src 'none'"));
      return 'last_webhook_event_at omitted + mandate URL nulled for member + invoice HTML CSP intact';
    });

    // 7. Strict Same-Origin CSRF Guard vs Sibling Subdomains & Auth Callback Route
    await runCheck('7. Same-Origin CSRF Guard (Sibling Subdomains Blocked, Webhooks/Cron Exempt) & /auth/callback', async () => {
      const spoofedOriginRes = await apiReq(
        tenantA.token,
        '/api/email/crm/deals',
        {
          method: 'POST',
          headers: { Origin: 'https://hr.scalepods.tech' },
          body: { title: 'Sibling Subdomain CSRF Probe' },
        },
        tenantA.workspaceId
      );
      assert.equal(spoofedOriginRes.status, 403, `Expected 403 for hr.scalepods.tech Origin, got ${spoofedOriginRes.status}`);
      assert.equal(spoofedOriginRes.json?.code, 'CSRF_ORIGIN_MISMATCH');

      const sameSiteFetchRes = await apiReq(
        tenantA.token,
        '/api/email/crm/deals',
        {
          method: 'POST',
          headers: { 'Sec-Fetch-Site': 'same-site' },
          body: { title: 'Same-Site Subdomain CSRF Probe' },
        },
        tenantA.workspaceId
      );
      assert.equal(sameSiteFetchRes.status, 403, `Expected 403 for Sec-Fetch-Site: same-site, got ${sameSiteFetchRes.status}`);
      assert.equal(sameSiteFetchRes.json?.code, 'CSRF_ORIGIN_MISMATCH');

      const crossSiteFetchRes = await apiReq(
        tenantA.token,
        '/api/email/crm/deals',
        {
          method: 'POST',
          headers: { 'Sec-Fetch-Site': 'cross-site' },
          body: { title: 'Cross-Site CSRF Probe' },
        },
        tenantA.workspaceId
      );
      assert.equal(crossSiteFetchRes.status, 403, `Expected 403 for Sec-Fetch-Site: cross-site, got ${crossSiteFetchRes.status}`);
      assert.equal(crossSiteFetchRes.json?.code, 'CSRF_ORIGIN_MISMATCH');

      // Webhooks & cron remain exempt from browser Origin checks (still enforce signature/CRON_SECRET)
      const webhookRes = await fetch(`${BASE_URL}/api/email/razorpay/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://api.razorpay.com',
          'Sec-Fetch-Site': 'cross-site',
        },
        body: JSON.stringify({ event: 'ping' }),
      });
      assert.notEqual(webhookRes.status, 403, 'Webhook must remain exempt from browser CSRF Origin guard');

      const cronRes = await fetch(`${BASE_URL}/api/email/cron/tick`, {
        method: 'POST',
        headers: {
          Origin: 'https://workers.cloudflare.com',
          'Sec-Fetch-Site': 'cross-site',
        },
      });
      const cronJson = await cronRes.json().catch(() => ({}));
      assert.notEqual(cronJson?.code, 'CSRF_ORIGIN_MISMATCH', 'Cron tick must remain exempt from browser CSRF Origin guard');

      // /auth/callback public route reachable (redirects missing code cleanly to /login?error=...)
      const cbRes = await fetch(`${BASE_URL}/auth/callback`, { redirect: 'manual' });
      assert.ok(cbRes.status >= 300 && cbRes.status < 400, `Expected redirect on /auth/callback without code, got ${cbRes.status}`);
      const cbLoc = cbRes.headers.get('location') || '';
      assert.ok(cbLoc.includes('/dashboard/email?error='), `Unexpected /auth/callback fallback redirect: ${cbLoc}`);

      // Invalid/tampered JWT Bearer token rejected with 401 by local getClaims()
      const tamperedRes = await fetch(`${BASE_URL}/api/email/workspace/context`, {
        headers: { Authorization: 'Bearer eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ0YW1wZXJlZCJ9.bad_sig' },
      });
      assert.equal(tamperedRes.status, 401, `Expected 401 for tampered JWT, got ${tamperedRes.status}`);

      // /api/email/cron/tick with CRON_SECRET works cleanly without triggering Supabase Auth
      if (process.env.CRON_SECRET) {
        const validCronRes = await fetch(`${BASE_URL}/api/email/cron/tick`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
        });
        assert.equal(validCronRes.status, 200, `Expected 200 for /api/email/cron/tick with CRON_SECRET, got ${validCronRes.status}`);
      }

      return 'hr.scalepods.tech + same-site/cross-site=403; tampered JWT=401; webhook/cron exempt; /auth/callback live';
    });
  } finally {
    console.log('\n🧹 Cleaning up [SEC P4] test tenants & rate-limit buckets...');
    await cleanup();
  }

  console.log(`\n📊 Phase 4 Security Summary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('\n💥 Phase 4 Security Verification aborted:', err?.stack || err);
  process.exit(1);
});
