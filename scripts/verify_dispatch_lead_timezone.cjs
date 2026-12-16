/**
 * Runs the real dispatcher (runDispatchPass) against an in-memory database to
 * check "send in each lead's local time".
 * Checks:
 *  A. with the option on, a New York lead gets step 1 inside New York's window
 *     while the campaign timezone (Asia/Kolkata) is outside its window
 *  B. with the option on, a Sydney lead outside its own window waits for 09:00 Sydney
 *  C. with the option on, a lead with no location falls back to the campaign timezone
 *  D. the follow-up after a lead-time send lands inside the lead's own window
 *  E. the timezone worked out for a lead is stored on the lead
 *  F. with the option off, nothing changes: the campaign timezone gates everyone
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_dispatch_lead_timezone.cjs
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
mock('lib/email/suppression.ts', { isEmailSuppressed: async () => null });
const noop = async () => {};
mock('lib/email/ops-telemetry.ts', {
  getOpsDb: () => db, extractProviderCode: () => null, recordSendAttempt: noop, recordJobEvent: noop,
  recordConnectionEvent: noop, recordOpsWorkerHeartbeat: noop, recordBillingWebhookEvent: noop, recordOpsErrorEvent: noop,
});
mock('lib/email/crypto.ts', { decryptCredential: () => JSON.stringify({ password: 'pw' }), encryptCredential: (x) => x });

const { runDispatchPass } = require(path.join(root, 'lib/email/supabase-dispatch.ts'));

// Wednesday 2026-12-16 15:00 UTC:
//   Kolkata 20:30 (outside 09-17), New York 10:00 (inside), Sydney Thu 02:00 (outside)
const NOW = new Date('2026-12-16T15:00:00.000Z');
const minsAgo = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const WS = 'ws1';
const inbox = (id, extra = {}) => ({
  id, workspace_id: WS, email: `${id}@sender.com`, provider: 'smtp', auth_type: 'smtp',
  smtp_host: 'smtp.sender.com', smtp_port: 465, imap_host: 'imap.sender.com', imap_port: 993,
  credentials_encrypted: 'enc', is_active: true, status: 'active', connection_status: 'connected',
  daily_send_limit: 50, emails_sent_today: 0, min_wait_minutes: 0, last_sent_at: minsAgo(60),
  slow_ramp_enabled: false, ...extra,
});
function seed({ leads, leadTimezone }) {
  return createFakeSupabase({
    campaigns: [{
      id: 'c1', workspace_id: WS, name: 'Test', status: 'active', timezone: 'Asia/Kolkata',
      send_in_lead_timezone: leadTimezone,
      send_days: ['mon', 'tue', 'wed', 'thu', 'fri'], send_window_start: '09:00', send_window_end: '17:00',
      allowed_days: [1, 2, 3, 4, 5], window_start: '09:00', window_end: '17:00',
      days_of_week: [1, 2, 3, 4, 5], schedule_start_time: '09:00', schedule_end_time: '17:00',
      enable_esp_matching: false, min_delay_seconds: 0, max_delay_seconds: 0, track_opens: false, track_clicks: false,
      text_only: true, skip_invalid_leads: true,
    }],
    campaign_steps: [
      { id: 's1', campaign_id: 'c1', step_order: 1, schedule_mode: 'relative', delay_days: 0, variants: [{ id: 'v1', subject: 'Hello {{first_name}}', body: 'Hi there', weight: 100 }] },
      { id: 's2', campaign_id: 'c1', step_order: 2, schedule_mode: 'relative', delay_days: 2, variants: [{ id: 'v2', subject: '', body: 'Following up', weight: 100 }] },
    ],
    campaign_accounts: [{ campaign_id: 'c1', email_account_id: 'i1' }],
    email_accounts: [inbox('i1')],
    campaign_subsequences: [],
    leads: leads.map((l) => ({
      id: l.lead_id, workspace_id: WS, email: l.email, first_name: 'Sam', verification_status: 'valid',
      custom_fields: {}, custom_variables: {}, ...l.lead,
    })),
    campaign_leads: leads.map((l) => ({
      id: l.id, campaign_id: 'c1', workspace_id: WS, lead_id: l.lead_id, status: 'pending',
      current_step_order: 1, next_send_at: minsAgo(5), created_at: minsAgo(100),
    })),
    workspaces: [{ id: WS, physical_address: '1 Main St' }],
    messages: [],
  });
}
const lead = (n, leadFields = {}) => ({ id: `cl${n}`, lead_id: `l${n}`, email: `lead${n}@prospect.com`, lead: leadFields });
async function pass() {
  const sends = [];
  const res = await runDispatchPass(WS, {
    nowOverride: NOW,
    dryRunTransport: async (ctx) => { sends.push({ to: ctx.to }); return { messageId: `<m${sends.length}@x>`, threadId: 't' + sends.length }; },
  });
  return { res, sends };
}
const localHour = (iso, tz) => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
    .formatToParts(new Date(iso));
  const get = (t) => p.find((x) => x.type === t).value;
  return { weekday: get('weekday'), hour: Number(get('hour')), minute: Number(get('minute')) };
};
const LEADS = () => [
  lead(1, { custom_fields: { city: 'New York', country: 'United States' } }), // inferred, no column
  lead(2, { timezone: 'Australia/Sydney', timezone_source: 'explicit' }),
  lead(3, {}), // nothing known
];
const origLog = console.log; const origWarn = console.warn; const origErr = console.error;
const quiet = () => { console.warn = () => {}; console.error = () => {}; console.log = () => {}; };
const loud = () => { console.warn = origWarn; console.error = origErr; console.log = origLog; };
let ok = 0;
const t = async (name, fn) => { quiet(); try { await fn(); } finally { loud(); } ok++; origLog('ok', name); };
const cl = (id) => db.tables.campaign_leads.find((c) => c.id === id);

(async () => {
  let sendsOn;
  await t('A: New York lead sends in New York hours while Kolkata is closed', async () => {
    db = seed({ leads: LEADS(), leadTimezone: true });
    const { sends, res } = await pass();
    sendsOn = sends;
    assert.deepStrictEqual(sends.map((s) => s.to), ['lead1@prospect.com'], JSON.stringify(res.details));
    assert.strictEqual(cl('cl1').current_step_order, 2);
  });

  await t('B: Sydney lead waits for 09:00 Sydney time', async () => {
    const next = cl('cl2').next_send_at;
    assert.ok(Date.parse(next) > NOW.getTime(), 'pushed to later: ' + next);
    const h = localHour(next, 'Australia/Sydney');
    assert.strictEqual(h.weekday, 'Thu', JSON.stringify(h));
    assert.strictEqual(h.hour, 9, JSON.stringify(h));
    assert.strictEqual(h.minute, 0, JSON.stringify(h));
  });

  await t('C: lead with no location falls back to the campaign timezone', async () => {
    const next = cl('cl3').next_send_at;
    assert.ok(Date.parse(next) > NOW.getTime(), 'pushed to later: ' + next);
    const h = localHour(next, 'Asia/Kolkata');
    assert.strictEqual(h.weekday, 'Thu', JSON.stringify(h));
    assert.strictEqual(h.hour, 9, JSON.stringify(h));
  });

  await t('D: follow-up is scheduled inside the lead\'s own window', async () => {
    const next = cl('cl1').next_send_at;
    const h = localHour(next, 'America/New_York');
    assert.ok(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(h.weekday), JSON.stringify(h));
    assert.ok(h.hour >= 9 && h.hour < 17, 'within 09-17 New York: ' + JSON.stringify(h) + ' ' + next);
    // Two days after a Wednesday send: Friday in New York
    assert.strictEqual(h.weekday, 'Fri', JSON.stringify(h));
  });

  await t('E: the worked-out timezone is stored on the lead', async () => {
    const l1 = db.tables.leads.find((l) => l.id === 'l1');
    assert.strictEqual(l1.timezone, 'America/New_York');
    assert.strictEqual(l1.timezone_source, 'city');
    const l2 = db.tables.leads.find((l) => l.id === 'l2');
    assert.strictEqual(l2.timezone_source, 'explicit', 'explicit timezone left alone');
  });

  await t('F: option off keeps the campaign timezone for everyone', async () => {
    db = seed({ leads: LEADS(), leadTimezone: false });
    const { sends, res } = await pass();
    assert.strictEqual(sends.length, 0, JSON.stringify(res.details));
    const l1 = db.tables.leads.find((l) => l.id === 'l1');
    assert.ok(!l1.timezone, 'nothing stored when the option is off');
  });

  assert.ok(sendsOn);
  origLog(`${ok}/6 lead timezone dispatch checks passed`);
  process.exit(0);
})().catch((e) => { loud(); console.error('FAIL', e); process.exit(1); });
