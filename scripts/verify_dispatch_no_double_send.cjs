/**
 * Runs the real dispatcher (runDispatchPass) against an in-memory database and checks
 * that a lead never gets the same step twice when writes after a send fail (#11).
 *  A. the lead update fails after a send: the next run moves the lead on and sends nothing
 *  B. a teammate's own reply in the thread does not count as the next step being sent
 *  C. an AI reply to the lead's answer does not count as the next step being sent
 *  D. a usage/log write throwing after a send does not mark the send as failed
 *  E. the lead update is retried, so one failed write still moves the lead on
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_dispatch_no_double_send.cjs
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
let monthlyThrows = false;
mock('lib/email/quotas.ts', {
  checkCanSendEmails: async () => ({ allowed: true, remaining: 1000, limit: 1000, used: 0 }),
  incrementMonthlySends: async () => { if (monthlyThrows) throw new Error('usage write failed'); },
});
mock('lib/email/bounce-guard.ts', { evaluateAndEnforceCampaignBounceGuard: async () => ({ campaignPaused: false }) });
mock('lib/email/suppression.ts', { isEmailSuppressed: async () => null });
const noop = async () => {};
mock('lib/email/ops-telemetry.ts', {
  getOpsDb: () => db, extractProviderCode: () => null, recordSendAttempt: noop, recordJobEvent: noop,
  recordConnectionEvent: noop, recordOpsWorkerHeartbeat: noop, recordBillingWebhookEvent: noop, recordOpsErrorEvent: noop,
});
mock('lib/email/crypto.ts', { decryptCredential: () => JSON.stringify({ password: 'pw' }), encryptCredential: (x) => x });

const { runDispatchPass } = require(path.join(root, 'lib/email/supabase-dispatch.ts'));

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

async function pass(opts = {}, at = NOW) {
  const sends = [];
  const res = await runDispatchPass(WS, {
    nowOverride: at,
    dryRunTransport: async (ctx) => { sends.push({ from: ctx.account.id, to: ctx.to, subject: ctx.subject, inReplyTo: ctx.inReplyTo }); return { messageId: `<m${Date.now()}-${sends.length}@x>`, threadId: 't' + sends.length }; },
    ...opts,
  });
  return { res, sends };
}
// Make lead updates that record a send fail, `times` times (Infinity = always).
function failLeadSendUpdates(times) {
  const realFrom = db.from;
  let left = times;
  db.from = (t) => {
    const b = realFrom(t);
    if (t !== 'campaign_leads') return b;
    const realUpdate = b.update;
    b.update = (p) => {
      if (p && 'sent_at' in p && left > 0) { left--; return { eq: async () => ({ data: null, error: { message: 'connection reset' } }) }; }
      return realUpdate(p);
    };
    return b;
  };
  return () => { db.from = realFrom; };
}
const lead = (n, cl = {}) => ({ id: `cl${n}`, lead_id: `l${n}`, email: `lead${n}@prospect.com`, cl });
const later = (m) => new Date(NOW.getTime() + m * 60_000);
const origLog = console.log; const origWarn = console.warn; const origErr = console.error; const origInfo = console.info;
const quiet = () => { console.warn = () => {}; console.error = () => {}; console.log = () => {}; console.info = () => {}; };
const loud = () => { console.warn = origWarn; console.error = origErr; console.log = origLog; console.info = origInfo; };
let ok = 0;
const t = async (name, fn) => { quiet(); try { await fn(); } finally { loud(); } ok++; origLog('ok', name); };

(async () => {
  await t('A: failed lead update after a send does not cause a second send', async () => {
    db = seed({ inboxes: [inbox('i1')], leads: [lead(1)] });
    const restore = failLeadSendUpdates(Infinity);
    const first = await pass();
    restore();
    assert.strictEqual(first.sends.length, 1, 'first run sends step 1');
    assert.strictEqual(db.tables.messages.length, 1, 'the send is logged even though the lead update failed');
    assert.strictEqual(db.tables.campaign_leads[0].current_step_order, 1, 'lead update failed, still on step 1');
    // 10 minutes later the claim's stale-lock recovery (migration 021) puts the lead back to pending.
    Object.assign(db.tables.campaign_leads[0], { status: 'pending', dispatch_lock_until: null });
    const second = await pass({}, later(10));
    assert.strictEqual(second.sends.length, 0, 'second run must not send step 1 again: ' + JSON.stringify(second.res.details));
    assert.ok(second.res.details.some((d) => d.action === 'skipped_already_sent'), JSON.stringify(second.res.details));
    const cl = db.tables.campaign_leads[0];
    assert.strictEqual(cl.current_step_order, 2, 'lead moved on to step 2');
    assert.strictEqual(cl.last_message_id, db.tables.messages[0].message_id, 'lead points at the email that went out');
    assert.strictEqual(db.tables.messages.length, 1, 'no extra message logged');
  });

  const followUpLead = () => lead(1, {
    current_step_order: 2, assigned_account_id: 'i1', root_message_id: '<r1@x>', last_message_id: '<r1@x>',
    last_subject: 'Hello Sam', sent_at: minsAgo(3000), thread_id: 't0',
  });

  await t('B: a teammate reply in the thread does not skip the follow-up', async () => {
    db = seed({ inboxes: [inbox('i1')], leads: [followUpLead()] });
    db.tables.messages.push({ id: 'mx', campaign_lead_id: 'cl1', direction: 'outbound', message_id: '<human@x>', in_reply_to: '<r1@x>', received_at: minsAgo(60), sent_by_user_id: 'u1', sent_by_name: 'Ana' });
    const { sends } = await pass();
    assert.strictEqual(sends.length, 1, 'follow-up still sends');
  });

  await t('C: an AI reply to the lead does not skip the follow-up', async () => {
    db = seed({ inboxes: [inbox('i1')], leads: [followUpLead()] });
    db.tables.messages.push({ id: 'mx', campaign_lead_id: 'cl1', direction: 'outbound', message_id: '<ai@x>', in_reply_to: '<inbound@lead>', received_at: minsAgo(60), sent_by_user_id: null });
    const { sends } = await pass();
    assert.strictEqual(sends.length, 1, 'follow-up still sends');
  });

  await t('D: a usage write failing after a send does not mark it failed', async () => {
    db = seed({ inboxes: [inbox('i1')], leads: [lead(1)] });
    monthlyThrows = true;
    const { sends, res } = await pass();
    monthlyThrows = false;
    assert.strictEqual(sends.length, 1);
    assert.ok(res.details.some((d) => d.action === 'sent'), JSON.stringify(res.details));
    const cl = db.tables.campaign_leads[0];
    assert.strictEqual(cl.current_step_order, 2, 'lead moved on');
    assert.ok(!cl.last_error, 'no error recorded: ' + cl.last_error);
  });

  await t('E: one failed lead update is retried and the lead moves on', async () => {
    db = seed({ inboxes: [inbox('i1')], leads: [lead(1)] });
    const restore = failLeadSendUpdates(1);
    const { sends } = await pass();
    restore();
    assert.strictEqual(sends.length, 1);
    assert.strictEqual(db.tables.campaign_leads[0].current_step_order, 2, 'retry moved the lead on');
  });

  origLog(`${ok}/5 no-double-send checks passed`);
  process.exit(0);
})().catch((e) => { loud(); console.error('FAIL', e); process.exit(1); });
