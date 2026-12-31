/**
 * Platform-wide "needs attention" list for the developer portal.
 * Run: npx tsx scripts/verify_admin_attention.ts
 */
import assert from 'node:assert/strict';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
import { getPlatformAttention } from '../lib/email/admin/attention';
import { getAllAttention } from '../lib/email/admin/attention-all';
import { buildAttentionDigest } from '../lib/email/admin/attention-digest';

const A = 'aaaaaaaa-1111-4111-8111-111111111111';
const B = 'bbbbbbbb-2222-4222-8222-222222222222';
const C = 'cccccccc-3333-4333-8333-333333333333';
const now = new Date('2026-12-16T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const H = 3600_000;

async function main() {
  const db = createFakeSupabase({
    workspaces: [
      { id: A, name: 'Acme' },
      { id: B, name: 'Beta' },
      { id: C, name: 'Calm' },
    ],
    email_accounts: [
      { id: 'a1', workspace_id: A, is_active: true, status: 'needs_reconnect', connection_status: 'needs_reconnect', last_error: 'x' },
      { id: 'b1', workspace_id: B, is_active: true, status: 'connected', connection_status: 'connected', last_error: 'SMTP 421', consecutive_hard_bounces: 5 },
      { id: 'c1', workspace_id: C, is_active: true, status: 'connected', connection_status: 'connected' },
    ],
    campaigns: [
      { id: 'ca', workspace_id: A, status: 'active' },
      { id: 'cb', workspace_id: B, status: 'active' },
      { id: 'cbp', workspace_id: B, status: 'paused' },
      { id: 'cc', workspace_id: C, status: 'active' },
    ],
    campaign_accounts: [
      { campaign_id: 'ca', email_account_id: 'a1' },
      { campaign_id: 'cb', email_account_id: 'b1' },
      { campaign_id: 'cc', email_account_id: 'c1' },
    ],
    campaign_leads: [
      { id: 'l1', workspace_id: B, campaign_id: 'cb', status: 'pending', next_send_at: ago(3 * H) },
      { id: 'l2', workspace_id: B, campaign_id: 'cb', status: 'pending', next_send_at: ago(2 * H) },
      { id: 'l3', workspace_id: B, campaign_id: 'cbp', status: 'pending', next_send_at: ago(9 * H) },
      { id: 'l4', workspace_id: C, campaign_id: 'cc', status: 'pending', next_send_at: ago(10 * 60_000) },
      { id: 'l5', workspace_id: C, campaign_id: 'cc', status: 'sent', next_send_at: ago(9 * H) },
    ],
    webhooks: [
      { id: 'w1', workspace_id: B, is_active: true },
      { id: 'w2', workspace_id: C, is_active: true },
      { id: 'w3', workspace_id: C, is_active: false },
    ],
    webhook_deliveries: [
      ...[1, 2, 3, 4, 5].map((i) => ({ id: `d${i}`, webhook_id: 'w1', status_code: 429, delivered_at: ago(i * H) })),
      ...[1, 2, 3, 4, 5].map((i) => ({ id: `e${i}`, webhook_id: 'w2', status_code: i === 3 ? 200 : 500, delivered_at: ago(i * H) })),
      ...[1, 2, 3, 4, 5].map((i) => ({ id: `f${i}`, webhook_id: 'w3', status_code: 500, delivered_at: ago(i * H) })),
    ],
    verification_jobs: [
      { id: 'v1', workspace_id: A, status: 'processing', created_at: ago(8 * H) },
      { id: 'v2', workspace_id: C, status: 'completed', created_at: ago(30 * H) },
      { id: 'v3', workspace_id: C, status: 'processing', created_at: ago(1 * H) },
    ],
    lead_gen_jobs: [
      { id: 'g1', workspace_id: B, status: 'running', created_at: ago(2 * H) },
      { id: 'g2', workspace_id: C, status: 'completed', created_at: ago(2 * H) },
    ],
    ai_reply_drafts: [
      { id: 'r1', workspace_id: B, status: 'pending', created_at: ago(30 * H) },
      { id: 'r2', workspace_id: C, status: 'pending', created_at: ago(2 * H) },
    ],
    workspace_billing_profiles: [
      { workspace_id: A, credit_balance_paise: -500 },
      { workspace_id: C, credit_balance_paise: 0 },
    ],
  });
  const ops = createFakeSupabase({ worker_heartbeats: [{ worker_name: 'cron_tick', last_seen_at: ago(9 * H) }] });

  const r = await getPlatformAttention(db, ops, now);
  assert.deepEqual(r.checksFailed, []);
  assert.equal(r.engine.stale, true);
  const by = Object.fromEntries(r.workspaces.map((w) => [w.name, Object.fromEntries(w.issues.map((i) => [i.kind, i.count]))]));
  assert.deepEqual(Object.keys(by), ['Acme', 'Beta'], 'Calm is healthy and left out; Acme (critical) comes first');
  assert.deepEqual(by.Acme, { inbox_reconnect: 1, campaign_no_inbox: 1, verification_stuck: 1, credits_empty: 1 });
  assert.deepEqual(by.Beta, { inbox_error: 1, inbox_bounces: 1, leads_overdue: 2, webhook_failing: 1, lead_search_stuck: 1, replies_waiting: 1 });
  assert.equal(r.workspaces[0].critical, 2);
  assert.match(r.workspaces[1].issues.find((i) => i.kind === 'leads_overdue')!.label, /^2 leads over an hour late$/);

  const healthyOps = createFakeSupabase({ worker_heartbeats: [{ worker_name: 'cron_tick', last_seen_at: ago(60_000) }] });
  assert.equal((await getPlatformAttention(db, healthyOps, now)).engine.stale, false);

  const broken = { from: (t: string) => (t === 'webhooks' ? { select: () => ({ eq: () => ({ limit: async () => ({ data: null, error: { message: 'boom' } }) }) }) } : db.from(t)) };
  const r2 = await getPlatformAttention(broken, null, now);
  assert.deepEqual(r2.checksFailed, ['webhooks: boom']);
  assert.ok(r2.workspaces.some((w) => w.name === 'Acme'), 'other checks still run');

  // WhatsApp problems are in the same list: added to an email workspace, and on their own for another
  db.tables.whatsapp_connections = [
    { id: 'n1', workspace_id: A, status: 'error', quality_rating: null },
    { id: 'n2', workspace_id: C, status: 'active', quality_rating: 'RED', last_error: 'x' },
  ];
  db.tables.whatsapp_ai_drafts = [{ workspace_id: B, status: 'pending', created_at: ago(30 * H) }];
  const all = await getAllAttention(db, healthyOps, now);
  assert.deepEqual(all.checksFailed, []);
  const byName = Object.fromEntries(all.workspaces.map((w) => [w.name, w.issues.map((i) => i.label)]));
  assert.ok(byName.Acme.some((l) => l.startsWith('WhatsApp: ') && /reconnect/.test(l)) && byName.Acme.includes('1 inbox to reconnect'));
  assert.ok(byName.Calm.length >= 2 && byName.Calm.every((l) => l.startsWith('WhatsApp: ')), 'a WhatsApp-only workspace is listed');
  assert.ok(byName.Beta.includes('WhatsApp: 1 AI reply waiting over a day'));
  const mail = buildAttentionDigest(all, null, { appUrl: 'https://app.example.com', now })!;
  assert.match(mail.text, new RegExp(`/admin/whatsapp/workspaces/${C}`));
  assert.match(mail.text, new RegExp(`/admin/email/workspaces/${A}`));
  assert.match(mail.html, /WhatsApp: 1 number to reconnect/);

  console.log('ALL_ADMIN_ATTENTION_TESTS_PASS');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
