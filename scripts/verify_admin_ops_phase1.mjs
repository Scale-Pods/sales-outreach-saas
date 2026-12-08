#!/usr/bin/env node
/**
 * Phase 0 & Phase 1 /admin Ops Plane Verification Suite
 *
 * Usage:
 *   set -a; source .env.local; set +a
 *   QA_BASE_URL=http://127.0.0.1:3000 NODE_OPTIONS="--dns-result-order=ipv4first" node scripts/verify_admin_ops_phase1.mjs
 */

import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

const BASE_URL = (process.env.QA_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
  console.error('Missing SUPABASE_URL, PUBLISHABLE_KEY, or SECRET_KEY in environment');
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function generateTotp(base32Secret, timeStepOffset = 0) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = base32Secret.toUpperCase().replace(/=+$/g, '').replace(/\s+/g, '');
  let bits = '';
  for (const ch of clean) {
    const val = alphabet.indexOf(ch);
    if (val >= 0) bits += val.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  const key = Buffer.from(bytes);
  const counter = Math.floor(Date.now() / 1000 / 30) + timeStepOffset;
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1000000;
  return String(code).padStart(6, '0');
}

async function upgradeSessionToAal2(email, password) {
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: signInData, error: signInErr } = await userClient.auth.signInWithPassword({
    email,
    password,
  });
  if (signInErr || !signInData.session) {
    throw new Error(`signIn failed for ${email}: ${signInErr?.message}`);
  }
  const aal1Token = signInData.session.access_token;

  const { data: enrollData, error: enrollErr } = await userClient.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: 'QA Test Authenticator',
  });
  if (enrollErr || !enrollData) {
    throw new Error(`mfa.enroll failed: ${enrollErr?.message}`);
  }

  const code = generateTotp(enrollData.totp.secret);
  const { data: verifyData, error: verifyErr } = await userClient.auth.mfa.challengeAndVerify({
    factorId: enrollData.id,
    code,
  });
  if (verifyErr || !verifyData?.access_token) {
    throw new Error(`mfa.challengeAndVerify failed: ${verifyErr?.message}`);
  }

  return {
    aal1Token,
    aal2Token: verifyData.access_token,
  };
}

const createdUserIds = [];
const createdWorkspaceIds = [];
const uploadedAttachmentPaths = [];

async function createTestUser(label) {
  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const email = `admin_qa_${label}_${suffix}@scalepods-qa.test`;
  const password = `OpsQa!${crypto.randomBytes(8).toString('hex')}Aa1`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: `[OPS QA] ${label}` },
  });
  if (error || !data?.user) {
    throw new Error(`Failed to create user ${label}: ${error?.message}`);
  }
  createdUserIds.push(data.user.id);

  const { data: ws } = await admin
    .from('workspaces')
    .select('id')
    .eq('owner_id', data.user.id)
    .maybeSingle();
  if (ws?.id) createdWorkspaceIds.push(ws.id);

  return { user: data.user, email, password, workspaceId: ws?.id || null };
}

async function run() {
  console.log(`\n🔐 Running Phase 0 & Phase 1 /admin Ops Verification against ${BASE_URL}\n`);

  const tenant = await createTestUser('tenant');
  const tenantB = await createTestUser('tenant_b');
  const opsAdmin = await createTestUser('platform_admin');

  // Seed one lead & one dummy email_account (synthetic AES blob) in tenant workspace
  const testLeadEmail = 'rachel.green@acme-corp.example';
  if (tenant.workspaceId) {
    const { error: leadInsertErr } = await admin.from('leads').insert({
      workspace_id: tenant.workspaceId,
      email: testLeadEmail,
      first_name: 'Rachel',
      last_name: 'Green',
      company: 'Acme Corp',
      job_title: 'VP Sales',
    });
    assert.ifError(leadInsertErr);
    const { error: accInsertErr } = await admin.from('email_accounts').insert({
      workspace_id: tenant.workspaceId,
      user_id: tenant.user.id,
      email: 'sender@acme-corp.example',
      display_name: 'Acme Sender',
      provider: 'google_oauth',
      credentials_encrypted: 'v1:super_secret_ciphertext_must_never_leak',
      key_version: 1,
      status: 'connected',
      connection_status: 'connected',
    });
    assert.ifError(accInsertErr);
  }

  try {
    // 1. Check GET /admin/email headers (noindex, no-store)
    const adminPageRes = await fetch(`${BASE_URL}/admin/email`, { redirect: 'manual' });
    const robotsHeader = (adminPageRes.headers.get('x-robots-tag') || '').toLowerCase();
    const cacheHeader = (adminPageRes.headers.get('cache-control') || '').toLowerCase();
    assert.ok(robotsHeader.includes('noindex'), `Expected X-Robots-Tag noindex, got: ${robotsHeader}`);
    assert.ok(robotsHeader.includes('nofollow'), `Expected X-Robots-Tag nofollow, got: ${robotsHeader}`);
    assert.ok(
      cacheHeader.includes('no-store') && cacheHeader.includes('private'),
      `Expected private, no-store Cache-Control on /admin/email, got: ${cacheHeader}`
    );
    console.log('✅ PASS: 1. GET /admin/email enforces X-Robots-Tag: noindex, nofollow & private no-store');

    // 2. Unauthenticated callers get 401 on /api/email/admin/**
    const unauthOverview = await fetch(`${BASE_URL}/api/email/admin/overview`);
    const unauthWs = await fetch(`${BASE_URL}/api/email/admin/workspaces/${tenant.workspaceId}`);
    assert.equal(unauthOverview.status, 401, `Expected 401 on unauth overview, got ${unauthOverview.status}`);
    assert.equal(unauthWs.status, 401, `Expected 401 on unauth workspace, got ${unauthWs.status}`);
    console.log('✅ PASS: 2. Unauthenticated requests to /api/email/admin/** return 401');

    // 3. Regular tenant (AAL1 AND AAL2) receives 403 on /api/email/admin/**
    const tenantTokens = await upgradeSessionToAal2(tenant.email, tenant.password);

    const aal1Overview = await fetch(`${BASE_URL}/api/email/admin/overview`, {
      headers: { Authorization: `Bearer ${tenantTokens.aal1Token}` },
    });
    assert.equal(aal1Overview.status, 403, `Expected 403 on AAL1 overview, got ${aal1Overview.status}`);
    const aal1Body = await aal1Overview.json();
    assert.equal(aal1Body.code, 'MFA_REQUIRED', `Expected MFA_REQUIRED, got ${aal1Body.code}`);

    const tenantAal2Overview = await fetch(`${BASE_URL}/api/email/admin/overview`, {
      headers: { Authorization: `Bearer ${tenantTokens.aal2Token}` },
    });
    const tenantAal2Ws = await fetch(`${BASE_URL}/api/email/admin/workspaces/${tenant.workspaceId}`, {
      headers: { Authorization: `Bearer ${tenantTokens.aal2Token}` },
    });
    assert.equal(tenantAal2Overview.status, 403);
    assert.equal(tenantAal2Ws.status, 403);
    console.log('✅ PASS: 3. Regular tenant blocked with 403 (AAL1 MFA_REQUIRED & AAL2 FORBIDDEN)');

    // 4. Register opsAdmin in ops.platform_admins & verify authorized AAL2 access + zero secret leak
    const opsDb = admin.schema('ops');
    const { error: adminInsertErr } = await opsDb.from('platform_admins').insert({
      user_id: opsAdmin.user.id,
      email: opsAdmin.email,
      role: 'support_read',
      is_active: true,
    });
    assert.ifError(adminInsertErr);

    const adminTokens = await upgradeSessionToAal2(opsAdmin.email, opsAdmin.password);

    const okOverviewRes = await fetch(`${BASE_URL}/api/email/admin/overview`, {
      headers: { Authorization: `Bearer ${adminTokens.aal2Token}` },
    });
    assert.equal(okOverviewRes.status, 200, `Expected 200 on admin overview, got ${okOverviewRes.status}`);
    const okOverviewJson = await okOverviewRes.json();
    assert.equal(okOverviewJson.ok, true);
    assert.ok('metrics' in okOverviewJson && okOverviewJson.metrics !== null);
    assert.ok('mrr_inr_paise' in okOverviewJson.metrics);
    assert.ok('mrr_usd_cents' in okOverviewJson.metrics);

    const okWsRes = await fetch(`${BASE_URL}/api/email/admin/workspaces/${tenant.workspaceId}`, {
      headers: { Authorization: `Bearer ${adminTokens.aal2Token}` },
    });
    assert.equal(okWsRes.status, 200, `Expected 200 on workspace inspect, got ${okWsRes.status}`);
    const okWsText = await okWsRes.text();
    const okWsJson = JSON.parse(okWsText);

    // Zero encrypted credential keys or ciphertext
    for (const forbiddenKey of [
      'credentials_encrypted',
      'smtp_password_enc',
      'imap_password_enc',
      'oauth_access_token_enc',
      'oauth_refresh_token_enc',
      'super_secret_ciphertext_must_never_leak',
    ]) {
      assert.ok(
        !okWsText.includes(forbiddenKey),
        `Secret leak detected in /api/email/admin/workspaces response: ${forbiddenKey}`
      );
    }

    // Lead email masked cleanly (`ra***@acme-corp.example`), never raw
    assert.ok(!okWsText.includes(testLeadEmail), 'Raw lead email leaked before Reveal PII');
    assert.ok(
      okWsJson.leads.some((l) => l.email === 'ra***@acme-corp.example'),
      'Expected masked lead email ra***@acme-corp.example'
    );
    console.log('✅ PASS: 4. Platform admin (AAL2) inspects overview & workspace with zero secrets & masked PII');

    // 5. Reveal PII endpoint works & logs audited `workspace.reveal_pii` event
    const revealRes = await fetch(`${BASE_URL}/api/email/admin/workspaces/${tenant.workspaceId}/reveal-pii`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminTokens.aal2Token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ticketId: 'OPS-QA-1', reason: 'Phase 1 verification' }),
    });
    assert.equal(revealRes.status, 200, `Expected 200 on reveal-pii, got ${revealRes.status}`);
    const revealJson = await revealRes.json();
    assert.ok(
      revealJson.leads.some((l) => l.email === testLeadEmail && l.pii_masked === false),
      'Expected unmasked lead email after reveal-pii'
    );

    const { data: auditRows } = await opsDb
      .from('admin_audit_logs')
      .select('id, action, ticket_id')
      .eq('target_workspace_id', tenant.workspaceId)
      .eq('action', 'workspace.reveal_pii')
      .limit(5);
    assert.ok(auditRows && auditRows.length >= 1, 'Expected audited workspace.reveal_pii row');
    console.log('✅ PASS: 5. Reveal PII returned leads and recorded immutable workspace.reveal_pii audit row');

    // 6. Enforce ops.admin_audit_logs append-only immutability
    const sampleAuditId = auditRows[0].id;
    const { error: updateAuditErr } = await opsDb
      .from('admin_audit_logs')
      .update({ reason: 'tampered' })
      .eq('id', sampleAuditId);
    assert.ok(updateAuditErr, 'UPDATE on ops.admin_audit_logs must fail');

    const { error: deleteAuditErr } = await opsDb
      .from('admin_audit_logs')
      .delete()
      .eq('id', sampleAuditId);
    assert.ok(deleteAuditErr, 'DELETE on ops.admin_audit_logs must fail');
    console.log(
      `✅ PASS: 6. ops.admin_audit_logs append-only enforced (UPDATE/DELETE rejected: ${deleteAuditErr.message})`
    );

    // 7. Verify ops.config_history trigger strips credentials_encrypted on email_accounts update
    await admin
      .from('email_accounts')
      .update({ daily_send_limit: 42 })
      .eq('workspace_id', tenant.workspaceId);

    const { data: chRows, error: chErr } = await opsDb
      .from('config_history')
      .select('table_name, old_data, new_data')
      .eq('workspace_id', tenant.workspaceId)
      .eq('table_name', 'email_accounts')
      .limit(5);
    assert.ifError(chErr);
    assert.ok(chRows && chRows.length >= 1, 'Expected ops.config_history row on email_accounts update');
    const chStr = JSON.stringify(chRows);
    const { data: campRow, error: campInsertErr } = await admin
      .from('campaigns')
      .insert({
        workspace_id: tenant.workspaceId,
        created_by: tenant.user.id,
        name: 'Phase 2 Ops Test Campaign',
        status: 'draft',
        timezone: 'Asia/Kolkata',
      })
      .select('id')
      .single();
    assert.ifError(campInsertErr);

    assert.ok(!chStr.includes('credentials_encrypted'), 'credentials_encrypted leaked into config_history');
    assert.ok(!chStr.includes('super_secret_ciphertext_must_never_leak'), 'Ciphertext leaked into config_history');
    console.log('✅ PASS: 7. ops.config_history records email_accounts config diffs with encrypted credentials stripped');

    // 8. Customer A support ticket creation + attachment upload; Customer B cross-tenant blocked (404)
    const ticketRes = await fetch(`${BASE_URL}/api/email/support/tickets`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tenantTokens.aal1Token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        subject: 'QA Test Ticket',
        category: 'sending',
        priority: 'high',
        message: 'Testing support attachment isolation',
        auto_context: { currentView: 'campaigns', activeCampaignId: campRow.id },
      }),
    });
    assert.equal(ticketRes.status, 201, `Expected 201 creating ticket, got ${ticketRes.status}`);
    const ticketJson = await ticketRes.json();
    const ticketAId = ticketJson.ticket.id;

    // Customer A uploads valid PNG (1x1 transparent PNG bytes)
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64'
    );
    const fdA = new FormData();
    fdA.append('file', new Blob([pngBytes], { type: 'image/png' }), 'test.png');
    const upARes = await fetch(`${BASE_URL}/api/email/support/tickets/${ticketAId}/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tenantTokens.aal1Token}` },
      body: fdA,
    });
    assert.equal(upARes.status, 200, `Expected 200 uploading PNG to own ticket, got ${upARes.status}`);
    const upAJson = await upARes.json();
    assert.ok(upAJson.attachment?.storage_path, 'Expected storage_path');
    assert.ok(upAJson.attachment?.signed_url, 'Expected signed_url');
    uploadedAttachmentPaths.push(upAJson.attachment.storage_path);

    // Customer B attempts to read or upload to Customer A's ticket -> blocked 404
    const tenantBTokens = await upgradeSessionToAal2(tenantB.email, tenantB.password);
    const bReadRes = await fetch(`${BASE_URL}/api/email/support/tickets/${ticketAId}`, {
      headers: { Authorization: `Bearer ${tenantBTokens.aal1Token}` },
    });
    assert.equal(bReadRes.status, 404, `Expected 404 reading other tenant ticket, got ${bReadRes.status}`);

    const fdB = new FormData();
    fdB.append('file', new Blob([pngBytes], { type: 'image/png' }), 'evil.png');
    const bUploadRes = await fetch(`${BASE_URL}/api/email/support/tickets/${ticketAId}/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tenantBTokens.aal1Token}` },
      body: fdB,
    });
    assert.equal(bUploadRes.status, 404, `Expected 404 uploading to other tenant ticket, got ${bUploadRes.status}`);
    console.log('✅ PASS: 8. Support ticket private upload & cross-tenant isolation enforced (404)');

    // 9. Support_read admin is blocked (403) from campaign write action; upgrade to super_admin for step-up writes
    const readOnlyPatch = await fetch(
      `${BASE_URL}/api/email/admin/workspaces/${tenant.workspaceId}/campaigns/${campRow.id}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminTokens.aal2Token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          send_window_start: '10:00',
          ticketId: ticketAId,
          reason: 'Should fail for support_read',
        }),
      }
    );
    assert.equal(readOnlyPatch.status, 403, `Expected 403 for support_read write, got ${readOnlyPatch.status}`);

    await opsDb
      .from('platform_admins')
      .update({ role: 'super_admin' })
      .eq('user_id', opsAdmin.user.id);

    // 10. Hard block on setting status: 'active' from admin campaign editor
    const launchBlockRes = await fetch(
      `${BASE_URL}/api/email/admin/workspaces/${tenant.workspaceId}/campaigns/${campRow.id}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminTokens.aal2Token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: 'active',
          ticketId: ticketAId,
          reason: 'Verify active status blocked',
        }),
      }
    );
    assert.equal(launchBlockRes.status, 403, `Expected 403 setting status=active, got ${launchBlockRes.status}`);
    console.log('✅ PASS: 9. RBAC write gate & admin status=active hard block (403) enforced');

    // 11. Valid audited campaign edit + billing override + before/after audit log verification
    const validPatchRes = await fetch(
      `${BASE_URL}/api/email/admin/workspaces/${tenant.workspaceId}/campaigns/${campRow.id}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminTokens.aal2Token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          send_window_start: '10:00',
          send_window_end: '19:00',
          status: 'paused',
          ticketId: ticketAId,
          reason: 'Adjusted window per QA ticket',
        }),
      }
    );
    assert.equal(validPatchRes.status, 200, `Expected 200 on audited campaign patch, got ${validPatchRes.status}`);

    const overrideRes = await fetch(
      `${BASE_URL}/api/email/admin/workspaces/${tenant.workspaceId}/billing/override`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminTokens.aal2Token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          planTier: 'pro_monthly',
          durationHours: 24,
          ticketId: ticketAId,
          reason: 'QA entitlement override test',
        }),
      }
    );
    assert.equal(overrideRes.status, 200, `Expected 200 on billing override, got ${overrideRes.status}`);

    const { data: writeAuditRows } = await opsDb
      .from('admin_audit_logs')
      .select('action, before_state, after_state, ticket_id')
      .eq('target_workspace_id', tenant.workspaceId)
      .eq('action', 'admin.campaign.update')
      .limit(5);
    assert.ok(writeAuditRows && writeAuditRows.length >= 1, 'Expected audited admin.campaign.update row');
    assert.equal(writeAuditRows[0].ticket_id, ticketAId);
    assert.equal(writeAuditRows[0].before_state?.send_window_start, '09:00');
    assert.equal(writeAuditRows[0].after_state?.send_window_start, '10:00');
    console.log('✅ PASS: 10. Audited admin campaign edit & billing override logged exact before_state/after_state');

    // 12. Client error telemetry + Admin Ticket workbench reply
    const clientErrRes = await fetch(`${BASE_URL}/api/email/telemetry/client-error`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tenantTokens.aal1Token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: 'Simulated client React crash',
        route: '/?tab=campaigns',
        errorCode: 'QA_CLIENT_ERR',
      }),
    });
    assert.equal(clientErrRes.status, 200, `Expected 200 on telemetry client-error, got ${clientErrRes.status}`);

    const adminReplyRes = await fetch(`${BASE_URL}/api/email/admin/tickets/${ticketAId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminTokens.aal2Token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        body: 'Adjusted your sending window to 10:00-19:00.',
        nextStatus: 'waiting_customer',
      }),
    });
    assert.equal(adminReplyRes.status, 200, `Expected 200 posting admin ticket reply, got ${adminReplyRes.status}`);

    const wsInspectPhase2 = await fetch(`${BASE_URL}/api/email/admin/workspaces/${tenant.workspaceId}`, {
      headers: { Authorization: `Bearer ${adminTokens.aal2Token}` },
    });
    const wsInspectJson = await wsInspectPhase2.json();
    assert.ok(
      (wsInspectJson.error_events || []).some((e) => e.error_code === 'QA_CLIENT_ERR'),
      'Expected client error event visible in workspace Errors & Bugs feed'
    );
    console.log('✅ PASS: 11. Client error capture & admin split-pane ticket chat verified');
  } finally {
    console.log('\n🧹 Cleaning up QA users, workspace & support attachments...');
    if (uploadedAttachmentPaths.length > 0) {
      await admin.storage.from('support-attachments').remove(uploadedAttachmentPaths);
    }
    for (const wsId of createdWorkspaceIds) {
      await admin.schema('ops').from('error_events').delete().eq('workspace_id', wsId);
      await admin.from('workspaces').delete().eq('id', wsId);
    }
    for (const uid of createdUserIds) {
      await admin.schema('ops').from('platform_admins').delete().eq('user_id', uid);
      await admin.auth.admin.deleteUser(uid);
    }
  }

  console.log('\n📊 Phase 0, Phase 1 & Phase 2 Ops Workbench Verification: ALL CHECKS PASSED (11/11)\n');
}

run().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
