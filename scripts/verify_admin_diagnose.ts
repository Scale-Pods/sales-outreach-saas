/**
 * Diagnose + support fixes for the developer admin console.
 * Run: npx tsx scripts/verify_admin_diagnose.ts
 */
import assert from 'node:assert/strict';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
import { diagnoseWorkspace } from '../lib/email/admin/diagnose';
import { ADMIN_FIX_ACTIONS, AdminFixError, isAdminFixAction, runAdminFix } from '../lib/email/admin/fixes';
import { ADMIN_ROLE_PERMISSIONS, roleHasAdminPermission } from '../lib/email/admin/auth';

const WS = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const now = new Date('2026-12-16T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const H = 3600_000;

function seed() {
  return {
    email_accounts: [
      { id: 'a-reconnect', workspace_id: WS, email: 'one@acme.test', is_active: true, status: 'needs_reconnect', connection_status: 'needs_reconnect', last_error: 'invalid_grant', daily_send_limit: 30, emails_sent_today: 0, consecutive_hard_bounces: 0 },
      { id: 'a-error', workspace_id: WS, email: 'two@acme.test', is_active: true, status: 'connected', connection_status: 'connected', last_error: 'SMTP 421 try later', last_sync_error: null, daily_send_limit: 30, emails_sent_today: 30, consecutive_hard_bounces: 4 },
      { id: 'a-other', workspace_id: OTHER, email: 'x@other.test', is_active: true, status: 'connected', connection_status: 'connected', last_error: 'other ws error', daily_send_limit: 30, emails_sent_today: 0 },
    ],
    campaigns: [
      { id: 'c-noinbox', workspace_id: WS, name: 'No inbox', status: 'active', timezone: 'Asia/Kolkata', send_window_start: '09:00', send_window_end: '17:00' },
      { id: 'c-ok', workspace_id: WS, name: 'Working', status: 'active', timezone: 'Asia/Kolkata', send_window_start: '09:00', send_window_end: '17:00' },
      { id: 'c-paused', workspace_id: WS, name: 'Paused', status: 'paused' },
    ],
    campaign_accounts: [{ campaign_id: 'c-ok', email_account_id: 'a-error', workspace_id: WS }],
    campaign_leads: [
      { id: 'l1', workspace_id: WS, campaign_id: 'c-ok', status: 'pending', next_send_at: ago(3 * H), dispatch_lock_until: null },
      { id: 'l2', workspace_id: WS, campaign_id: 'c-ok', status: 'pending', next_send_at: ago(10 * 60_000), dispatch_lock_until: null },
      { id: 'l3', workspace_id: WS, campaign_id: 'c-ok', status: 'queued', next_send_at: ago(5 * H), dispatch_lock_until: ago(2 * H) },
      { id: 'l4', workspace_id: OTHER, campaign_id: 'cx', status: 'queued', dispatch_lock_until: ago(5 * H) },
    ],
    webhooks: [
      { id: 'w-bad', workspace_id: WS, name: 'Zap', url: 'https://hooks.example.test/abc', is_active: true },
      { id: 'w-good', workspace_id: WS, name: 'CRM', url: 'https://crm.example.test/in', is_active: true },
    ],
    webhook_deliveries: [
      ...[1, 2, 3, 4, 5].map((i) => ({ id: `d${i}`, webhook_id: 'w-bad', workspace_id: WS, status_code: 429, delivered_at: ago(i * H) })),
      ...[1, 2, 3, 4, 5].map((i) => ({ id: `g${i}`, webhook_id: 'w-good', workspace_id: WS, status_code: i === 1 ? 500 : 200, delivered_at: ago(i * H) })),
    ],
    verification_jobs: [
      { id: 'v-stuck', workspace_id: WS, status: 'processing', total_emails: 50, processed_emails: 10, created_at: ago(8 * H) },
      { id: 'v-done', workspace_id: WS, status: 'completed', total_emails: 5, processed_emails: 5, created_at: ago(30 * H) },
    ],
    lead_gen_jobs: [{ id: 'lg1', workspace_id: WS, status: 'running', created_at: ago(2 * H) }],
    ai_reply_drafts: [
      { id: 'r1', workspace_id: WS, status: 'pending', created_at: ago(30 * H) },
      { id: 'r2', workspace_id: WS, status: 'pending', created_at: ago(2 * H) },
    ],
    workspace_billing_profiles: [{ workspace_id: WS, credit_balance_paise: 5000 }],
  };
}

async function main() {
  const db = createFakeSupabase(seed());
  const ops = createFakeSupabase({ worker_heartbeats: [{ worker_name: 'cron_tick', last_seen_at: ago(9 * H) }] });
  const d = await diagnoseWorkspace(db, ops, WS, now);
  const ids = d.findings.map((f) => f.id);
  assert.deepEqual(d.checksFailed, [], 'no check should fail: ' + d.checksFailed.join(' | '));
  for (const want of [
    'engine.stale', 'inbox.reconnect.a-reconnect', 'inbox.error.a-error', 'inbox.limit.a-error', 'inbox.bounces.a-error',
    'campaign.no_inbox.c-noinbox', 'campaign.overdue.c-ok', 'queue.stuck_locks', 'webhook.failing.w-bad',
    'jobs.verification.v-stuck', 'jobs.lead_gen', 'replies.backlog', 'credits.low',
  ]) assert.ok(ids.includes(want), `missing finding ${want}; got ${ids.join(', ')}`);
  assert.ok(!ids.includes('webhook.failing.w-good'), 'a webhook with a recent success is not failing');
  assert.ok(!ids.includes('jobs.verification.v-done'));
  assert.ok(!ids.some((i) => i.includes('a-other')), 'other workspace must not leak in');
  assert.ok(!ids.includes('inbox.error.a-reconnect'), 'reconnect replaces the generic error finding');
  assert.equal(d.findings[0].severity, 'critical', 'critical first');
  const overdue = d.findings.find((f) => f.id === 'campaign.overdue.c-ok')!;
  assert.match(overdue.title, /^1 lead /, 'only the lead over an hour late counts');
  assert.match(d.findings.find((f) => f.id === 'replies.backlog')!.title, /^1 AI reply draft/);
  for (const f of d.findings) {
    assert.ok(f.customerMessage.length > 20, 'every finding has a customer message');
    assert.ok(!/invalid_grant|SMTP 421/.test(f.customerMessage), 'raw errors never go in the customer message');
    for (const fx of f.fixes) assert.ok(isAdminFixAction(fx.action), 'only allow-listed fixes are offered');
  }

  // Healthy engine: no engine finding. Failing query: other checks still run.
  const ops2 = createFakeSupabase({ worker_heartbeats: [{ worker_name: 'cron_tick', last_seen_at: ago(60_000) }] });
  const d2 = await diagnoseWorkspace(db, ops2, WS, now);
  assert.ok(!d2.findings.some((f) => f.id === 'engine.stale'));
  const brokenDb = { from: (t: string) => (t === 'webhooks' ? { select: () => { throw new Error('boom'); } } : db.from(t)) };
  const d3 = await diagnoseWorkspace(brokenDb, null, WS, now);
  assert.equal(d3.checksFailed.length, 1);
  assert.match(d3.checksFailed[0], /^webhooks: boom/);
  assert.ok(d3.findings.some((f) => f.id === 'credits.low'));

  // Fixes.
  const fdb = createFakeSupabase(seed());
  const rows = (t: string) => fdb.from(t).select('*');
  const p = await runAdminFix(fdb, WS, 'inbox.pause', 'a-error', { now });
  assert.equal(p.changed, true);
  assert.equal((p.after as any).is_active, false);
  assert.equal((p.after as any).pause_reason, 'Paused by ScalePods support');
  assert.equal((await runAdminFix(fdb, WS, 'inbox.pause', 'a-error', { now })).changed, false, 'second pause is a no-op');

  const c = await runAdminFix(fdb, WS, 'inbox.clear_error', 'a-error', { now });
  assert.equal(c.changed, true);
  assert.equal((c.after as any).last_error, null);
  await assert.rejects(runAdminFix(fdb, WS, 'inbox.clear_error', 'a-reconnect', { now }), (e: any) => e instanceof AdminFixError && e.code === 'NEEDS_RECONNECT');

  await assert.rejects(runAdminFix(fdb, WS, 'inbox.pause', 'a-other', { now }), (e: any) => e instanceof AdminFixError && e.status === 404, 'cannot touch another workspace');
  const other = (await rows('email_accounts')).data.find((r: any) => r.id === 'a-other');
  assert.equal(other.is_active, true);

  const w = await runAdminFix(fdb, WS, 'webhook.pause', 'w-bad', { now });
  assert.equal((w.after as any).is_active, false);

  let advanced = 0;
  const v = await runAdminFix(fdb, WS, 'verification.retry', 'v-stuck', {
    now,
    advanceVerificationJob: async (jobId) => {
      advanced++;
      await fdb.from('verification_jobs').update({ processed_emails: 50, status: 'completed' }).eq('id', jobId);
    },
  });
  assert.equal(advanced, 1);
  assert.equal(v.changed, true);
  assert.match(v.message, /completed \(50 of 50/);
  const vd = await runAdminFix(fdb, WS, 'verification.retry', 'v-done', { now, advanceVerificationJob: async () => { advanced++; } });
  assert.equal(vd.changed, false);
  assert.equal(advanced, 1, 'finished jobs are not run again');

  await assert.rejects(runAdminFix(fdb, WS, 'campaign.activate' as any, 'c-paused', { now }), (e: any) => e.code === 'UNKNOWN_FIX');
  assert.ok(!isAdminFixAction('campaign.activate'));

  // Developer fixes added 17 Dec: turn an inbox back on, pause a campaign.
  const r = await runAdminFix(fdb, WS, 'inbox.resume', 'a-error', { now });
  assert.equal(r.changed, true, 'paused inbox turns back on');
  assert.equal((r.after as any).is_active, true);
  assert.equal((r.after as any).pause_reason, null);
  assert.equal((await runAdminFix(fdb, WS, 'inbox.resume', 'a-error', { now })).changed, false, 'second resume is a no-op');
  await fdb.from('email_accounts').update({ is_active: false }).eq('id', 'a-reconnect');
  await assert.rejects(runAdminFix(fdb, WS, 'inbox.resume', 'a-reconnect', { now }), (e: any) => e.code === 'NEEDS_RECONNECT', 'never turns on an inbox that needs reconnecting');
  await assert.rejects(runAdminFix(fdb, WS, 'inbox.resume', 'a-other', { now }), (e: any) => e.status === 404);
  const cp = await runAdminFix(fdb, WS, 'campaign.pause', 'c-noinbox', { now });
  assert.equal(cp.changed, true);
  assert.equal((cp.after as any).status, 'paused');
  assert.equal((await runAdminFix(fdb, WS, 'campaign.pause', 'c-paused', { now })).changed, false, 'already paused is a no-op');
  await fdb.from('campaigns').update({ status: 'active' }).eq('id', 'c-noinbox');
  assert.ok(d.findings.find((f) => f.id === 'campaign.no_inbox.c-noinbox')!.fixes.some((fx) => fx.action === 'campaign.pause'), 'no-inbox finding offers a pause');

  // Nothing in the fix list launches a campaign or touches the send queue.
  const camp = (await rows('campaigns')).data;
  assert.equal(camp.find((r: any) => r.id === 'c-paused').status, 'paused');
  const leads = (await rows('campaign_leads')).data;
  assert.deepEqual(leads.map((l: any) => l.status), ['pending', 'pending', 'queued', 'queued'], 'fixes never touch the send queue');
  assert.deepEqual([...ADMIN_FIX_ACTIONS].sort(), ['campaign.pause', 'inbox.clear_error', 'inbox.pause', 'inbox.resume', 'lead.requeue', 'verification.retry', 'webhook.pause']);

  // lead.requeue: one lead back in line, finished leads untouched, other workspaces untouched.
  const ldb = createFakeSupabase({
    campaign_leads: [
      { id: 'lf', workspace_id: WS, campaign_id: 'c-ok', status: 'failed', retry_count: 3, last_error: 'SMTP 550', dispatch_lock_until: null, next_send_at: null },
      { id: 'lq', workspace_id: WS, campaign_id: 'c-ok', status: 'queued', retry_count: 0, dispatch_lock_until: ago(2 * H), next_send_at: ago(3 * H) },
      { id: 'ls', workspace_id: WS, campaign_id: 'c-ok', status: 'sent' },
      { id: 'lo', workspace_id: OTHER, campaign_id: 'cx', status: 'failed' },
    ],
  });
  const lf = await runAdminFix(ldb, WS, 'lead.requeue', 'lf', { now });
  assert.equal((lf.after as any).status, 'pending');
  assert.equal((lf.after as any).retry_count, 0);
  assert.equal((lf.after as any).last_error, null);
  assert.equal((lf.after as any).next_send_at, now.toISOString());
  const lq = await runAdminFix(ldb, WS, 'lead.requeue', 'lq', { now });
  assert.equal((lq.after as any).dispatch_lock_until, null);
  await assert.rejects(runAdminFix(ldb, WS, 'lead.requeue', 'ls', { now }), (e: any) => e.code === 'LEAD_DONE', 'a sent lead is not resent');
  await assert.rejects(runAdminFix(ldb, WS, 'lead.requeue', 'lo', { now }), (e: any) => e.status === 404);

  // Permissions: read-only support and billing cannot apply fixes.
  assert.ok(roleHasAdminPermission('support_write', 'support.fix'));
  assert.ok(roleHasAdminPermission('super_admin', 'support.fix'));
  assert.ok(!roleHasAdminPermission('support_read', 'support.fix'));
  assert.ok(!roleHasAdminPermission('billing_ops', 'support.fix'));
  assert.ok(ADMIN_ROLE_PERMISSIONS.support_read.includes('workspace.inspect'));

  console.log('ALL_ADMIN_DIAGNOSE_TESTS_PASS');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
