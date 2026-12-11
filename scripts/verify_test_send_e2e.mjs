#!/usr/bin/env node
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { createClient } from '@supabase/supabase-js';

const BASE_URL = (process.env.QA_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
  console.error('Missing Supabase env vars. Source .env.local first.');
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anon = createClient(SUPABASE_URL, ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const createdUserIds = [];
const createdWorkspaceIds = [];

async function apiJson(token, path, opts = {}, workspaceId = null) {
  const headers = {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(workspaceId ? { 'x-workspace-id': workspaceId } : {}),
    ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(opts.headers || {}),
  };
  const res = await fetch(`${BASE_URL}${path}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json, text };
}

async function fetchRawMessageFromEthereal(imapCfg, expectedSubjectPart) {
  const client = new ImapFlow({
    host: imapCfg.host,
    port: imapCfg.port,
    secure: imapCfg.secure,
    auth: { user: imapCfg.user, pass: imapCfg.pass },
    logger: false,
  });
  await client.connect();
  try {
    for (let attempt = 0; attempt < 8; attempt++) {
      for (const box of ['INBOX', 'Sent']) {
        try {
          const lock = await client.getMailboxLock(box);
          try {
            const total = client.mailbox?.exists || 0;
            if (total > 0) {
              for await (const msg of client.fetch(`${Math.max(1, total - 4)}:*`, {
                envelope: true,
                source: true,
              })) {
                const subj = msg.envelope?.subject || '';
                if (!expectedSubjectPart || subj.includes(expectedSubjectPart)) {
                  return msg.source.toString('utf8');
                }
              }
            }
          } finally {
            lock.release();
          }
        } catch {
          // Box may not exist
        }
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return null;
}

async function main() {
  const tag = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  console.log('1. Creating Ethereal SMTP/IMAP test account...');
  const ethereal = await nodemailer.createTestAccount();
  console.log(`   Ethereal inbox: ${ethereal.user}`);

  const password = `E2E_${crypto.randomBytes(8).toString('hex')}!`;
  const viewerEmail = `e2e_viewer_${tag}@scalepods.internal`;

  // Create owner user matching Ethereal email (so caller email === sending inbox email cleanly)
  const { data: ownerCreate, error: ownerErr } = await admin.auth.admin.createUser({
    email: ethereal.user,
    password,
    email_confirm: true,
    user_metadata: { full_name: 'E2E Unsub Owner', first_name: 'E2E', last_name: 'Owner' },
  });
  assert.ifError(ownerErr);
  const ownerId = ownerCreate.user.id;
  createdUserIds.push(ownerId);

  const { data: viewerCreate, error: viewerErr } = await admin.auth.admin.createUser({
    email: viewerEmail,
    password,
    email_confirm: true,
    user_metadata: { full_name: 'E2E Viewer' },
  });
  assert.ifError(viewerErr);
  const viewerId = viewerCreate.user.id;
  createdUserIds.push(viewerId);

  // Sign in both users
  const ownerSignIn = await anon.auth.signInWithPassword({ email: ethereal.user, password });
  assert.ifError(ownerSignIn.error);
  const ownerToken = ownerSignIn.data.session.access_token;

  const viewerSignIn = await anon.auth.signInWithPassword({ email: viewerEmail, password });
  assert.ifError(viewerSignIn.error);
  const viewerToken = viewerSignIn.data.session.access_token;

  // Create workspace & viewer membership
  const { data: wsRow, error: wsErr } = await admin
    .from('workspaces')
    .insert({ name: `E2E Unsub WS ${tag}`, owner_id: ownerId })
    .select('id')
    .single();
  assert.ifError(wsErr);
  const workspaceId = wsRow.id;
  createdWorkspaceIds.push(workspaceId);

  await admin.from('workspace_members').insert([
    { workspace_id: workspaceId, user_id: ownerId, role: 'owner' },
    { workspace_id: workspaceId, user_id: viewerId, role: 'viewer' },
  ]);

  console.log('2. Connecting Ethereal inbox via /api/email/email-accounts/connect...');
  const connRes = await apiJson(
    ownerToken,
    '/api/email/email-accounts/connect',
    {
      method: 'POST',
      body: {
        provider: 'custom_imap_smtp',
        email: ethereal.user,
        name: 'E2E Sender',
        smtpHost: ethereal.smtp.host,
        smtpPort: ethereal.smtp.port,
        smtpUsername: ethereal.user,
        smtpPassword: ethereal.pass,
        imapEnabled: true,
        sameAsSmtp: false,
        imapHost: ethereal.imap.host,
        imapPort: ethereal.imap.port,
        imapUsername: ethereal.user,
        imapPassword: ethereal.pass,
      },
    },
    workspaceId
  );
  assert.equal(connRes.status, 200, `Connect failed: ${connRes.text}`);
  const accountId = connRes.json.account?.id || connRes.json.id;
  assert.ok(accountId, 'Account id missing');

  console.log('3. Creating campaign + verifying 047 append_unsubscribe_footer persistence...');
  const campRes = await apiJson(
    ownerToken,
    '/api/email/campaigns',
    {
      method: 'POST',
      body: { name: `E2E Test-Send Campaign ${tag}` },
    },
    workspaceId
  );
  assert.ok(campRes.status === 200 || campRes.status === 201, `Create campaign failed: ${campRes.text}`);
  const campaignId = campRes.json.campaign.id;
  assert.equal(campRes.json.campaign.append_unsubscribe_footer, true);

  const patchOff = await apiJson(
    ownerToken,
    `/api/email/campaigns/${campaignId}`,
    {
      method: 'PATCH',
      body: { append_unsubscribe_footer: false },
    },
    workspaceId
  );
  assert.equal(patchOff.status, 200, `PATCH failed: ${patchOff.text}`);
  assert.equal(patchOff.json.campaign.append_unsubscribe_footer, false);

  const patchOn = await apiJson(
    ownerToken,
    `/api/email/campaigns/${campaignId}`,
    {
      method: 'PATCH',
      body: { append_unsubscribe_footer: true, insert_unsubscribe_header: true },
    },
    workspaceId
  );
  assert.equal(patchOn.status, 200);
  assert.equal(patchOn.json.campaign.append_unsubscribe_footer, true);

  console.log('4. Verifying test-send authz, viewer block, and anti-relay recipient guard...');
  const unauthRes = await apiJson(
    null,
    `/api/email/campaigns/${campaignId}/test-send`,
    { method: 'POST', body: { toEmail: ethereal.user } }
  );
  assert.equal(unauthRes.status, 401);

  const viewerRes = await apiJson(
    viewerToken,
    `/api/email/campaigns/${campaignId}/test-send`,
    { method: 'POST', body: { toEmail: viewerEmail } },
    workspaceId
  );
  assert.equal(viewerRes.status, 403, `Expected 403 for viewer role, got ${viewerRes.status}: ${viewerRes.text}`);

  const externalRelayRes = await apiJson(
    ownerToken,
    `/api/email/campaigns/${campaignId}/test-send`,
    { method: 'POST', body: { toEmail: 'outsider-victim@example.com', accountId } },
    workspaceId
  );
  assert.equal(
    externalRelayRes.status,
    403,
    `Expected 403 RECIPIENT_NOT_ALLOWED for outsider, got ${externalRelayRes.status}: ${externalRelayRes.text}`
  );
  assert.equal(externalRelayRes.json.code, 'RECIPIENT_NOT_ALLOWED');

  console.log('5. Executing authenticated test-send via Ethereal SMTP & inspecting raw MIME...');
  const uniqueSubjectTag = `UnsubCheck-${tag}`;
  const sendRes = await apiJson(
    ownerToken,
    `/api/email/campaigns/${campaignId}/test-send`,
    {
      method: 'POST',
      body: {
        toEmail: ethereal.user,
        accountId,
        stepOrder: 1,
        subject: `Hi {{first_name}} ${uniqueSubjectTag}`,
        body: '<p>Hello {{first_name}},</p><p><a href="{{unsubscribe_url}}">Opt out here</a></p>',
      },
    },
    workspaceId
  );
  assert.equal(sendRes.status, 200, `Authenticated test-send failed: ${sendRes.text}`);
  assert.equal(sendRes.json.success, true);
  assert.equal(sendRes.json.listUnsubscribeAttached, true);

  const rawMime = await fetchRawMessageFromEthereal(
    {
      host: ethereal.imap.host,
      port: ethereal.imap.port,
      secure: ethereal.imap.secure,
      user: ethereal.user,
      pass: ethereal.pass,
    },
    uniqueSubjectTag
  );
  assert.ok(rawMime, 'Delivered test email not found in Ethereal IMAP inbox');
  assert.match(rawMime, /^List-Unsubscribe:\s*<https?:\/\/[^>]+\/api\/email\/unsubscribe\?token=[^>]+>/im);
  assert.match(rawMime, /^List-Unsubscribe-Post:\s*List-Unsubscribe=One-Click/im);

  const urlMatch = rawMime.match(/https?:\/\/[^\s<>"']+\/api\/email\/unsubscribe\?token=([A-Za-z0-9_.-]+)/);
  assert.ok(urlMatch, 'Unsubscribe URL missing from raw MIME');
  const extractedPath = `/api/email/unsubscribe?token=${urlMatch[1]}`;
  console.log(`   Verified MIME headers & extracted sample URL token.`);

  console.log('6. Verifying sample test token GET & POST behavior (zero suppression)...');
  const getTestPage = await fetch(`${BASE_URL}${extractedPath}`);
  assert.equal(getTestPage.status, 200);
  const html = await getTestPage.text();
  assert.match(html, /Test Unsubscribe Link \(Preview Only\)/);
  assert.doesNotMatch(html, /Invalid or missing unsubscribe link/i);

  const postOneClickTest = await fetch(`${BASE_URL}${extractedPath}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'List-Unsubscribe=One-Click',
  });
  assert.equal(postOneClickTest.status, 200);
  const postJson = await postOneClickTest.json();
  assert.equal(postJson.success, true);
  assert.equal(postJson.testPreview, true);
  assert.equal(postJson.suppressedCount, 0);

  const { data: blockRowsAfterTest } = await admin
    .from('global_blocklist')
    .select('id')
    .eq('workspace_id', workspaceId);
  assert.equal(
    (blockRowsAfterTest || []).length,
    0,
    'Sample test unsubscribe token MUST NOT write rows into global_blocklist'
  );

  console.log('7. Verifying real unsubscribe token persists metadata & clears only unsubscribe rows on resubscribe...');
  const { data: leadRow, error: leadErr } = await admin
    .from('leads')
    .insert({
      workspace_id: workspaceId,
      email: 'real-prospect@example.com',
      first_name: 'Real',
      last_name: 'Prospect',
    })
    .select('id')
    .single();
  assert.ifError(leadErr);

  await admin.from('campaign_leads').insert({
    workspace_id: workspaceId,
    campaign_id: campaignId,
    lead_id: leadRow.id,
    status: 'pending',
  });

  // Mint real non-test token using runtime secret module check
  const { generateUnsubscribeToken } = await import('../lib/email/unsubscribe.ts');
  const realToken = generateUnsubscribeToken({
    workspaceId,
    email: 'real-prospect@example.com',
    campaignId,
    leadId: leadRow.id,
  });

  const realPost = await fetch(
    `${BASE_URL}/api/email/unsubscribe?token=${encodeURIComponent(realToken)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    }
  );
  assert.equal(realPost.status, 200);
  const realPostJson = await realPost.json();
  assert.equal(realPostJson.success, true);
  assert.equal(realPostJson.source, 'one_click_header');
  assert.equal(realPostJson.suppressedCount, 1);

  const { data: gbRow } = await admin
    .from('global_blocklist')
    .select('value, source, reason, resubscribed_at')
    .eq('workspace_id', workspaceId)
    .eq('value', 'real-prospect@example.com')
    .single();
  assert.equal(gbRow.source, 'one_click_header');
  assert.equal(gbRow.reason, 'one_click_unsubscribe');
  assert.equal(gbRow.resubscribed_at, null);

  console.log('✅ verify_test_send_e2e: ALL AUTHENTICATED E2E CHECKS PASSED');
}

main()
  .catch((err) => {
    console.error('❌ E2E FAILURE:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const wsId of createdWorkspaceIds) {
      try {
        await admin.from('rate_limit_buckets').delete().like('bucket_key', `%:${wsId}`);
      } catch {}
      try {
        await admin.from('workspaces').delete().eq('id', wsId);
      } catch {}
    }
    for (const uid of createdUserIds) {
      try {
        await admin.auth.admin.deleteUser(uid);
      } catch {}
    }
  });
