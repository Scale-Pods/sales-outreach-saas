import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { resolveRecipients } from '../lib/email/notification-recipients';
import { getWorkspaceNotificationSettings } from '../lib/email/reply-notifications';

function loadDotEnvIfNeeded(envPath: string) {
  if (!fs.existsSync(envPath)) return;
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadDotEnvIfNeeded(path.resolve(process.cwd(), '.env.local'));

async function main() {
  // 1. Verify Migration 048 RLS policies and column-level privileges (Item B)
  const sqlPath = path.resolve(
    process.cwd(),
    'supabase/migrations/email/048_notification_recipients_and_deliveries.sql'
  );
  const sql = fs.readFileSync(sqlPath, 'utf8');

  assert.ok(sql.includes('DROP POLICY IF EXISTS "Workspace admins can manage notification recipients"'));
  assert.ok(sql.includes('REVOKE ALL ON public.notification_recipients FROM PUBLIC, anon, authenticated;'));
  assert.ok(sql.includes('GRANT SELECT ('));
  const recGrantBlock = sql.match(/GRANT SELECT \(([^)]+)\) ON public\.notification_recipients TO authenticated;/);
  assert.ok(recGrantBlock, 'Missing column-level SELECT grant on notification_recipients');
  assert.ok(!recGrantBlock[1].includes('verification_token_hash'), 'verification_token_hash must NEVER be readable by authenticated clients');

  const delivGrantBlock = sql.match(/GRANT SELECT \(([^)]+)\) ON public\.notification_deliveries TO authenticated;/);
  assert.ok(delivGrantBlock, 'Missing column-level SELECT grant on notification_deliveries');
  assert.ok(!delivGrantBlock[1].includes('payload_json'), 'payload_json (contains stop-alerts URL token) must not be readable by authenticated');
  assert.ok(sql.includes('REVOKE ALL ON public.notification_deliveries FROM PUBLIC, anon, authenticated;'));
  assert.ok(sql.includes('REVOKE ALL ON public.system_mailer_events FROM PUBLIC, anon, authenticated;'));
  assert.ok(!/CREATE POLICY[^\n]*system_mailer_events/i.test(sql), 'system_mailer_events must have zero client policies');
  assert.ok(sql.includes('migrated_to_recipients_at'), 'workspaces.migrated_to_recipients_at required');
  assert.ok(sql.includes("'sending'"), 'notification_deliveries status CHECK must include sending');
  assert.ok(
    !sql.includes("ARRAY[]::text[]),\n    ARRAY['positive', 'disconnect']::text[]"),
    'Backfill must preserve workspace flags verbatim without overriding empty []'
  );

  // 1b. Zero select('*') on notification_recipients / notification_deliveries / system_mailer_events
  const walkFiles = (dir: string): string[] => {
    const res: string[] = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) res.push(...walkFiles(full));
      else if (/\.(ts|tsx)$/.test(ent.name)) res.push(full);
    }
    return res;
  };
  for (const file of [...walkFiles(path.resolve(process.cwd(), 'app')), ...walkFiles(path.resolve(process.cwd(), 'lib'))]) {
    const src = fs.readFileSync(file, 'utf8');
    const starMatch = src.match(/\.from\(['"](notification_recipients|notification_deliveries|system_mailer_events)['"]\)\s*\.select\(\s*['"]\*['"]/);
    assert.ok(!starMatch, `Disallowed select('*') on ${starMatch?.[1]} in ${file}`);
  }

  // 1c. Storage pruning scrubs notification_deliveries.payload_json after 30d and deletes rows after 90d
  const pruneSrc = fs.readFileSync(path.resolve(process.cwd(), 'lib/email/data-pruning.ts'), 'utf8');
  assert.ok(pruneSrc.includes('scrubNotificationPayloadsInBatch'), 'Missing 30d payload_json nulling helper');
  assert.ok(pruneSrc.includes("payload_json: null"), 'Missing payload_json: null update in pruning');
  assert.ok(pruneSrc.includes("deleteOlderInBatch(admin, 'notification_deliveries', 'created_at', cutoff90d)"), 'Missing 90d notification_deliveries retention cleanup');

  // 2. Verify Auth Mail & Token Security invariants (Item C)
  const authActions = fs.readFileSync(path.resolve(process.cwd(), 'app/actions/auth.tsx'), 'utf8');
  const authMail = fs.readFileSync(path.resolve(process.cwd(), 'lib/platform/auth-mail.ts'), 'utf8');
  assert.ok(authActions.includes('checkPersistentRateLimit'), 'Auth actions must use persistent per-IP & per-email rate limiter');
  assert.ok(authActions.includes('hashTokenNonce'), 'Reset & verify tokens must be hashed at rest');
  assert.ok(authActions.includes('timingSafeEqual'), 'Reset & verify token hashes must compare in constant time');
  assert.ok(authActions.includes('email_verify_hash'), 'Email verification tokens must be single-use via email_verify_hash');
  assert.ok(!authMail.includes('${email.url}'), 'Auth mail must never log raw email URLs/tokens');

  // 3. Verify cron/sync routes export maxDuration = 300 (Item D)
  for (const rel of [
    'app/api/email/cron/tick/route.ts',
    'app/api/email/cron/reply-sync/route.ts',
    'app/api/email/sync/replies/route.ts',
  ]) {
    const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert.ok(src.includes('maxDuration = 300'), `${rel} must export maxDuration = 300`);
  }

  // 4. Live Deep-Link 404 & Redirect Query Preservation + RLS live check (if local server + Supabase keys are up)
  const baseUrl = 'http://127.0.0.1:3000';
  let serverUp = false;
  for (let attempt = 0; attempt < 2 && !serverUp; attempt++) {
    try {
      const r = await fetch(`${baseUrl}/api/email/health`, { signal: AbortSignal.timeout(5000) });
      serverUp = r.ok;
    } catch {}
  }

  const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const pubKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

  if (serverUp && supaUrl && pubKey && serviceKey) {
    // 4a. Unauthenticated deep link preserves workspace, thread, message in ?next=
    const deepPath = '/dashboard/email?tab=unibox&workspace=ws-a&thread=thr-b&message=msg-c';
    const redir = await fetch(`${baseUrl}${deepPath}`, { redirect: 'manual' });
    assert.ok(redir.status >= 300 && redir.status < 400, `Expected redirect for unauth ${deepPath}, got ${redir.status}`);
    const loc = redir.headers.get('location') || '';
    const locUrl = new URL(loc, baseUrl);
    const preservedNext = locUrl.searchParams.get('next') || '';
    assert.equal(preservedNext, deepPath, 'Login redirect must preserve workspace, thread, message params');

    // 4a-bis. Cron tick rejects mismatched secret length with 401 (never throws 500)
    const cronMismatch = await fetch(`${baseUrl}/api/email/cron/tick`, {
      method: 'POST',
      headers: { Authorization: 'Bearer x' },
    });
    assert.ok(cronMismatch.status === 401 || cronMismatch.status === 503, `Expected 401/503 on short CRON_SECRET, got ${cronMismatch.status}`);

    const cronLongMismatch = await fetch(`${baseUrl}/api/email/cron/tick`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${'z'.repeat(256)}` },
    });
    assert.ok(cronLongMismatch.status === 401 || cronLongMismatch.status === 503, `Expected 401/503 on long CRON_SECRET, got ${cronLongMismatch.status}`);

    // 4b. Cross-workspace thread/notes/ai-draft endpoints return 404 (not 200/403 existence leak)
    const admin = createClient(supaUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const ts = Date.now();
    const emailA = `e2e_sec_a_${ts}@scalepods.internal`;
    const passA = `ScalePods!Sec${ts}`;
    let userIdA: string | null = null;
    try {
      const { data: uA, error: uErr } = await admin.auth.admin.createUser({
        email: emailA,
        password: passA,
        email_confirm: true,
        user_metadata: { name: 'Sec Test A' },
      });
      if (uErr || !uA?.user) throw new Error(`Failed creating test user: ${uErr?.message}`);
      userIdA = uA.user.id;

      const userClient = createClient(supaUrl, pubKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: signData, error: sErr } = await userClient.auth.signInWithPassword({
        email: emailA,
        password: passA,
      });
      if (sErr || !signData.session) throw new Error(`Failed sign-in: ${sErr?.message}`);

      const bearer = signData.session.access_token;
      const bogusThread = `nonexistent-other-ws-thread-${ts}`;

      // Provision workspace for A via context endpoint first
      const ctxRes = await fetch(`${baseUrl}/api/email/workspace/context`, {
        headers: { Authorization: `Bearer ${bearer}` },
      });
      assert.equal(ctxRes.status, 200);

      const ctxJson = (await ctxRes.json().catch(() => ({}))) as { activeWorkspaceId?: string; workspace?: { id?: string } };
      const wsIdA = ctxJson.activeWorkspaceId || ctxJson.workspace?.id || '';

      // Verify notifications read endpoints + resolveRecipients handle missing/42703 048 columns cleanly without crashing
      for (const getEp of [
        '/api/email/notifications/recipients?include_custom_campaigns=true&include_workspace=true',
        '/api/email/notifications/deliveries?page=1&page_size=5',
      ]) {
        const res = await fetch(`${baseUrl}${getEp}`, {
          headers: { Authorization: `Bearer ${bearer}` },
        });
        assert.equal(res.status, 200, `Expected 200 on ${getEp} even pre-hardened 048, got ${res.status}`);
      }
      if (wsIdA) {
        const legacySettings = await getWorkspaceNotificationSettings(wsIdA);
        const resolvedPre = await resolveRecipients(wsIdA, null, 'positive', legacySettings);
        assert.equal(resolvedPre.routingMode, 'inherit');
      }

      const routeChecks: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [
        { method: 'GET', path: `/api/email/unibox/threads/${bogusThread}` },
        { method: 'PATCH', path: `/api/email/unibox/threads/${bogusThread}`, body: { is_read: true } },
        { method: 'PATCH', path: `/api/email/unibox/threads/${bogusThread}`, body: { crm_status: 'interested' } },
        { method: 'GET', path: `/api/email/unibox/threads/${bogusThread}/notes` },
        { method: 'GET', path: `/api/email/unibox/threads/${bogusThread}/ai-draft` },
        { method: 'POST', path: `/api/email/unibox/threads/${bogusThread}/ai-draft`, body: {} },
        { method: 'POST', path: `/api/email/unibox/threads/${bogusThread}/reply`, body: { bodyText: 'hi' } },
        { method: 'PATCH', path: `/api/email/unibox/threads/${bogusThread}/assign`, body: { assigned_to_user_id: null } },
        { method: 'POST', path: '/api/email/unibox/reply', body: { threadKey: bogusThread, bodyText: 'hi' } },
        { method: 'POST', path: '/api/email/unibox/triage', body: { mode: 'single', threadKey: bogusThread } },
        { method: 'POST', path: '/api/email/unibox/polish', body: { draftText: 'Hello there', mode: 'polish', threadKey: bogusThread } },
      ];
      for (const chk of routeChecks) {
        const res = await fetch(`${baseUrl}${chk.path}`, {
          method: chk.method,
          headers: {
            Authorization: `Bearer ${bearer}`,
            ...(chk.body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(chk.body ? { body: JSON.stringify(chk.body) } : {}),
        });
        assert.equal(res.status, 404, `Expected 404 on ${chk.method} ${chk.path} for nonexistent/cross-workspace thread, got ${res.status}`);
      }

      // Check whether updated migration 048 is live (check new column migrated_to_recipients_at)
      const migProbe = await userClient.from('workspaces').select('migrated_to_recipients_at').limit(1);
      if (migProbe.error && (migProbe.error.code === '42P01' || migProbe.error.code === '42703' || /schema cache/i.test(migProbe.error.message))) {
        console.log('LIVE_DB_048_UPDATED_PENDING: Hardened Migration 048 DDL not yet applied on remote DB; static SQL policy & privilege checks verified');
      } else {
        const probe = await userClient.from('notification_recipients').select('verification_token_hash').limit(1);
        assert.ok(probe.error, 'Authenticated client must NOT be able to select verification_token_hash');
        const payloadProbe = await userClient.from('notification_deliveries').select('payload_json').limit(1);
        assert.ok(payloadProbe.error, 'Authenticated client must NOT be able to select payload_json');
        const updProbe = await userClient
          .from('notification_recipients')
          .update({ status: 'verified' } as any)
          .eq('email', 'nonexistent@example.com');
        assert.ok(updProbe.error, 'Authenticated member must NOT be able to update status=verified directly');
        const sysProbe = await userClient.from('system_mailer_events').select('id').limit(1);
        assert.ok(sysProbe.error, 'Regular member must NOT be able to read system_mailer_events');
        console.log('LIVE_DB_048_RLS_VERIFIED');
      }
    } finally {
      if (userIdA) {
        const { data: wsRows } = await admin
          .from('workspaces')
          .select('id')
          .eq('owner_id', userIdA);
        for (const w of wsRows || []) {
          await admin.from('workspaces').delete().eq('id', w.id);
        }
        await admin.auth.admin.deleteUser(userIdA);
      }
    }
  } else {
    console.log('LIVE_HTTP_CHECKS_SKIPPED (server or Supabase env unavailable)');
  }

  console.log('verify_notification_rls_and_security: ALL ASSERTIONS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
