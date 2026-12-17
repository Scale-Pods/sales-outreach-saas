/**
 * "View as customer" for the developer portal: session token rules and the read-only view.
 * Run: SUPABASE_URL=https://fake.supabase.co npx tsx scripts/verify_admin_customer_view.ts
 */
import assert from 'node:assert/strict';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
import {
  CUSTOMER_VIEW_MAX_SESSION_MS,
  CUSTOMER_VIEW_TTL_MS,
  customerViewMinutes,
  buildCustomerView,
  createCustomerViewToken,
  inboxStatus,
  subscriptionStatusLabel,
  verifyCustomerViewToken,
} from '../lib/email/admin/customer-view';

const W = 'aaaaaaaa-1111-4111-8111-111111111111';
const OTHER = 'bbbbbbbb-2222-4222-8222-222222222222';
const ADMIN = 'cccccccc-3333-4333-8333-333333333333';
const SECRET = 'test-secret-for-customer-view';
const NOW = Date.parse('2026-12-17T07:00:00Z');

async function main() {
  // 1. Session token
  const t = createCustomerViewToken({ adminUserId: ADMIN, workspaceId: W, nowMs: NOW, secret: SECRET });
  assert.equal(t.expiresAt, new Date(NOW + CUSTOMER_VIEW_TTL_MS).toISOString());
  assert.equal(CUSTOMER_VIEW_TTL_MS, 60 * 60 * 1000, 'default is 1 hour');
  assert.equal(t.openedAt, new Date(NOW).toISOString(), 'the clock starts when the admin opens it');
  const ok = verifyCustomerViewToken(t.token, { adminUserId: ADMIN, workspaceId: W }, NOW + 60_000, SECRET);
  assert.deepEqual(ok, { ok: true, sessionId: t.sessionId, expiresAt: t.expiresAt, expiresAtMs: NOW + CUSTOMER_VIEW_TTL_MS, openedAtMs: NOW });
  assert.deepEqual(verifyCustomerViewToken(t.token, { adminUserId: ADMIN, workspaceId: W }, NOW + CUSTOMER_VIEW_TTL_MS, SECRET), { ok: false, code: 'EXPIRED' });
  assert.deepEqual(verifyCustomerViewToken(t.token, { adminUserId: 'someone-else', workspaceId: W }, NOW, SECRET), { ok: false, code: 'WRONG_ADMIN' });
  assert.deepEqual(verifyCustomerViewToken(t.token, { adminUserId: ADMIN, workspaceId: OTHER }, NOW, SECRET), { ok: false, code: 'WRONG_WORKSPACE' });
  assert.deepEqual(verifyCustomerViewToken(t.token, { adminUserId: ADMIN, workspaceId: W }, NOW, 'another-secret'), { ok: false, code: 'INVALID' });
  // Tampering with the payload (e.g. pushing the expiry out) breaks the signature.
  const [p, sig] = t.token.split('.');
  const forged = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  forged.exp = NOW + 365 * 24 * 3600 * 1000;
  const forgedToken = `${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${sig}`;
  assert.deepEqual(verifyCustomerViewToken(forgedToken, { adminUserId: ADMIN, workspaceId: W }, NOW, SECRET), { ok: false, code: 'INVALID' });
  for (const bad of ['', 'abc', 'a.b.c', null, undefined, 'x'.repeat(3000)]) {
    assert.equal(verifyCustomerViewToken(bad as any, { adminUserId: ADMIN, workspaceId: W }, NOW, SECRET).ok, false);
  }
  const t2 = createCustomerViewToken({ adminUserId: ADMIN, workspaceId: W, nowMs: NOW, secret: SECRET });
  assert.notEqual(t2.sessionId, t.sessionId, 'each open is its own session');
  // Chosen lengths, and only the offered ones.
  assert.equal(customerViewMinutes(30), 30);
  assert.equal(customerViewMinutes('240'), 240);
  assert.equal(customerViewMinutes(999), 60);
  assert.equal(customerViewMinutes(undefined), 60);
  assert.equal(customerViewMinutes(-5), 60);
  const four = createCustomerViewToken({ adminUserId: ADMIN, workspaceId: W, nowMs: NOW, ttlMs: 240 * 60_000, secret: SECRET });
  assert.equal(four.expiresAt, new Date(NOW + 4 * 3600_000).toISOString());
  // Extend keeps the session id and first-open time, and stops 8 hours after the first open.
  const ext = createCustomerViewToken({ adminUserId: ADMIN, workspaceId: W, nowMs: NOW + 50 * 60_000, ttlMs: 60 * 60_000, sessionId: t.sessionId, openedAtMs: NOW, secret: SECRET });
  assert.equal(ext.sessionId, t.sessionId);
  assert.equal(ext.expiresAt, new Date(NOW + 110 * 60_000).toISOString());
  const extCheck = verifyCustomerViewToken(ext.token, { adminUserId: ADMIN, workspaceId: W }, NOW + 100 * 60_000, SECRET);
  assert.ok(extCheck.ok && extCheck.openedAtMs === NOW);
  const late = createCustomerViewToken({ adminUserId: ADMIN, workspaceId: W, nowMs: NOW + 7.5 * 3600_000, ttlMs: 240 * 60_000, sessionId: t.sessionId, openedAtMs: NOW, secret: SECRET });
  assert.equal(late.expiresAt, new Date(NOW + CUSTOMER_VIEW_MAX_SESSION_MS).toISOString(), 'capped at 8 hours from first open');
  console.log('✓ session token: 1 hour by default, 30m to 4h on open, extend up to 8h, bound to admin and workspace, tamper-proof');

  // 2. Labels
  assert.equal(subscriptionStatusLabel('active'), 'Active');
  assert.equal(subscriptionStatusLabel('halted'), 'Payment failed');
  assert.equal(subscriptionStatusLabel('pending'), 'Payment pending');
  assert.equal(subscriptionStatusLabel('free'), 'Free');
  assert.equal(subscriptionStatusLabel(null), 'Free');
  const none = new Set<string>();
  assert.equal(inboxStatus({ id: 'a', is_active: true, connection_status: 'connected' }, none).statusLabel, 'Connected');
  assert.equal(inboxStatus({ id: 'a', is_active: true, connection_status: 'needs_reconnect', last_error: 'invalid_grant' }, none).detail, 'invalid_grant');
  assert.equal(inboxStatus({ id: 'a', is_active: false, pause_reason: 'High bounce rate' }, none).statusLabel, 'Paused');
  assert.equal(inboxStatus({ id: 'a', is_active: true }, new Set(['a'])).statusLabel, 'Over plan limit');
  console.log('✓ plan and inbox labels');

  // 3. The view
  const db = createFakeSupabase({
    workspaces: [{ id: W, name: 'Acme Sales' }, { id: OTHER, name: 'Other' }],
    email_accounts: [
      { id: 'A1', workspace_id: W, email: 'me@acme.com', is_active: true, connection_status: 'connected', emails_sent_today: 12, daily_send_limit: 40, created_at: '2026-12-01T00:00:00Z' },
      { id: 'A2', workspace_id: W, email: 'old@acme.com', is_active: true, connection_status: 'needs_reconnect', last_error: 'Token expired', emails_sent_today: 0, daily_send_limit: 40, created_at: '2026-12-02T00:00:00Z' },
      { id: 'A3', workspace_id: W, email: 'extra@acme.com', is_active: true, connection_status: 'connected', emails_sent_today: 0, daily_send_limit: 30, created_at: '2026-12-03T00:00:00Z' },
      { id: 'AX', workspace_id: OTHER, email: 'theirs@other.com', is_active: true, connection_status: 'connected', created_at: '2026-12-01T00:00:00Z' },
    ],
    campaigns: [
      { id: 'C1', workspace_id: W, name: 'Q4 outreach', status: 'active', updated_at: '2026-12-16T00:00:00Z' },
      { id: 'C2', workspace_id: W, name: 'Paused one', status: 'paused', pause_reason: 'Bounce rate over 5%', updated_at: '2026-12-15T00:00:00Z' },
      { id: 'CX', workspace_id: OTHER, name: 'Not yours', status: 'active', updated_at: '2026-12-17T00:00:00Z' },
    ],
    campaign_leads: [
      { id: 'cl1', workspace_id: W, campaign_id: 'C1', sent_at: '2026-12-16T05:00:00Z', replied_at: '2026-12-16T09:00:00Z' },
      { id: 'cl2', workspace_id: W, campaign_id: 'C1', sent_at: '2026-12-16T05:00:00Z', replied_at: null },
      { id: 'cl3', workspace_id: W, campaign_id: 'C1', sent_at: null, replied_at: null },
      { id: 'cl4', workspace_id: W, campaign_id: 'C2', sent_at: null, replied_at: null },
      { id: 'clx', workspace_id: OTHER, campaign_id: 'C1', sent_at: '2026-12-16T05:00:00Z', replied_at: '2026-12-16T09:00:00Z' },
    ],
    messages: [
      { workspace_id: W, direction: 'inbound', campaign_id: 'C1', campaign_lead_id: 'cl1', from_email: 'pat@buyer.com', subject: 'Re: quick question', created_at: '2026-12-16T09:00:00Z', is_read: false },
      { workspace_id: W, direction: 'inbound', campaign_id: null, campaign_lead_id: null, from_email: 'news@letter.com', subject: 'Weekly newsletter', created_at: '2026-12-16T10:00:00Z', is_read: false },
      { workspace_id: W, direction: 'outbound', campaign_id: 'C1', campaign_lead_id: 'cl1', from_email: 'me@acme.com', subject: 'quick question', created_at: '2026-12-16T05:00:00Z', is_read: true },
      { workspace_id: OTHER, direction: 'inbound', campaign_id: 'CX', campaign_lead_id: 'x', from_email: 'leak@other.com', subject: 'Not yours', created_at: '2026-12-17T00:00:00Z', is_read: false },
    ],
  });
  const seen: string[] = [];
  const deps = {
    overview: async (ws: string) => {
      seen.push(`overview:${ws}`);
      return { email: { sent: 2, replies: 1, unreadReplies: 1, replyRate: 50 }, whatsapp: {} };
    },
    entitlements: async (ws: string) => {
      seen.push(`entitlements:${ws}`);
      return {
        effective_plan: { name: 'Basic' },
        subscription: { subscription_status: 'active' },
        usage: { active_leads_used: 9, active_leads_max: 2500, inboxes_used: 3, inboxes_max: 2, monthly_emails_used: 120, monthly_emails_max: Number.POSITIVE_INFINITY },
        over_limit_inboxes: { paused_account_ids: ['A3'] },
      };
    },
  };
  const view = await buildCustomerView(db, W, deps, new Date(NOW));
  assert.deepEqual(seen.sort(), [`entitlements:${W}`, `overview:${W}`]);
  assert.deepEqual(view.workspace, { id: W, name: 'Acme Sales' });
  assert.equal(view.plan.badge, 'Basic plan · Active');
  assert.deepEqual(view.usage, { leadsUsed: 9, leadsMax: 2500, inboxesUsed: 3, inboxesMax: 2, monthlyEmailsUsed: 120, monthlyEmailsMax: null });
  assert.equal((view.dashboard as any).replyRate, 50);

  assert.deepEqual(view.inboxes.map((i) => [i.email, i.statusLabel, i.sentToday, i.dailyLimit]), [
    ['me@acme.com', 'Connected', 12, 40],
    ['old@acme.com', 'Needs reconnect', 0, 40],
    ['extra@acme.com', 'Over plan limit', 0, 30],
  ]);
  assert.ok(!view.inboxes.some((i) => i.email.includes('other.com')), 'no other workspace inboxes');

  assert.deepEqual(view.campaigns.map((c) => [c.name, c.status, c.leads, c.contacted, c.replied, c.pauseReason]), [
    ['Q4 outreach', 'active', 3, 2, 1, null],
    ['Paused one', 'paused', 1, 0, 0, 'Bounce rate over 5%'],
  ]);

  // Only campaign replies (what the Unibox shows by default), masked, newest first, no other workspace.
  assert.equal(view.recentReplies.length, 1);
  assert.equal(view.recentReplies[0].subject, 'Re: quick question');
  assert.equal(view.recentReplies[0].unread, true);
  assert.notEqual(view.recentReplies[0].from, 'pat@buyer.com', 'sender is masked');
  assert.ok(!JSON.stringify(view).includes('pat@buyer.com'));
  assert.ok(!JSON.stringify(view).includes('leak@other.com'));
  assert.deepEqual(view.checksFailed, []);
  console.log('✓ view: same plan badge and numbers, inbox and campaign labels, campaign replies only, masked, one workspace');

  // 4. Nothing is written
  const writes = (db.log || []).filter((l: any) => l.op !== 'select');
  assert.equal(writes.length, 0, 'the view never writes');

  // 5. A failing part is named, the rest still loads
  const view2 = await buildCustomerView(db, W, {
    overview: async () => {
      throw new Error('down');
    },
    entitlements: async () => {
      throw new Error('down');
    },
  }, new Date(NOW));
  assert.deepEqual(view2.checksFailed.sort(), ['dashboard numbers', 'plan and usage']);
  assert.equal(view2.dashboard, null);
  assert.equal(view2.plan.badge, 'Free plan · Free');
  assert.equal(view2.inboxes.length, 3);
  console.log('✓ read only; a failing part is named and the rest still loads');

  console.log('ALL_ADMIN_CUSTOMER_VIEW_TESTS_PASS');
}

main().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
