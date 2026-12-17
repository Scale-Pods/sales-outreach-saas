/**
 * "Why did (or didn't) this lead get its email?" trace for the developer portal.
 * Run: SUPABASE_URL=https://fake.supabase.co npx tsx scripts/verify_admin_lead_trace.ts
 */
import assert from 'node:assert/strict';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
import { normalizeTraceEmail, traceLead } from '../lib/email/admin/lead-trace';

const W = 'aaaaaaaa-1111-4111-8111-111111111111';
const OTHER = 'bbbbbbbb-2222-4222-8222-222222222222';
const now = new Date('2026-12-16T06:30:00Z'); // Wednesday 12:00 IST
const M = 60_000;
const H = 60 * M;
const at = (ms: number) => new Date(now.getTime() + ms).toISOString();

const baseCampaign = { workspace_id: W, timezone: 'Asia/Kolkata', send_days: ['mon', 'tue', 'wed', 'thu', 'fri'], send_window_start: '09:00', send_window_end: '17:00' };

function world(extra: Record<string, any[]> = {}) {
  const tables: Record<string, any[]> = {
    leads: [
      { id: 'L1', workspace_id: W, email: 'pat@acme.com', verification_status: 'valid', created_at: at(-48 * H) },
      { id: 'LX', workspace_id: OTHER, email: 'pat@acme.com', verification_status: 'valid', created_at: at(-48 * H) },
    ],
    campaigns: [
      { id: 'C1', name: 'Q4 outreach', status: 'active', ...baseCampaign },
      { id: 'CX', name: 'Other team', status: 'active', ...baseCampaign, workspace_id: OTHER },
    ],
    campaign_steps: [
      { campaign_id: 'C1', workspace_id: W, step_order: 1 },
      { campaign_id: 'C1', workspace_id: W, step_order: 2 },
    ],
    campaign_accounts: [{ campaign_id: 'C1', email_account_id: 'A1' }],
    email_accounts: [{ id: 'A1', workspace_id: W, email: 'me@seller.com', is_active: true, status: 'connected', connection_status: 'connected', daily_send_limit: 50, emails_sent_today: 3 }],
    campaign_leads: [],
    messages: [],
    global_blocklist: [],
    workspaces: [{ id: W }, { id: OTHER }],
    ...extra,
  };
  return tables;
}

function enroll(over: Record<string, any>) {
  return { id: 'CL1', workspace_id: W, campaign_id: 'C1', lead_id: 'L1', status: 'pending', current_step_order: 1, next_send_at: at(-10 * M), assigned_account_id: 'A1', retry_count: 0, created_at: at(-24 * H), ...over };
}

async function one(tables: Record<string, any[]>, ops?: Record<string, any[]>, email = 'pat@acme.com') {
  const db = createFakeSupabase(tables);
  const opsDb = createFakeSupabase(ops ?? { worker_heartbeats: [{ worker_name: 'cron_tick', last_seen_at: at(-1 * M) }], send_attempts: [] });
  return traceLead(db, opsDb, W, email, now);
}

async function main() {
  // Email normalising.
  assert.equal(normalizeTraceEmail('  Pat@Acme.COM '), 'pat@acme.com');
  assert.equal(normalizeTraceEmail('not-an-email'), null);
  assert.equal(normalizeTraceEmail(''), null);
  await assert.rejects(() => one(world(), undefined, 'nope'), /INVALID_EMAIL/);

  // Lead not in this workspace.
  let t = await one(world(), undefined, 'nobody@acme.com');
  assert.equal(t.leadFound, false);
  assert.equal(t.enrollments.length, 0);

  // Lead exists, no campaign; other workspace's enrollment never shows.
  t = await one(world({ campaign_leads: [enroll({ id: 'CLX', workspace_id: OTHER, campaign_id: 'CX', lead_id: 'LX' })] }));
  assert.equal(t.leadFound, true);
  assert.equal(t.enrollments.length, 0, 'other workspace enrollment must not leak');

  const state = async (over: Record<string, any>, tablesOver: Record<string, any[]> = {}, ops?: Record<string, any[]>) => {
    const r = await one(world({ campaign_leads: [enroll(over)], ...tablesOver }), ops);
    assert.equal(r.enrollments.length, 1);
    return r.enrollments[0];
  };

  // Due now, nothing blocking.
  let e = await state({});
  assert.equal(e.state, 'waiting');
  assert.match(e.headline, /Due now/);
  assert.equal(e.totalSteps, 2);
  assert.equal(e.inboxEmail, 'me@seller.com');

  // Final states.
  e = await state({ status: 'replied', replied_at: at(-H) });
  assert.equal(e.state, 'stopped');
  assert.match(e.headline, /replied/);
  e = await state({ status: 'bounced', bounced_at: at(-H), bounce_type: 'hard', bounce_reason: '550 no such user' });
  assert.equal(e.state, 'stopped');
  assert.match(e.detail, /550/);
  e = await state({ status: 'unsubscribed', unsubscribed_at: at(-H) });
  assert.equal(e.state, 'stopped');
  e = await state({ status: 'failed', last_error: 'Skipped: invalid email' });
  assert.equal(e.state, 'blocked');
  assert.match(e.customerMessage, /verification/);
  e = await state({ status: 'sent', sent_at: at(-H), next_send_at: null });
  assert.equal(e.state, 'done');

  // Queued: locked now vs lock expired.
  e = await state({ status: 'queued', dispatch_lock_until: at(2 * M) });
  assert.equal(e.state, 'sending');
  e = await state({ status: 'queued', dispatch_lock_until: at(-30 * M) });
  assert.equal(e.state, 'waiting');
  assert.match(e.headline, /interrupted/);

  // Campaign paused beats everything else for a pending lead.
  e = await state({}, { campaigns: [{ id: 'C1', name: 'Q4 outreach', status: 'paused', pause_reason: 'High bounce rate', ...baseCampaign }] });
  assert.equal(e.state, 'blocked');
  assert.match(e.headline, /paused/);
  assert.match(e.detail, /High bounce/);

  // Engine stale.
  const staleOps = { worker_heartbeats: [{ worker_name: 'cron_tick', last_seen_at: at(-12 * H) }], send_attempts: [] };
  e = await state({}, {}, staleOps);
  assert.equal(e.state, 'blocked');
  assert.match(e.headline, /engine/);
  e = await state({}, {}, { worker_heartbeats: [], send_attempts: [] });
  assert.equal(e.state, 'blocked', 'no heartbeat at all counts as stale');

  // Start date in the future, end date passed.
  e = await state({}, { campaigns: [{ id: 'C1', name: 'Q4 outreach', status: 'active', ...baseCampaign, start_date: '2026-12-20' }] });
  assert.equal(e.state, 'waiting');
  assert.match(e.headline, /not started/);
  e = await state({}, { campaigns: [{ id: 'C1', name: 'Q4 outreach', status: 'active', ...baseCampaign, end_date: '2026-12-10' }] });
  assert.equal(e.state, 'blocked');

  // No steps.
  e = await state({}, { campaign_steps: [] });
  assert.match(e.headline, /no steps/);

  // No usable inbox.
  e = await state({}, { email_accounts: [{ id: 'A1', workspace_id: W, email: 'me@seller.com', is_active: true, status: 'needs_reconnect', connection_status: 'needs_reconnect' }] });
  assert.equal(e.state, 'blocked');
  assert.match(e.headline, /No inbox/);
  assert.match(e.detail, /me@seller.com/);
  e = await state({}, { campaign_accounts: [] });
  assert.match(e.detail, /No inbox is attached/);

  // Suppressed by domain; resubscribed rows don't count.
  let r = await one(world({ campaign_leads: [enroll({})], global_blocklist: [{ workspace_id: W, value: 'acme.com', type: 'domain', resubscribed_at: null, created_at: at(-H) }] }));
  assert.equal(r.suppressed?.value, 'acme.com');
  assert.equal(r.enrollments[0].state, 'blocked');
  assert.match(r.enrollments[0].customerMessage, /company domain/);
  r = await one(world({ campaign_leads: [enroll({})], global_blocklist: [{ workspace_id: W, value: 'pat@acme.com', type: 'email', resubscribed_at: at(-M) }] }));
  assert.equal(r.suppressed, null);
  r = await one(world({ campaign_leads: [enroll({})], global_blocklist: [{ workspace_id: OTHER, value: 'pat@acme.com', type: 'email', resubscribed_at: null }] }));
  assert.equal(r.suppressed, null, 'other workspace blocklist must not apply');

  // Invalid verification, unless the campaign sends to them anyway.
  const invalidLeads = [{ id: 'L1', workspace_id: W, email: 'pat@acme.com', verification_status: 'invalid' }];
  e = await state({}, { leads: invalidLeads });
  assert.equal(e.state, 'blocked');
  assert.match(e.headline, /invalid/);
  e = await state({}, { leads: invalidLeads, campaigns: [{ id: 'C1', name: 'Q4 outreach', status: 'active', ...baseCampaign, skip_invalid_leads: false }] });
  assert.match(e.headline, /Due now/);

  // Scheduled later.
  e = await state({ next_send_at: at(3 * H), current_step_order: 2 });
  assert.equal(e.state, 'waiting');
  assert.match(e.headline, /next scheduled/);

  // Outside sending hours (window 18:00 to 20:00 IST; now is 12:00 IST).
  e = await state({}, { campaigns: [{ id: 'C1', name: 'Q4 outreach', status: 'active', ...baseCampaign, send_window_start: '18:00', send_window_end: '20:00' }] });
  assert.match(e.headline, /outside the sending hours/);
  assert.match(e.detail, /2026-12-16 12:30 UTC/);

  // Inbox at its daily limit.
  e = await state({}, { email_accounts: [{ id: 'A1', workspace_id: W, email: 'me@seller.com', is_active: true, status: 'connected', connection_status: 'connected', daily_send_limit: 20, emails_sent_today: 20 }] });
  assert.match(e.headline, /today's limit/);

  // Retrying after a temporary failure.
  e = await state({ retry_count: 2, last_dispatch_error: '421 try again later' });
  assert.match(e.headline, /attempt 2/);

  // Timeline: sent and received messages in order, with the provider answer.
  r = await one(
    world({
      campaign_leads: [enroll({ status: 'pending', current_step_order: 2, next_send_at: at(2 * H) })],
      messages: [
        { workspace_id: W, campaign_lead_id: 'CL1', direction: 'inbound', subject: 'Re: hello', created_at: at(-2 * H), received_at: at(-2 * H) },
        { workspace_id: W, campaign_lead_id: 'CL1', direction: 'outbound', subject: 'hello', message_id: '<m1@x>', step_order: 1, created_at: at(-20 * H) },
        { workspace_id: OTHER, campaign_lead_id: 'CL1', direction: 'outbound', subject: 'leak', message_id: '<m9@x>', step_order: 1, created_at: at(-20 * H) },
      ],
    }),
    { worker_heartbeats: [{ worker_name: 'cron_tick', last_seen_at: at(-M) }], send_attempts: [{ workspace_id: W, message_id: '<m1@x>', status: 'sent', provider_code: '250 OK' }] }
  );
  const tl = r.enrollments[0].timeline;
  assert.deepEqual(tl.map((x) => x.kind), ['enrolled', 'sent', 'received']);
  assert.match(tl[1].text, /250 OK/);
  assert.ok(!tl.some((x) => /leak/.test(x.text)), 'other workspace message must not leak');

  // A failing lookup is reported, not hidden.
  const broken = createFakeSupabase(world({ campaign_leads: [enroll({})] }));
  const origFrom = broken.from.bind(broken);
  broken.from = (tbl: string) => {
    if (tbl === 'messages') throw new Error('boom');
    return origFrom(tbl);
  };
  r = await traceLead(broken, null, W, 'pat@acme.com', now);
  assert.ok(r.checksFailed.some((c) => c.startsWith('messages')));
  assert.equal(r.enrollments.length, 1);

  console.log('ALL_ADMIN_LEAD_TRACE_TESTS_PASS');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
