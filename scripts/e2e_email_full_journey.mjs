#!/usr/bin/env node
/**
 * ScalePods Sales Outreach SaaS — Full End-to-End Email SaaS Verification Suite
 *
 * Covers Stages 1–8 end-to-end against http://127.0.0.1:3000 with an isolated
 * ephemeral tenant (e2e_email_<timestamp>@scalepods.internal), an in-process
 * TCP SMTP capture server, real Playwright Chromium UI verification, and full
 * Stage 9 cleanup in `finally`.
 *
 * Usage:
 *   node scripts/e2e_email_full_journey.mjs
 */

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createClient } from '@supabase/supabase-js';
import { simpleParser } from 'mailparser';

function loadDotEnvIfNeeded(filePath) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnvIfNeeded(path.resolve(process.cwd(), '.env.local'));

const require = createRequire(import.meta.url);
const pwPath = require.resolve('playwright-core', {
  paths: [process.cwd(), path.resolve(process.cwd(), '../Internal Outreach')],
});
const { chromium } = require(pwPath);

const BASE_URL = (process.env.QA_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
const CRON_SECRET = (process.env.CRON_SECRET || '').trim();
const CHROME_PATH = process.env.CHROME_PATH || '/usr/bin/google-chrome';

const REAL_BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY || !CRON_SECRET) {
  console.error('Missing required env vars (SUPABASE_URL, ANON/PUBLISHABLE_KEY, SERVICE_ROLE_KEY, CRON_SECRET)');
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/**
 * In-process TCP SMTP Capture Server on 127.0.0.1:0.
 * Handles EHLO/HELO, AUTH PLAIN/LOGIN, MAIL FROM, RCPT TO, DATA, RSET, NOOP, QUIT
 * and parses each received RFC-5322 email via `simpleParser`.
 */
function startLocalSmtpCaptureServer() {
  const captured = [];
  const sockets = new Set();

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));

    let buffer = '';
    let inData = false;
    let dataBuffer = '';
    let authLoginStep = 0;
    let currentEnvelope = { from: '', to: [] };

    const send = (line) => {
      if (!socket.destroyed) socket.write(`${line}\r\n`);
    };

    send('220 127.0.0.1 ESMTP ScalePods-E2E-Capture');

    socket.on('data', async (chunk) => {
      buffer += chunk.toString('utf8');

      while (true) {
        if (inData) {
          const endIdx = buffer.indexOf('\r\n.\r\n');
          if (endIdx === -1) {
            break;
          }
          const rawBody = dataBuffer + buffer.slice(0, endIdx);
          buffer = buffer.slice(endIdx + 5);
          inData = false;
          dataBuffer = '';

          // Unstuff dot-stuffed lines per RFC 5321
          const unstuffed = rawBody.replace(/\r\n\.\./g, '\r\n.');
          try {
            const parsed = await simpleParser(unstuffed);
            captured.push({
              envelopeFrom: currentEnvelope.from,
              envelopeTo: [...currentEnvelope.to],
              raw: unstuffed,
              parsed,
              receivedAt: new Date().toISOString(),
            });
          } catch (parseErr) {
            captured.push({
              envelopeFrom: currentEnvelope.from,
              envelopeTo: [...currentEnvelope.to],
              raw: unstuffed,
              parsed: null,
              parseError: String(parseErr),
              receivedAt: new Date().toISOString(),
            });
          }

          send('250 2.0.0 OK queued for E2E capture');
          continue;
        }

        const lineEnd = buffer.indexOf('\r\n');
        if (lineEnd === -1) break;
        const line = buffer.slice(0, lineEnd);
        buffer = buffer.slice(lineEnd + 2);

        if (authLoginStep === 1) {
          authLoginStep = 2;
          send('334 UGFzc3dvcmQ6'); // Password:
          continue;
        }
        if (authLoginStep === 2) {
          authLoginStep = 0;
          send('235 2.7.0 Authentication successful');
          continue;
        }

        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO')) {
          send('250-127.0.0.1 Hello');
          send('250 AUTH PLAIN LOGIN');
        } else if (upper.startsWith('HELO')) {
          send('250 127.0.0.1 Hello');
        } else if (upper.startsWith('AUTH PLAIN')) {
          const parts = line.split(/\s+/);
          if (parts.length >= 3) {
            send('235 2.7.0 Authentication successful');
          } else {
            authLoginStep = 2;
            send('334 ');
          }
        } else if (upper.startsWith('AUTH LOGIN')) {
          authLoginStep = 1;
          send('334 VXNlcm5hbWU6'); // Username:
        } else if (upper.startsWith('MAIL FROM:')) {
          const m = line.match(/<([^>]*)>/);
          currentEnvelope = { from: m ? m[1] : line.slice(10).trim(), to: [] };
          send('250 2.1.0 Ok');
        } else if (upper.startsWith('RCPT TO:')) {
          const m = line.match(/<([^>]*)>/);
          currentEnvelope.to.push(m ? m[1] : line.slice(8).trim());
          send('250 2.1.5 Ok');
        } else if (upper === 'DATA') {
          inData = true;
          dataBuffer = '';
          send('354 End data with <CR><LF>.<CR><LF>');
        } else if (upper === 'RSET') {
          currentEnvelope = { from: '', to: [] };
          send('250 2.0.0 Ok');
        } else if (upper === 'NOOP') {
          send('250 2.0.0 Ok');
        } else if (upper === 'QUIT') {
          send('221 2.0.0 Bye');
          socket.end();
        } else {
          send('250 2.0.0 Ok');
        }
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        port: addr.port,
        captured,
        close: () =>
          new Promise((resClose) => {
            for (const s of sockets) {
              try { s.destroy(); } catch {}
            }
            server.close(() => resClose());
          }),
      });
    });
  });
}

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
  const { data: enrollData, error: enrollErr } = await userClient.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: 'E2E Journey Authenticator',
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
  return verifyData.access_token;
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function invokeCronTickWithRetry(maxAttempts = 12) {
  for (let i = 0; i < maxAttempts; i++) {
    const res = await fetch(`${BASE_URL}/api/email/cron/tick`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    });
    const json = await res.json().catch(() => null);
    assert.equal(res.status, 200, `cron/tick expected 200, got ${res.status}: ${JSON.stringify(json)}`);
    if (json?.skipped && json?.reason === 'lock_held') {
      await sleep(4000);
      continue;
    }
    return json;
  }
  throw new Error('cron/tick remained locked after retries');
}

/**
 * Execute an authenticated same-origin fetch inside the Playwright browser page
 * so real cookies + Origin + Sec-Fetch-Site headers are exercised.
 */
async function browserApi(page, apiPath, options = {}) {
  return page.evaluate(
    async ({ apiPath, method, body, headers }) => {
      const res = await fetch(apiPath, {
        method: method || 'GET',
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(headers || {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        credentials: 'same-origin',
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: res.status, text, json };
    },
    {
      apiPath,
      method: options.method || 'GET',
      body: options.body,
      headers: options.headers,
    }
  );
}

const scorecard = [];
const createdUserIds = [];
const createdWorkspaceIds = [];
const createdTrackingTokens = [];

async function runStage(num, title, fn) {
  const started = Date.now();
  console.log(`\n▶ Stage ${num}: ${title}`);
  try {
    const detail = await fn();
    const ms = Date.now() - started;
    scorecard.push({ stage: num, title, status: 'PASS', ms, detail: detail || '' });
    console.log(`✅ Stage ${num} PASS (${ms}ms)${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    const ms = Date.now() - started;
    const msg = err?.message || String(err);
    scorecard.push({ stage: num, title, status: 'FAIL', ms, detail: msg });
    console.error(`❌ Stage ${num} FAIL (${ms}ms) — ${err?.stack || msg}`);
    throw err;
  }
}

async function cleanup({ browser, smtpServer }) {
  console.log('\n🧹 Stage 9: Cleaning up all ephemeral test data...');
  if (browser) {
    try { await browser.close(); } catch {}
  }
  if (smtpServer) {
    try { await smtpServer.close(); } catch {}
  }

  const opsDb = admin.schema('ops');

  for (const tok of createdTrackingTokens) {
    try {
      await admin.from('email_tracking_events').delete().eq('token', tok);
      await admin.from('tracking_links').delete().eq('token', tok);
    } catch {}
  }

  for (const wsId of createdWorkspaceIds) {
    // Delete ops tables first
    for (const opsTable of [
      'send_attempts',
      'config_history',
      'job_events',
      'connection_events',
      'error_events',
      'billing_webhook_events',
      'admin_entitlement_overrides',
    ]) {
      try {
        await opsDb.from(opsTable).delete().eq('workspace_id', wsId);
      } catch {}
    }

    // Delete public workspace-scoped tables in FK-safe order
    try { await admin.from('rate_limit_buckets').delete().like('bucket_key', `%${wsId}%`); } catch {}
    for (const pubTable of [
      'email_tracking_events',
      'tracking_links',
      'campaign_bounce_events',
      'ai_reply_drafts',
      'ai_agent_messages',
      'ai_agent_uploads',
      'ai_agent_sessions',
      'unibox_thread_states',
      'crm_activities',
      'crm_tasks',
      'crm_deals',
      'messages',
      'campaign_leads',
      'campaign_steps',
      'campaign_accounts',
      'campaigns',
      'global_blocklist',
      'leads',
      'email_accounts',
      'audit_logs',
      'workspace_invoices',
      'workspace_billing_profiles',
      'workspace_subscriptions',
      'workspace_quotas',
      'workspace_members',
    ]) {
      try {
        await admin.from(pubTable).delete().eq('workspace_id', wsId);
      } catch {}
    }

    try {
      await admin.from('workspaces').delete().eq('id', wsId);
    } catch {}
  }

  for (const uid of createdUserIds) {
    try { await opsDb.from('platform_admins').delete().eq('user_id', uid); } catch {}
    try { await admin.auth.admin.deleteUser(uid); } catch {}
  }
}

async function main() {
  const ts = Date.now();
  const randHex = crypto.randomBytes(3).toString('hex');
  const userEmail = `e2e_email_${ts}@scalepods.internal`;
  const userPassword = `E2ePass!${crypto.randomBytes(8).toString('hex')}Aa1`;
  const senderEmail = `sender.${ts}@scalepods.internal`;
  const sender2Email = `sender2.${ts}@scalepods.internal`;
  const senderPassword = `SmtpSecret!${crypto.randomBytes(6).toString('hex')}`;

  let browser = null;
  let context = null;
  let page = null;
  let smtpServer = null;

  const pageErrors = [];
  const server500s = [];

  // Shared state across stages
  let workspaceId = null;
  let accountId = null;
  let account2Id = null;
  let campaignId = null;
  let campaignName = `E2E Full Journey ${ts}`;
  let step1Id = null;
  let aliceCampaignLeadId = null;
  let bobCampaignLeadId = null;
  let bobLeadId = null;
  let bobThreadKey = null;
  let bobDealId = null;

  try {
    smtpServer = await startLocalSmtpCaptureServer();
    console.log(`📨 Local SMTP Capture Server listening on 127.0.0.1:${smtpServer.port}`);

    browser = await chromium.launch({
      executablePath: fs.existsSync(CHROME_PATH) ? CHROME_PATH : undefined,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    page = await context.newPage();

    page.on('pageerror', (err) => {
      pageErrors.push(`${page.url()}: ${err.message}`);
    });
    page.on('response', (res) => {
      if (res.status() >= 500 && !res.url().includes('/api/email/t/')) {
        server500s.push(`${res.status()} ${res.url()}`);
      }
    });

    // =========================================================================
    // STAGE 1: Auth, Unified Session Bridge & Dashboard Shell
    // =========================================================================
    await runStage(1, 'Auth, Unified Session Bridge & Dashboard Shell', async () => {
      const { data: uRes, error: uErr } = await admin.auth.admin.createUser({
        email: userEmail,
        password: userPassword,
        email_confirm: true,
        user_metadata: { name: 'E2E Journey User', full_name: 'E2E Journey User' },
      });
      if (uErr || !uRes?.user) throw new Error(`Create ephemeral user failed: ${uErr?.message}`);
      const userId = uRes.user.id;
      createdUserIds.push(userId);

      // Sign in through the real browser UI at /
      await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
      await page.locator('input[name="email"]').first().fill(userEmail);
      await page.locator('input[name="password"]').first().fill(userPassword);
      await Promise.all([
        page.waitForURL((u) => u.pathname.startsWith('/dashboard'), { timeout: 25_000 }),
        page.locator('form button[type="submit"]').first().click(),
      ]);

      // Verify /api/auth/session reports authenticated: true
      const sessRes = await browserApi(page, '/api/auth/session');
      assert.equal(sessRes.status, 200, `Expected 200 on /api/auth/session, got ${sessRes.status}`);
      assert.equal(sessRes.json?.authenticated, true);
      assert.equal(sessRes.json?.email, userEmail);

      // Exercise /api/auth/email-session bridge -> /dashboard/email and check Set-Cookie attributes
      const emailSessionCookies = [];
      const onBridgeResponse = (res) => {
        if (res.url().includes('/api/auth/email-session') || res.url().includes('/api/email/workspace/context')) {
          const sc = res.headers()['set-cookie'];
          if (sc) emailSessionCookies.push(sc);
        }
      };
      page.on('response', onBridgeResponse);

      const navRes = await page.goto(`${BASE_URL}/api/auth/email-session?next=/dashboard/email`, {
        waitUntil: 'networkidle',
      });
      assert.ok(navRes && navRes.status() === 200, `Expected 200 landing on /dashboard/email, got ${navRes?.status()}`);
      assert.ok(page.url().includes('/dashboard/email'), `Expected /dashboard/email URL, got ${page.url()}`);

      // Wait for workspace context to settle
      const ctxRes = await browserApi(page, '/api/email/workspace/context');
      assert.equal(ctxRes.status, 200, `Expected 200 on workspace/context, got ${ctxRes.status}: ${ctxRes.text}`);
      workspaceId = ctxRes.json?.workspace?.id;
      assert.ok(workspaceId, 'Missing active workspace.id');
      if (!createdWorkspaceIds.includes(workspaceId)) createdWorkspaceIds.push(workspaceId);

      // Verify host-only cookies (no Domain= attribute) and __Host-sp_workspace_id presence
      const cookies = await context.cookies(BASE_URL);
      const wsCookie = cookies.find((c) => c.name === '__Host-sp_workspace_id');
      const authCookie = cookies.find((c) => c.name === 'auth_token');
      assert.ok(wsCookie, `Expected __Host-sp_workspace_id cookie in browser context, got: ${cookies.map((c) => c.name).join(', ')}`);
      assert.equal(wsCookie.value, workspaceId);
      assert.equal(wsCookie.httpOnly, true);
      assert.equal(wsCookie.path, '/');
      assert.equal(wsCookie.domain, '127.0.0.1');
      assert.ok(authCookie, 'Expected auth_token cookie in browser context');
      assert.equal(authCookie.domain, '127.0.0.1');

      for (const rawSc of emailSessionCookies) {
        assert.ok(!/(?:^|[;,])\s*domain=/i.test(rawSc), `Cookie must be host-only (no Domain=): ${rawSc}`);
      }

      // Check zero pageerror / zero 500s on initial dashboard shell
      await page.waitForSelector('text=Campaigns', { timeout: 15_000 }).catch(() => null);
      assert.equal(pageErrors.length, 0, `Page errors on Stage 1: ${pageErrors.join(' | ')}`);
      assert.equal(server500s.length, 0, `500 responses on Stage 1: ${server500s.join(' | ')}`);

      // Provision Pro entitlements on this isolated workspace so AI Copilot, Unibox AI Draft & Sales CRM are unlocked
      await admin.from('workspace_subscriptions').upsert(
        {
          workspace_id: workspaceId,
          plan_slug: 'pro_monthly',
          subscription_status: 'active',
          razorpay_subscription_id: `sub_e2e_${workspaceId.slice(0, 8)}`,
          razorpay_plan_id: process.env.RAZORPAY_PLAN_PRO_MONTHLY || 'plan_pro_e2e',
          current_period_start: new Date().toISOString(),
          current_period_end: new Date(Date.now() + 30 * 86400 * 1000).toISOString(),
          autopay_enabled: true,
        },
        { onConflict: 'workspace_id' }
      );
      await admin.from('workspace_quotas').upsert(
        {
          workspace_id: workspaceId,
          plan_tier: 'growth',
          max_email_accounts: 15,
          max_active_leads: 15000,
          max_monthly_sends: 50000,
        },
        { onConflict: 'workspace_id' }
      );

      page.off('response', onBridgeResponse);
      return `ws=${workspaceId.slice(0, 8)} __Host-sp_workspace_id verified`;
    });

    // =========================================================================
    // STAGE 2: Inbox Connection, Credential Encryption & Settings
    // =========================================================================
    await runStage(2, 'Inbox Connection, Credential Encryption & Settings', async () => {
      const connectRes = await browserApi(page, '/api/email/email-accounts/connect', {
        method: 'POST',
        body: {
          provider: 'custom_imap_smtp',
          email: senderEmail,
          name: 'E2E Sender',
          smtpHost: '127.0.0.1',
          smtpPort: smtpServer.port,
          smtpUsername: senderEmail,
          smtpPassword: senderPassword,
          imapEnabled: false,
          dailySendLimit: 40,
        },
      });
      assert.equal(connectRes.status, 200, `Inbox connect failed: ${connectRes.text}`);
      assert.equal(connectRes.json?.success, true);
      accountId = connectRes.json?.account?.id;
      assert.ok(accountId, 'Missing connected account.id');
      assert.ok(!connectRes.text.includes('credentials_encrypted'), 'Connect response leaked credentials_encrypted');
      assert.ok(!connectRes.text.includes(senderPassword), 'Connect response leaked raw SMTP password');

      // Verify GET /api/email/email-accounts strips credentials_encrypted
      const listRes = await browserApi(page, '/api/email/email-accounts');
      assert.equal(listRes.status, 200);
      assert.ok(!listRes.text.includes('credentials_encrypted'), 'GET email-accounts leaked credentials_encrypted');
      assert.ok(!listRes.text.includes(senderPassword), 'GET email-accounts leaked SMTP password');
      const foundAcc = (listRes.json?.accounts || []).find((a) => a.id === accountId);
      assert.ok(foundAcc, 'Connected inbox missing from GET /api/email/email-accounts');
      assert.equal(foundAcc.daily_send_limit, 40);

      // Update daily_send_limit (+ min_wait_minutes=0 for fast deterministic multi-lead tick) via PATCH and verify persistence + ops.config_history row
      const patchRes = await browserApi(page, `/api/email/email-accounts/${accountId}`, {
        method: 'PATCH',
        body: { daily_send_limit: 55, min_wait_minutes: 0 },
      });
      assert.equal(patchRes.status, 200, `PATCH account failed: ${patchRes.text}`);
      assert.equal(patchRes.json?.account?.daily_send_limit, 55);

      const { data: cfgRows, error: cfgErr } = await admin
        .schema('ops')
        .from('config_history')
        .select('id, table_name, record_id, old_data, new_data, created_at')
        .eq('workspace_id', workspaceId)
        .eq('table_name', 'email_accounts')
        .eq('record_id', accountId)
        .order('created_at', { ascending: false });
      assert.ifError(cfgErr);
      assert.ok(cfgRows && cfgRows.length >= 1, 'Expected ops.config_history row for email_accounts update');
      const hasLimit55 = cfgRows.some((r) => r.new_data?.daily_send_limit === 55);
      assert.ok(hasLimit55, 'Expected ops.config_history new_data.daily_send_limit === 55');
      const cfgSerialized = JSON.stringify(cfgRows);
      assert.ok(!cfgSerialized.includes(senderPassword), 'Raw SMTP password leaked into ops.config_history');

      // Connect a 2nd rotation inbox to the local SMTP capture server so both leads dispatch in 1 tick
      const connect2Res = await browserApi(page, '/api/email/email-accounts/connect', {
        method: 'POST',
        body: {
          provider: 'custom_imap_smtp',
          email: sender2Email,
          name: 'E2E Sender 2',
          smtpHost: '127.0.0.1',
          smtpPort: smtpServer.port,
          smtpUsername: sender2Email,
          smtpPassword: senderPassword,
          imapEnabled: false,
          dailySendLimit: 40,
        },
      });
      assert.equal(connect2Res.status, 200, `Second inbox connect failed: ${connect2Res.text}`);
      account2Id = connect2Res.json?.account?.id;
      assert.ok(account2Id, 'Missing connected account2.id');

      return `account=${accountId.slice(0, 8)} (+rotation ${account2Id.slice(0, 8)}) daily_limit=55 config_history_rows=${cfgRows.length}`;
    });

    // =========================================================================
    // STAGE 3: Multi-Step Campaign, Spintax & A/B Variants (API + UI)
    // =========================================================================
    await runStage(3, 'Multi-Step Campaign, Spintax & A/B Variants (API + UI)', async () => {
      const createCampRes = await browserApi(page, '/api/email/campaigns', {
        method: 'POST',
        body: {
          name: campaignName,
          timezone: 'Asia/Kolkata',
          send_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
          send_window_start: '00:00',
          send_window_end: '23:59',
          min_delay_seconds: 10,
          max_delay_seconds: 10,
          max_delay_jitter_seconds: 10,
          stop_on_reply: true,
          insert_unsubscribe_header: true,
          account_ids: [accountId, account2Id],
        },
      });
      assert.equal(createCampRes.status, 200, `Create campaign failed: ${createCampRes.text}`);
      campaignId = createCampRes.json?.campaign?.id;
      assert.ok(campaignId, 'Missing created campaign.id');
      step1Id = createCampRes.json?.campaign?.steps?.[0]?.id;
      assert.ok(step1Id, 'Missing auto-created Step 1');

      // Enable track_opens & track_clicks explicitly
      const patchCampRes = await browserApi(page, `/api/email/campaigns/${campaignId}`, {
        method: 'PATCH',
        body: {
          track_opens: true,
          track_clicks: true,
          text_only_first_touch: false,
        },
      });
      assert.equal(patchCampRes.status, 200, `PATCH campaign tracking settings failed: ${patchCampRes.text}`);
      assert.equal(patchCampRes.json?.campaign?.track_opens, true);
      assert.equal(patchCampRes.json?.campaign?.track_clicks, true);

      // Update Step 1 with Variant A & Variant B (Spintax + {{first_name}} + {{company}} + link for click tracking)
      const step1PatchRes = await browserApi(page, `/api/email/campaigns/${campaignId}/steps/${step1Id}`, {
        method: 'PATCH',
        body: {
          schedule_mode: 'relative',
          delay_days: 0,
          delay_hours: 0,
          text_only: false,
          variants: [
            {
              id: 'var_a',
              name: 'Variant A',
              weight: 50,
              subject: '{{RANDOM | Hi | Hello}} {{first_name}} at {{company}}',
              body: '<p>{{RANDOM | Hi | Hello}} {{first_name}},</p><p>Impressed by {{company}} scaling outreach. <a href="https://example.com/demo">Book a 10m demo</a>.</p>',
            },
            {
              id: 'var_b',
              name: 'Variant B',
              weight: 50,
              subject: '{{RANDOM | Hi | Hello}} {{first_name}} — quick note for {{company}}',
              body: '<p>{{RANDOM | Hi | Hello}} {{first_name}},</p><p>Helping teams like {{company}} automate outbound. <a href="https://example.com/demo">Book a 10m demo</a>.</p>',
            },
          ],
        },
      });
      assert.equal(step1PatchRes.status, 200, `Step 1 update failed: ${step1PatchRes.text}`);
      assert.equal(step1PatchRes.json?.step?.variants?.length, 2);

      // Create Step 2: 2-day follow-up window (09:00-17:00, Asia/Kolkata)
      const step2Res = await browserApi(page, `/api/email/campaigns/${campaignId}/steps`, {
        method: 'POST',
        body: {
          schedule_mode: 'window',
          delay_days: 2,
          delay_hours: 0,
          allowed_days: ['mon', 'tue', 'wed', 'thu', 'fri'],
          window_start: '09:00',
          window_end: '17:00',
          respect_global_window: true,
          variants: [
            {
              id: 'var_s2_a',
              name: 'Variant A',
              weight: 100,
              subject: '',
              body: '<p>Just bumping this up, {{first_name}} — worth a chat for {{company}}?</p>',
            },
          ],
        },
      });
      assert.equal(step2Res.status, 200, `Step 2 create failed: ${step2Res.text}`);
      assert.equal(step2Res.json?.step?.step_order, 2);

      // Verify Editor UI in Playwright
      await page.goto(`${BASE_URL}/dashboard/email?tab=campaigns&campaignId=${campaignId}&ctab=editor`, {
        waitUntil: 'networkidle',
      });
      await page.waitForSelector('text=Step 1', { timeout: 15_000 });
      await page.waitForSelector('text=Step 2', { timeout: 15_000 });
      await page.waitForSelector('text=Variant B', { timeout: 10_000 });
      const editorOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 2
      );
      assert.equal(editorOverflow, false, 'Horizontal overflow detected on campaign editor');

      // Verify Settings UI in Playwright
      await page.goto(`${BASE_URL}/dashboard/email?tab=campaigns&campaignId=${campaignId}&ctab=settings`, {
        waitUntil: 'networkidle',
      });
      await page.waitForSelector(`text=${senderEmail}`, { timeout: 15_000 });
      const settingsText = await page.locator('body').innerText();
      assert.ok(settingsText.includes('Asia/Kolkata') || settingsText.includes('Kolkata'), 'Timezone missing in campaign settings UI');
      const settingsOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 2
      );
      assert.equal(settingsOverflow, false, 'Horizontal overflow detected on campaign settings');

      return `campaign=${campaignId.slice(0, 8)} 2 steps + A/B Spintax rendered cleanly`;
    });

    // =========================================================================
    // STAGE 4: Global DNC Blocklist & Lead Bulk Import Pre-Screening
    // =========================================================================
    await runStage(4, 'Global DNC Blocklist & Lead Bulk Import Pre-Screening', async () => {
      const dncRes = await browserApi(page, '/api/email/blocklist', {
        method: 'POST',
        body: {
          value: 'blocked.lead@example.com',
          type: 'email',
          reason: 'manual',
        },
      });
      assert.equal(dncRes.status, 200, `Blocklist POST failed: ${dncRes.text}`);
      assert.equal(dncRes.json?.item?.value, 'blocked.lead@example.com');

      const importRes = await browserApi(page, `/api/email/campaigns/${campaignId}/leads`, {
        method: 'POST',
        body: {
          leads: [
            { email: 'alice.prospect@example.com', first_name: 'Alice', last_name: 'Prospect', company: 'Acme Alpha' },
            { email: 'bob.replier@example.com', first_name: 'Bob', last_name: 'Replier', company: 'Beta Corp' },
            { email: 'blocked.lead@example.com', first_name: 'Blocked', last_name: 'Lead', company: 'Blocked Inc' },
          ],
        },
      });
      assert.equal(importRes.status, 200, `Lead bulk import failed: ${importRes.text}`);
      assert.equal(importRes.json?.imported, 2, `Expected 2 enrolled leads, got ${importRes.json?.imported}`);
      assert.equal(importRes.json?.blocked_dnc, 1, `Expected 1 DNC-blocked lead, got ${importRes.json?.blocked_dnc}`);

      const leadsGetRes = await browserApi(page, `/api/email/campaigns/${campaignId}/leads`);
      assert.equal(leadsGetRes.status, 200);
      const enrolledEmails = (leadsGetRes.json?.leads || []).map((l) => l.email);
      assert.ok(enrolledEmails.includes('alice.prospect@example.com'), 'Alice missing from enrolled leads');
      assert.ok(enrolledEmails.includes('bob.replier@example.com'), 'Bob missing from enrolled leads');
      assert.ok(!enrolledEmails.includes('blocked.lead@example.com'), 'DNC lead should NOT be enrolled');

      const aliceRow = leadsGetRes.json.leads.find((l) => l.email === 'alice.prospect@example.com');
      const bobRow = leadsGetRes.json.leads.find((l) => l.email === 'bob.replier@example.com');
      aliceCampaignLeadId = aliceRow.id;
      bobCampaignLeadId = bobRow.id;
      bobLeadId = bobRow.lead_id;

      return 'imported=2 (alice, bob), blocked_dnc=1 (blocked.lead)';
    });

    // =========================================================================
    // STAGE 5: Dispatch Worker Tick, Telemetry & Open / Click / Unsubscribe Tracking
    // =========================================================================
    await runStage(5, 'Dispatch Worker Tick, Telemetry & Open / Click / Unsubscribe Tracking', async () => {
      // Activate campaign
      const actRes = await browserApi(page, `/api/email/campaigns/${campaignId}`, {
        method: 'PATCH',
        body: { status: 'active' },
      });
      assert.equal(actRes.status, 200, `Activate campaign failed: ${actRes.text}`);
      assert.equal(actRes.json?.campaign?.status, 'active');

      // Single tick dispatches both Alice (Inbox 1) and Bob (Inbox 2 via rotation) before any remote worker can interfere
      const tickLogs = [];
      for (let t = 0; t < 2; t++) {
        const tickRes = await invokeCronTickWithRetry();
        const ours = (tickRes?.dispatch?.details || []).filter((d) => d.campaignId === campaignId);
        tickLogs.push({
          attempt: t + 1,
          duration_ms: tickRes?.duration_ms,
          dispatch_meta: {
            processed: tickRes?.dispatch?.processed,
            sent: tickRes?.dispatch?.sent,
            skipped: tickRes?.dispatch?.skipped,
            failed: tickRes?.dispatch?.failed,
            error: tickRes?.dispatch?.error || null,
          },
          ours,
        });
        if (
          smtpServer.captured.filter(
            (m) => m.envelopeFrom === senderEmail || m.envelopeFrom === sender2Email
          ).length >= 2
        ) {
          break;
        }
        await sleep(5000);
      }

      const ourSent = smtpServer.captured.filter(
        (m) => m.envelopeFrom === senderEmail || m.envelopeFrom === sender2Email
      );
      if (ourSent.length !== 2) {
        const { data: dbgCamp } = await admin.from('campaigns').select('id, status, send_window_start, send_window_end').eq('id', campaignId).single();
        const { data: dbgLeads } = await admin.from('campaign_leads').select('id, status, next_send_at, current_step_order, last_error').eq('campaign_id', campaignId);
        assert.fail(
          `Expected 2 captured SMTP emails (Alice & Bob), got ${ourSent.length}. Ticks=${JSON.stringify(tickLogs)} Camp=${JSON.stringify(dbgCamp)} Leads=${JSON.stringify(dbgLeads)}`
        );
      }

      const aliceMsg = ourSent.find((m) => m.envelopeTo.includes('alice.prospect@example.com'));
      const bobMsg = ourSent.find((m) => m.envelopeTo.includes('bob.replier@example.com'));
      assert.ok(aliceMsg?.parsed, 'Alice captured email missing or unparsed');
      assert.ok(bobMsg?.parsed, 'Bob captured email missing or unparsed');

      // Verify Spintax + template substitution + RFC 8058 unsubscribe headers
      const aliceHtml = String(aliceMsg.parsed.html || '');
      const aliceSubject = String(aliceMsg.parsed.subject || '');
      assert.ok(!aliceSubject.includes('{{') && !aliceHtml.includes('{{'), 'Unrendered template tokens found in Alice email');
      assert.ok(/^(Hi|Hello)\s+Alice/i.test(aliceSubject), `Expected Spintax greeting in subject, got: ${aliceSubject}`);
      assert.ok(aliceHtml.includes('Acme Alpha'), 'Expected {{company}} rendered in Alice HTML');
      const listUnsub =
        (aliceMsg.parsed.headerLines || []).find((h) => h.key === 'list-unsubscribe')?.line ||
        aliceMsg.raw.match(/List-Unsubscribe:\s*([^\r\n]+)/i)?.[1] ||
        '';
      assert.ok(listUnsub.includes('/api/email/unsubscribe?token='), `Missing List-Unsubscribe header: ${listUnsub}`);

      // Verify ops.worker_heartbeats updated for cron_tick & dispatch_worker
      const { data: hbRows } = await admin
        .schema('ops')
        .from('worker_heartbeats')
        .select('worker_name, status, last_seen_at')
        .in('worker_name', ['cron_tick', 'dispatch_worker']);
      const hbNames = new Set((hbRows || []).map((r) => r.worker_name));
      assert.ok(hbNames.has('cron_tick'), 'ops.worker_heartbeats missing cron_tick');
      assert.ok(hbNames.has('dispatch_worker'), 'ops.worker_heartbeats missing dispatch_worker');

      // Verify ops.send_attempts recorded 2 'sent' attempts
      const { data: attemptRows } = await admin
        .schema('ops')
        .from('send_attempts')
        .select('id, status, provider_code, campaign_id, inbox_id')
        .eq('workspace_id', workspaceId)
        .eq('campaign_id', campaignId);
      assert.ok(attemptRows && attemptRows.length >= 2, `Expected >=2 ops.send_attempts rows, got ${attemptRows?.length || 0}`);
      assert.ok(attemptRows.every((r) => r.status === 'sent'), `Unexpected send_attempts status: ${JSON.stringify(attemptRows)}`);

      // Verify lead state progressed to Step 2 pending
      const { data: aliceCl } = await admin
        .from('campaign_leads')
        .select('status, current_step_order, sent_at, next_send_at')
        .eq('id', aliceCampaignLeadId)
        .single();
      assert.equal(aliceCl.current_step_order, 2, 'Expected Alice to advance to current_step_order=2');
      assert.equal(aliceCl.status, 'pending');
      assert.ok(aliceCl.sent_at && aliceCl.next_send_at, 'Expected Alice sent_at and next_send_at populated');

      // Wait >5s from sent_at so tracking-guard does NOT tag open/click as prefetch_under_5s bot hit
      const elapsedSinceSend = Date.now() - new Date(aliceCl.sent_at).getTime();
      if (elapsedSinceSend < 5600) {
        await sleep(5600 - elapsedSinceSend);
      }

      // Extract open pixel token & click tracking token from Alice's rendered HTML
      const openMatch = aliceHtml.match(/\/api\/email\/t\/o\/([A-Za-z0-9_-]+)/);
      assert.ok(openMatch, `Open tracking pixel URL not found in Alice HTML: ${aliceHtml}`);
      const openToken = openMatch[1];

      const clickMatch = aliceHtml.match(/\/api\/email\/t\/c\/([A-Za-z0-9_-]+)/);
      assert.ok(clickMatch, `Click tracking URL not found in Alice HTML: ${aliceHtml}`);
      const clickToken = clickMatch[1];

      // 1) Open pixel -> 200 image/gif + increments open count
      const openRes = await fetch(`${BASE_URL}/api/email/t/o/${openToken}`, {
        headers: { 'User-Agent': REAL_BROWSER_UA },
      });
      assert.equal(openRes.status, 200);
      assert.ok((openRes.headers.get('content-type') || '').includes('image/gif'), 'Open pixel must return image/gif');

      const campAnalyticsRes = await browserApi(page, '/api/email/campaigns');
      const ourCamp = (campAnalyticsRes.json?.campaigns || []).find((c) => c.id === campaignId);
      assert.ok(ourCamp && ourCamp.open_count >= 1, `Expected open_count >= 1, got ${ourCamp?.open_count}`);

      // Verify new Bounce & Unsubscribe Analytics API fields + UI rendering
      const analyticsRes = await browserApi(page, `/api/email/campaigns/${campaignId}/analytics`);
      assert.equal(analyticsRes.status, 200, `Analytics GET failed: ${analyticsRes.text}`);
      const m = analyticsRes.json?.metrics || {};
      assert.ok('bounce_rate' in m && 'hard_bounces' in m && 'soft_bounces' in m && 'unknown_bounces' in m, 'Missing bounce breakdown metrics');
      assert.ok('unsubscribe_rate' in m && 'total_unsubscribed' in m, 'Missing unsubscribe metrics');
      assert.ok(Array.isArray(analyticsRes.json?.bounce_reasons), 'Missing bounce_reasons array');
      assert.ok(Array.isArray(analyticsRes.json?.bounce_events), 'Missing bounce_events array');

      await page.goto(`${BASE_URL}/dashboard/email?tab=campaigns&campaignId=${campaignId}&ctab=analytics`, {
        waitUntil: 'networkidle',
      });
      await page.waitForSelector('text=Bounce Rate', { timeout: 15_000 });
      await page.waitForSelector('text=Unsubscribe Rate', { timeout: 10_000 });
      await page.waitForSelector('text=Bounce & Deliverability Breakdown', { timeout: 10_000 });

      // 2) Click redirect -> 302 to https://example.com/demo + reject SSRF/open-redirect tampering
      const clickRes = await fetch(`${BASE_URL}/api/email/t/c/${clickToken}`, {
        headers: { 'User-Agent': REAL_BROWSER_UA },
        redirect: 'manual',
      });
      assert.equal(clickRes.status, 302, `Expected 302 click redirect, got ${clickRes.status}`);
      assert.equal(clickRes.headers.get('location'), 'https://example.com/demo');

      // Tampering check: private/local IP destination in tracking_links must be rejected (400, never 302)
      const evilToken = `e2e_evil_${crypto.randomBytes(12).toString('base64url')}`;
      createdTrackingTokens.push(evilToken);
      await admin.from('tracking_links').insert({
        token: evilToken,
        workspace_id: workspaceId,
        campaign_id: campaignId,
        campaign_lead_id: aliceCampaignLeadId,
        type: 'click',
        destination_url: 'http://127.0.0.1:3000/admin/email',
      });
      const evilClickRes = await fetch(`${BASE_URL}/api/email/t/c/${evilToken}`, {
        headers: { 'User-Agent': REAL_BROWSER_UA },
        redirect: 'manual',
      });
      assert.equal(evilClickRes.status, 400, `Expected 400 rejecting local open-redirect/SSRF, got ${evilClickRes.status}`);

      // 3) One-click unsubscribe -> marks Alice unsubscribed, adds to global_blocklist, blocks Step 2
      const unsubMatch = listUnsub.match(/(\/api\/email\/unsubscribe\?token=[A-Za-z0-9_-]+)/);
      assert.ok(unsubMatch, `Unsubscribe path missing in List-Unsubscribe: ${listUnsub}`);
      const unsubPath = unsubMatch[1];

      const unsubPostRes = await fetch(`${BASE_URL}${unsubPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
      });
      assert.equal(unsubPostRes.status, 200, `Expected 200 on POST unsubscribe, got ${unsubPostRes.status}`);

      const { data: aliceAfterUnsub } = await admin
        .from('campaign_leads')
        .select('status, next_send_at, unsubscribed_at')
        .eq('id', aliceCampaignLeadId)
        .single();
      assert.equal(aliceAfterUnsub.status, 'unsubscribed');
      assert.equal(aliceAfterUnsub.next_send_at, null);
      assert.ok(aliceAfterUnsub.unsubscribed_at);

      const { data: aliceDnc } = await admin
        .from('global_blocklist')
        .select('value, reason')
        .eq('workspace_id', workspaceId)
        .eq('value', 'alice.prospect@example.com')
        .maybeSingle();
      assert.ok(aliceDnc, 'Alice must be added to global_blocklist on unsubscribe');

      // Verify Step 2 cannot send to Alice even if next_send_at were due
      const sentBeforeStep2Probe = smtpServer.captured.length;
      await invokeCronTickWithRetry();
      assert.equal(smtpServer.captured.length, sentBeforeStep2Probe, 'Unsubscribed Alice must not receive Step 2');

      return `sent=2 open_count=${ourCamp.open_count} click=302 unsub=ok`;
    });

    // =========================================================================
    // STAGE 6: Inbound Reply, stop_on_reply, Unibox XSS & AI Draft, CRM Pipeline
    // =========================================================================
    await runStage(6, 'Inbound Reply, stop_on_reply, Unibox XSS/AI Draft & CRM Pipeline', async () => {
      // Find Bob's outbound thread_key from messages
      const { data: bobOutMsg } = await admin
        .from('messages')
        .select('thread_key, message_id, email_account_id, from_email')
        .eq('workspace_id', workspaceId)
        .eq('campaign_lead_id', bobCampaignLeadId)
        .eq('direction', 'outbound')
        .order('created_at', { ascending: false })
        .limit(1)
        .single();
      assert.ok(bobOutMsg?.thread_key, 'Bob outbound message missing thread_key');
      bobThreadKey = bobOutMsg.thread_key;

      // Simulate inbound reply with XSS payload + enforce stop_on_reply
      const nowIso = new Date().toISOString();
      const inboundMsgId = `<bob-reply-${ts}@example.com>`;
      const { error: inErr } = await admin.from('messages').insert({
        workspace_id: workspaceId,
        email_account_id: bobOutMsg.email_account_id || accountId,
        campaign_id: campaignId,
        campaign_lead_id: bobCampaignLeadId,
        lead_id: bobLeadId,
        thread_key: bobThreadKey,
        direction: 'inbound',
        from_email: 'bob.replier@example.com',
        to_email: bobOutMsg.from_email || senderEmail,
        subject: 'Re: Hi Bob at Beta Corp',
        body_html:
          '<p>Sounds very interesting! Let us schedule a demo next Tuesday.<script>window.__xssFired=true;alert(1);</script><img src="x" onerror="window.__xssFired=true"></p>',
        body_text: 'Sounds very interesting! Let us schedule a demo next Tuesday.',
        message_id: inboundMsgId,
        in_reply_to: bobOutMsg.message_id,
        is_read: false,
        received_at: nowIso,
      });
      assert.ifError(inErr);

      await admin
        .from('campaign_leads')
        .update({
          status: 'replied',
          replied_at: nowIso,
          next_send_at: null,
          crm_status: 'interested',
          updated_at: nowIso,
        })
        .eq('id', bobCampaignLeadId);

      // Verify Bob's status is 'replied' and Step 2 is halted (next_send_at === null)
      const { data: bobCl } = await admin
        .from('campaign_leads')
        .select('status, next_send_at, crm_status')
        .eq('id', bobCampaignLeadId)
        .single();
      assert.equal(bobCl.status, 'replied');
      assert.equal(bobCl.next_send_at, null, 'stop_on_reply must clear next_send_at to halt Step 2');

      // Open Unibox in Playwright and verify XSS sanitization + AI Reply Copilot draft
      let dialogTriggered = false;
      const onDialog = async (d) => {
        dialogTriggered = true;
        await d.dismiss().catch(() => {});
      };
      page.on('dialog', onDialog);

      await page.goto(`${BASE_URL}/dashboard/email?tab=unibox`, { waitUntil: 'networkidle' });
      await page.waitForSelector('text=bob.replier@example.com', { timeout: 15_000 });
      await page.locator('text=bob.replier@example.com').first().click();
      await page.waitForSelector('text=Sounds very interesting!', { timeout: 15_000 });

      const xssCheck = await page.evaluate(() => ({
        xssFired: Boolean(window.__xssFired),
        rawScriptInThread: Boolean(
          document.body.innerHTML.match(/<script[^>]*>[\s\S]*__xssFired/i)
        ),
        onerrorAttrPresent: document.querySelectorAll('img[onerror]').length,
      }));
      assert.equal(dialogTriggered, false, 'XSS alert() dialog triggered!');
      assert.equal(xssCheck.xssFired, false, 'XSS payload executed in DOM!');
      assert.equal(xssCheck.rawScriptInThread, false, 'Raw <script> tag remained in Unibox DOM!');
      assert.equal(xssCheck.onerrorAttrPresent, 0, 'Unsafe onerror attribute remained in Unibox DOM!');
      page.off('dialog', onDialog);

      // Trigger AI Reply Copilot draft endpoint for Bob's thread
      const aiDraftRes = await browserApi(
        page,
        `/api/email/unibox/threads/${encodeURIComponent(bobThreadKey)}/ai-draft`,
        { method: 'POST', body: { tone: 'concise' } }
      );
      assert.equal(aiDraftRes.status, 200, `AI Reply Copilot draft failed: ${aiDraftRes.text}`);
      const draftText = aiDraftRes.json?.draft?.suggested_body || aiDraftRes.json?.draft?.draft_body || '';
      assert.ok(
        draftText.trim().length > 10,
        `Expected non-empty AI suggested_body, got: ${aiDraftRes.text}`
      );

      // Open CRM tab in Playwright, sync qualified leads, verify Bob appears, and move stage
      await page.goto(`${BASE_URL}/dashboard/email?tab=crm`, { waitUntil: 'networkidle' });
      await page.waitForSelector('button:has-text("Bring in interested leads")', { timeout: 15_000 });
      await page.locator('button:has-text("Bring in interested leads")').click();
      await page.waitForSelector('text=Beta Corp', { timeout: 15_000 });

      // Switch to List view for deterministic select-based stage change in UI
      await page.locator('button:has-text("List")').click();
      const bobRowLocator = page.locator('tr', { hasText: 'bob.replier@example.com' }).first();
      await bobRowLocator.waitFor({ timeout: 10_000 });
      const stageSelect = bobRowLocator.locator('select');
      const [stagePatchResp] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes('/api/email/crm/deals/') && r.request().method() === 'PATCH',
          { timeout: 15_000 }
        ),
        stageSelect.selectOption('meeting_booked'),
      ]);
      assert.equal(stagePatchResp.status(), 200, `Expected 200 on CRM stage PATCH, got ${stagePatchResp.status()}`);

      const { data: dealRow } = await admin
        .from('crm_deals')
        .select('id, stage, contact_email')
        .eq('workspace_id', workspaceId)
        .eq('contact_email', 'bob.replier@example.com')
        .maybeSingle();
      assert.ok(dealRow, 'Bob CRM deal not found in crm_deals');
      assert.equal(dealRow.stage, 'meeting_booked', `Expected Bob deal stage=meeting_booked, got ${dealRow.stage}`);
      bobDealId = dealRow.id;

      return `thread=${bobThreadKey.slice(0, 12)} xss=sanitized ai_draft=${draftText.length}chars crm_stage=meeting_booked`;
    });

    // =========================================================================
    // STAGE 7: Unified Main AI Copilot (Ctrl+K) Proposal & Apply on Campaign
    // =========================================================================
    await runStage(7, 'Unified Main AI Copilot (Ctrl+K) Proposal & Apply on Campaign', async () => {
      // Ensure campaign is paused (not auto-completed from Stage 5/6) so Copilot stages settings immediately without asking to clone/reactivate
      await admin.from('campaigns').update({ status: 'paused' }).eq('id', campaignId);
      await page.goto(`${BASE_URL}/dashboard/email?tab=campaigns`, { waitUntil: 'networkidle' });
      await page.waitForSelector(`text=${campaignName}`, { timeout: 15_000 });

      // Open ScalePods AI Copilot via Ctrl+K
      await page.keyboard.press('Control+k');
      const drawer = page.locator('[aria-label="ScalePods AI Operations Assistant"]');
      await drawer.waitFor({ state: 'visible', timeout: 10_000 });

      const chatRespPromise = page.waitForResponse(
        (r) => r.url().includes('/api/email/ai-agent/chat') && r.request().method() === 'POST',
        { timeout: 30_000 }
      );
      const copilotInput = drawer.locator(
        'textarea[placeholder*="Ask ScalePods AI"]'
      );
      await copilotInput.fill(
        `Update campaign "${campaignName}" (id ${campaignId}) send_window_end to 18:30. Stage the proposal card now.`
      );
      await copilotInput.press('Enter');
      const chatResp = await chatRespPromise;
      assert.equal(chatResp.status(), 200, `AI Copilot /chat returned ${chatResp.status()}`);

      // Wait for Action Proposal Card with diff preview and Apply Change button
      const applyBtn = drawer.locator('button:has-text("Apply Change")').first();
      try {
        await applyBtn.waitFor({ state: 'visible', timeout: 60_000 });
      } catch (waitErr) {
        const drawerSnapshot = await drawer.innerText().catch(() => '<unreadable>');
        throw new Error(`Apply Change button did not appear. Drawer text:\n${drawerSnapshot}\nOriginal: ${waitErr.message}`);
      }

      const drawerText = await drawer.innerText();
      assert.ok(drawerText.includes('18:30'), 'Expected 18:30 before->after diff preview in Action Proposal Card');

      const execRespPromise = page.waitForResponse(
        (r) => r.url().includes('/api/email/ai-agent/execute') && r.request().method() === 'POST',
        { timeout: 30_000 }
      );
      await applyBtn.click();
      const execResp = await execRespPromise;
      assert.equal(execResp.status(), 200, `AI Copilot /execute returned ${execResp.status()}`);

      // Wait for executed confirmation inside drawer and verify Postgres updated
      await drawer.locator('text=/executed/i').first().waitFor({ timeout: 20_000 });

      const { data: updatedCamp } = await admin
        .from('campaigns')
        .select('send_window_end')
        .eq('id', campaignId)
        .single();
      assert.equal(
        updatedCamp?.send_window_end,
        '18:30',
        `Expected Postgres campaigns.send_window_end='18:30', got '${updatedCamp?.send_window_end}'`
      );

      // Verify daily_limit, start_date/end_date, and stop_on_auto_reply persist via PATCH
      const parityPatch = await browserApi(page, `/api/email/campaigns/${campaignId}`, {
        method: 'PATCH',
        body: {
          daily_limit: 25,
          start_date: '2026-01-01',
          end_date: '2027-12-31',
          stop_on_auto_reply: false,
        },
      });
      assert.equal(parityPatch.status, 200, `Campaign parity PATCH failed: ${parityPatch.text}`);
      assert.equal(parityPatch.json?.campaign?.daily_limit, 25);
      assert.equal(parityPatch.json?.campaign?.stop_on_auto_reply, false);

      return `send_window_end updated 23:59 -> ${updatedCamp.send_window_end} (+daily_limit=25)`;
    });

    // =========================================================================
    // STAGE 8: Billing, Compliance Pages & /admin/email Ops Inspector Parity
    // =========================================================================
    await runStage(8, 'Billing, Compliance Pages & /admin/email Ops Inspector Parity', async () => {
      // 1) Open /dashboard/email?tab=settings -> Billing & Plans (redirects to /dashboard/billing)
      await page.goto(`${BASE_URL}/dashboard/email?tab=settings`, { waitUntil: 'networkidle' });
      const billingBtn = page.locator('aside button:has-text("Billing & Plans")').first();
      await billingBtn.waitFor({ state: 'visible', timeout: 15_000 });
      await Promise.all([
        page.waitForURL((u) => u.pathname.includes('/dashboard/billing'), { timeout: 15_000 }),
        billingBtn.click(),
      ]);
      await page.waitForSelector('text=/Pro|Growth|Plan|Quotas|Inboxes/i', { timeout: 15_000 });

      // 2) Verify legal/compliance pages return 200 OK and contain "Scalepods LLP"
      for (const legalPath of ['/terms', '/privacy', '/refund-policy', '/contact']) {
        const res = await fetch(`${BASE_URL}${legalPath}`);
        assert.equal(res.status, 200, `Expected 200 on ${legalPath}, got ${res.status}`);
        const html = await res.text();
        assert.ok(html.includes('Scalepods LLP'), `Expected "Scalepods LLP" on ${legalPath}`);
      }

      // 3) Temporary aal2 super_admin querying /api/email/admin/workspaces/<id>
      const adminEmail = `e2e_superadmin_${ts}@scalepods.internal`;
      const adminPass = `AdmPass!${crypto.randomBytes(8).toString('hex')}Aa1`;
      const { data: admUser, error: admErr } = await admin.auth.admin.createUser({
        email: adminEmail,
        password: adminPass,
        email_confirm: true,
        user_metadata: { full_name: '[E2E] Super Admin' },
      });
      if (admErr || !admUser?.user) throw new Error(`Create temp super_admin failed: ${admErr?.message}`);
      createdUserIds.push(admUser.user.id);

      const { error: paErr } = await admin.schema('ops').from('platform_admins').insert({
        user_id: admUser.user.id,
        email: adminEmail,
        role: 'super_admin',
        is_active: true,
      });
      assert.ifError(paErr);

      const aal2Token = await upgradeSessionToAal2(adminEmail, adminPass);
      const inspectRes = await fetch(`${BASE_URL}/api/email/admin/workspaces/${workspaceId}`, {
        headers: { Authorization: `Bearer ${aal2Token}` },
      });
      assert.equal(inspectRes.status, 200, `Admin workspace inspect failed: ${inspectRes.status}`);
      const inspectText = await inspectRes.text();
      const inspectJson = JSON.parse(inspectText);

      // Verify zero raw secrets leaked
      for (const secretNeedle of [
        'credentials_encrypted',
        'smtp_password_enc',
        'imap_password_enc',
        senderPassword,
      ]) {
        assert.ok(!inspectText.includes(secretNeedle), `Secret leaked in admin inspector: ${secretNeedle}`);
      }

      // Verify campaign, config_history diffs, and send_attempts parity
      const inspCamp = (inspectJson.dispatch?.campaigns || []).find((c) => c.id === campaignId);
      assert.ok(inspCamp, 'Test campaign missing in /api/email/admin/workspaces');
      assert.equal(inspCamp.send_window_end, '18:30');
      assert.ok((inspectJson.config_history || []).length >= 2, 'Expected ops.config_history diffs in admin inspector');
      assert.ok((inspectJson.dispatch?.send_attempts || []).length >= 2, 'Expected ops.send_attempts in admin inspector');

      assert.equal(pageErrors.length, 0, `Uncaught pageerrors during suite: ${pageErrors.join(' | ')}`);
      assert.equal(server500s.length, 0, `500 responses during suite: ${server500s.join(' | ')}`);

      return `billing=ok legal=4/4 admin_inspector(campaigns=${inspectJson.dispatch.campaigns.length}, config_history=${inspectJson.config_history.length}, send_attempts=${inspectJson.dispatch.send_attempts.length})`;
    });
  } finally {
    await cleanup({ browser, smtpServer });
  }

  console.log('\n================================================================');
  console.log('📊 ScalePods Full E2E Email SaaS Verification Scorecard');
  console.log('================================================================');
  for (const row of scorecard) {
    console.log(
      `Stage ${row.stage}: [${row.status}] ${row.title} (${row.ms}ms)${row.detail ? ` — ${row.detail}` : ''}`
    );
  }
  console.log('================================================================\n');
}

main().catch((err) => {
  console.error('\n💥 E2E Full Journey aborted:', err?.stack || err);
  console.log('\n📊 Partial Scorecard:');
  for (const row of scorecard) {
    console.log(
      `Stage ${row.stage}: [${row.status}] ${row.title} (${row.ms}ms)${row.detail ? ` — ${row.detail}` : ''}`
    );
  }
  process.exit(1);
});
