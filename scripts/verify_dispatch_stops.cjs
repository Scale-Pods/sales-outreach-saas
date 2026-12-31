/**
 * Runs the real dispatcher against an in-memory database and checks that sending stops when it
 * should: removed steps, a campaign paused mid-run, a reply during a send, an unreadable
 * blocklist, and paused, deleted or already sent subsequences.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_dispatch_stops.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
process.env.APP_PUBLIC_URL = 'https://sales.example.com';
process.env.UNSUBSCRIBE_TOKEN_SECRET = 'x'.repeat(40);

const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
let db;
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/worker-heartbeats.ts', { recordWorkerStart: async () => {}, recordWorkerFinish: async () => {} });
mock('lib/email/billing/quotas.ts', {
  getWorkspaceEntitlements: async () => ({}),
  canDispatchForWorkspace: async () => ({ allowed: true }),
  getDispatchInboxPolicyForWorkspace: async () => ({ allowedAccountIds: null }),
});
mock('lib/email/quotas.ts', {
  checkCanSendEmails: async () => ({ allowed: true, remaining: 1000, limit: 1000, used: 0 }),
  incrementMonthlySends: async () => {},
});
mock('lib/email/bounce-guard.ts', { evaluateAndEnforceCampaignBounceGuard: async () => ({ campaignPaused: false }) });
let blocklistDown = false;
mock('lib/email/suppression.ts', { isEmailSuppressed: async (_db, _ws, _email, opts) => { if (blocklistDown && opts && opts.strict) throw new Error('blocklist unavailable'); return null; } });
const noop = async () => {};
mock('lib/email/ops-telemetry.ts', {
  getOpsDb: () => db, extractProviderCode: () => null, recordSendAttempt: noop, recordJobEvent: noop,
  recordConnectionEvent: noop, recordOpsWorkerHeartbeat: noop, recordBillingWebhookEvent: noop, recordOpsErrorEvent: noop,
});
mock('lib/email/crypto.ts', { decryptCredential: () => JSON.stringify({ password: 'pw' }), encryptCredential: (x) => x });

const { runDispatchPass, rewriteHtmlLinksForTracking } = require(path.join(root, 'lib/email/supabase-dispatch.ts'));

const { shiftLeadsAfterStepRemoval, resolveCurrentStep, resolveNextStep } = require(path.join(root, 'lib/email/step-removal.ts'));
const { evaluateAndEnrollSubsequences } = require(path.join(root, 'lib/email/subsequences.ts'));
const { rescheduleStepOnePendingLeads } = require(path.join(root, 'lib/email/lead-schedule.ts'));

// Wednesday 2026-12-16 10:00 UTC: inside a Mon-Fri 08:00-18:00 UTC window
const NOW = new Date('2026-12-16T10:00:00.000Z');
const minsAgo = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const WS = 'ws1';
const inbox = (id, extra = {}) => ({
  id, workspace_id: WS, email: `${id}@sender.com`, provider: 'smtp', auth_type: 'smtp',
  smtp_host: 'smtp.sender.com', smtp_port: 465, imap_host: 'imap.sender.com', imap_port: 993,
  credentials_encrypted: 'enc', is_active: true, status: 'active', connection_status: 'connected',
  daily_send_limit: 50, emails_sent_today: 0, min_wait_minutes: 1, last_sent_at: minsAgo(60),
  slow_ramp_enabled: false, ...extra,
});
function seed({ leads, inboxes, subsequences = [] }) {
  return createFakeSupabase({
    campaigns: [{
      id: 'c1', workspace_id: WS, name: 'Test', status: 'active', timezone: 'UTC',
      allowed_days: [1, 2, 3, 4, 5], window_start: '08:00', window_end: '18:00',
      days_of_week: [1, 2, 3, 4, 5], schedule_start_time: '08:00', schedule_end_time: '18:00',
      enable_esp_matching: false, min_delay_seconds: 60, max_delay_seconds: 120, track_opens: false, track_clicks: false,
      text_only: true, skip_invalid_leads: true,
    }],
    campaign_steps: [
      { id: 's1', campaign_id: 'c1', step_order: 1, schedule_mode: 'relative', delay_days: 0, variants: [{ id: 'v1', subject: 'Hello {{first_name}}', body: 'Hi there', weight: 100 }] },
      { id: 's2', campaign_id: 'c1', step_order: 2, schedule_mode: 'relative', delay_days: 2, variants: [{ id: 'v2', subject: '', body: 'Following up', weight: 100 }] },
    ],
    campaign_accounts: inboxes.map((i) => ({ campaign_id: 'c1', email_account_id: i.id })),
    email_accounts: inboxes,
    campaign_subsequences: subsequences,
    leads: leads.map((l) => ({ id: l.lead_id, workspace_id: WS, email: l.email, first_name: 'Sam', verification_status: 'valid' })),
    campaign_leads: leads.map((l) => ({
      id: l.id, campaign_id: 'c1', workspace_id: WS, lead_id: l.lead_id, status: 'pending',
      current_step_order: 1, next_send_at: minsAgo(5), created_at: minsAgo(100), ...l.cl,
    })),
    workspaces: [{ id: WS, physical_address: '1 Main St' }],
    messages: [],
  });
}

let onSend = null;
async function pass(opts = {}, at = NOW) {
  const sends = [];
  const res = await runDispatchPass(WS, {
    nowOverride: at,
    dryRunTransport: async (ctx) => { if (onSend) await onSend(ctx); sends.push({ from: ctx.account.id, to: ctx.to, subject: ctx.subject, inReplyTo: ctx.inReplyTo }); return { messageId: `<m${Date.now()}-${sends.length}@x>`, threadId: 't' + sends.length }; },
    ...opts,
  });
  return { res, sends };
}
const lead = (n, cl = {}) => ({ id: `cl${n}`, lead_id: `l${n}`, email: `lead${n}@prospect.com`, cl });
const sentLead = (n, cl = {}) => lead(n, { current_step_order: 2, assigned_account_id: 'i1', root_message_id: '<r1@x>', last_message_id: '<r1@x>', last_subject: 'Hello Sam', sent_at: minsAgo(3000), thread_id: 't0', ...cl });
const sub = (extra = {}) => ({ id: 'sub1', workspace_id: WS, parent_campaign_id: 'c1', name: 'After reply', trigger_type: 'crm_status', trigger_crm_statuses: ['interested'], status: 'active', subject: '', body: 'Thanks for writing back', delay_days: 0, ...extra });
const actions = (r) => r.res.details.map((d) => d.action);
const real = { log: console.log, warn: console.warn, error: console.error, info: console.info };
let ok = 0;
const t = async (name, fn) => {
  onSend = null; blocklistDown = false;
  console.warn = console.error = console.log = console.info = () => {};
  try { await fn(); } finally { Object.assign(console, real); }
  ok++; console.log('ok', name);
};
(async () => {
  await t('a campaign with nothing due costs two reads, not the plan, step and inbox reads', async () => {
    db = seed({ inboxes: [inbox('i1')], leads: [lead(1, { next_send_at: new Date(NOW.getTime() + 3600_000).toISOString() })] });
    const read = [];
    const from = db.from;
    db.from = (name) => { read.push(name); return from(name); };
    const r = await pass();
    assert.deepStrictEqual(actions(r), ['skipped_nothing_due']);
    assert.deepStrictEqual(read, ['email_accounts', 'campaigns', 'campaign_leads', 'campaign_leads']);
    assert.strictEqual(db.tables.campaigns[0].status, 'active');
  });

  await t('a campaign with no lead left is still marked completed', async () => {
    db = seed({ inboxes: [inbox('i1')], leads: [sentLead(1, { status: 'replied', next_send_at: null })] });
    const r = await pass();
    assert.ok(actions(r).includes('completed'), JSON.stringify(r.res.details));
    assert.strictEqual(db.tables.campaigns[0].status, 'completed');
  });

  await t('a lead whose step was removed is finished, never sent step 1 again', async () => {
    db = seed({ inboxes: [inbox('i1')], leads: [sentLead(1, { current_step_order: 3 })] });
    const r = await pass();
    assert.strictEqual(r.sends.length, 0, JSON.stringify(r.sends));
    assert.ok(actions(r).includes('skipped_no_step_left'), actions(r).join());
    assert.strictEqual(db.tables.campaign_leads[0].status, 'sent');
  });

  await t('deleting a step moves waiting leads to the right step', async () => {
    db = createFakeSupabase({ campaign_leads: [1, 2, 3, 4].map((n) => ({ id: 'a' + n, campaign_id: 'c1', workspace_id: WS, current_step_order: n })) });
    await shiftLeadsAfterStepRemoval(db, { campaignId: 'c1', workspaceId: WS, removedOrder: 2, highestOrder: 4 });
    assert.deepStrictEqual(db.tables.campaign_leads.map((l) => l.current_step_order), [1, 2, 2, 3]);
    const steps = [{ step_order: 1 }, { step_order: 3 }];
    assert.strictEqual(resolveCurrentStep(steps, 2).step_order, 3);
    assert.strictEqual(resolveCurrentStep(steps, 4), null);
    assert.strictEqual(resolveNextStep(steps, 1).step_order, 3);
  });

  await t('pausing the campaign during a run stops the rest of it', async () => {
    db = seed({ inboxes: [inbox('i1'), inbox('i2')], leads: [lead(1), lead(2)] });
    onSend = () => { db.tables.campaigns[0].status = 'paused'; };
    const r = await pass();
    assert.strictEqual(r.sends.length, 1, 'only the email already going out');
    assert.strictEqual(db.tables.campaign_leads.filter((l) => l.status === 'pending' && l.current_step_order === 1).length, 1, 'the other lead keeps its place');
  });

  await t('a reply that arrives while the email goes out is kept', async () => {
    db = seed({ inboxes: [inbox('i1')], leads: [lead(1)] });
    onSend = () => { Object.assign(db.tables.campaign_leads[0], { status: 'replied', next_send_at: null }); };
    await pass();
    const cl = db.tables.campaign_leads[0];
    assert.strictEqual(cl.status, 'replied');
    assert.strictEqual(cl.next_send_at, null);
    assert.ok(cl.sent_at, 'the send itself is still recorded');
  });

  await t('nothing goes out when the blocklist cannot be read', async () => {
    db = seed({ inboxes: [inbox('i1')], leads: [lead(1)] });
    blocklistDown = true;
    assert.strictEqual((await pass()).sends.length, 0);
  });

  await t('a paused or deleted subsequence does not resend the last step', async () => {
    for (const subsequences of [[sub({ status: 'paused' })], []]) {
      db = seed({ inboxes: [inbox('i1')], subsequences, leads: [sentLead(1, { subsequence_id: 'sub1', replied_at: minsAgo(500) })] });
      const r = await pass();
      assert.strictEqual(r.sends.length, 0);
      assert.strictEqual(db.tables.campaign_leads[0].status, 'replied');
      assert.strictEqual(db.tables.campaign_leads[0].subsequence_id, null);
    }
  });

  await t('a subsequence goes to a lead once, however often its trigger fires', async () => {
    db = seed({ inboxes: [inbox('i1')], subsequences: [sub()], leads: [sentLead(1, { status: 'replied', next_send_at: null })] });
    const trigger = () => evaluateAndEnrollSubsequences({ workspaceId: WS, campaignId: 'c1', campaignLeadId: 'cl1', crmStatus: 'interested', referenceTime: new Date(NOW.getTime() - 60_000) });
    assert.strictEqual((await trigger()).matched, true);
    assert.strictEqual((await pass()).sends.length, 1);
    assert.strictEqual(db.tables.messages.at(-1).variant_id, 'sub1');
    assert.strictEqual((await trigger()).matched, false, 'second trigger');
  });

  await t('resuming a campaign keeps the wait of leads in a subsequence', async () => {
    const wait = new Date(NOW.getTime() + 86400_000).toISOString();
    db = seed({ inboxes: [inbox('i1')], leads: [lead(1), lead(2, { subsequence_id: 'sub1', next_send_at: wait })] });
    await rescheduleStepOnePendingLeads(db, { campaign: db.tables.campaigns[0], step1: { ...db.tables.campaign_steps[0], schedule_mode: 'relative', delay_days: 0 }, workspaceId: WS, now: NOW });
    assert.strictEqual(db.tables.campaign_leads[1].next_send_at, wait);
  });

  await t('tracked links keep every part after the first "&"', async () => {
    db = createFakeSupabase({});
    await rewriteHtmlLinksForTracking('<a href="https://acme.com/?a=1&amp;b=2&amp;c=$&">x</a>', { admin: db, workspaceId: WS, campaignId: 'c1', campaignLeadId: 'cl1', baseUrl: 'https://t.example.com' });
    const row = Object.values(db.tables).flat().find((r) => r.destination_url);
    assert.strictEqual(row.destination_url, 'https://acme.com/?a=1&b=2&c=$&');
  });

  console.log(`\n${ok}/11 dispatch stop checks passed`);
  process.exit(0);
})().catch((e) => { Object.assign(console, real); console.error('FAIL', e); process.exit(1); });
