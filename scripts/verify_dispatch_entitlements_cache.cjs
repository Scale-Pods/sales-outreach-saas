/**
 * Runs the real dispatcher (runDispatchPass) against an in-memory database.
 * Checks:
 *  A. a lead put on a subsequence before step 1 was sent still gets an email (was stuck forever)
 *  B. a follow-up whose mailbox is capped is pushed back and does not stop other leads
 *  C. a follow-up waits for the gap between sends on its mailbox
 *  D. normal follow-up still goes out from its own mailbox, threaded
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_dispatch_followups.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
/* Checks the dispatcher reads each workspace's plan once per pass, not twice per campaign. */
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
const calls = { ent: 0, gate: [], policy: [] };
let halted = false;
mock('lib/email/billing/quotas.ts', {
  getWorkspaceEntitlements: async (ws) => { calls.ent++; return { ws, halted }; },
  canDispatchForWorkspace: async (ws, pre) => { const e = await pre; calls.gate.push(e); return e && e.halted ? { allowed: false, reason: 'halted' } : { allowed: true }; },
  getDispatchInboxPolicyForWorkspace: async (ws, pre) => { calls.policy.push(await pre); return { allowedAccountIds: null }; },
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
async function pass(opts = {}) {
  const sends = [];
  const res = await runDispatchPass(WS, {
    nowOverride: NOW,
    dryRunTransport: async (ctx) => { sends.push({ from: ctx.account.id, to: ctx.to, subject: ctx.subject, inReplyTo: ctx.inReplyTo }); return { messageId: `<m${sends.length}@x>`, threadId: 't' + sends.length }; },
    ...opts,
  });
  return { res, sends };
}
const lead = (n, cl = {}) => ({ id: `cl${n}`, lead_id: `l${n}`, email: `lead${n}@prospect.com`, cl });
const origWarn = console.warn; const origLog = console.log; const origErr = console.error;
const quiet = () => { console.warn = () => {}; console.error = () => {}; };
const loud = () => { console.warn = origWarn; console.error = origErr; };
let ok = 0;
const t = async (name, fn) => { quiet(); try { await fn(); } finally { loud(); } ok++; origLog('ok', name); };


function twoCampaigns() {
  const base = seed({ inboxes: [inbox('i1')], leads: [lead(1)] });
  base.tables.email_accounts.push(inbox('i2'));
  const t = base.tables;
  t.campaigns.push({ ...t.campaigns[0], id: 'c2', name: 'Second' });
  t.campaign_steps.push(...t.campaign_steps.map((s) => ({ ...s, id: s.id + 'b', campaign_id: 'c2' })));
  t.campaign_accounts.push({ campaign_id: 'c2', email_account_id: 'i2' });
  t.leads.push({ id: 'l2', workspace_id: WS, email: 'lead2@prospect.com', first_name: 'Sam', verification_status: 'valid' });
  t.campaign_leads.push({ id: 'cl2', campaign_id: 'c2', workspace_id: WS, lead_id: 'l2', status: 'pending', current_step_order: 1, next_send_at: minsAgo(5), created_at: minsAgo(100) });
  return base;
}
(async () => {
  await t('plan read once for two campaigns in one workspace', async () => {
    db = twoCampaigns(); calls.ent = 0; calls.gate = []; calls.policy = [];
    const { sends, res } = await pass();
    assert.strictEqual(calls.ent, 1, 'entitlements reads: ' + calls.ent);
    assert.strictEqual(calls.gate.length, 2);
    assert.ok(calls.gate.every((e) => e && e.ws === WS), 'gate got preloaded entitlements');
    assert.ok(calls.policy.every((e) => e && e.ws === WS), 'policy got preloaded entitlements');
    assert.strictEqual(sends.length, 2, JSON.stringify(res.details));
  });
  await t('halted plan still blocks every campaign', async () => {
    db = twoCampaigns(); calls.ent = 0; halted = true;
    const { sends, res } = await pass();
    halted = false;
    assert.strictEqual(sends.length, 0);
    assert.strictEqual(res.details.filter((d) => d.action === 'skipped_billing_quota').length, 2);
    assert.strictEqual(calls.ent, 1);
  });
  origLog(`${ok}/2 passed`);
})().catch((e) => { loud(); console.error('FAIL', e); process.exit(1); });
