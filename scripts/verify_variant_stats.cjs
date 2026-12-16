/**
 * #13b: dispatch stores step + A/B variant on each outbound message, falls back cleanly when
 * the columns don't exist yet (before migration 059), and computeVariantStats splits a step
 * by variant. Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_variant_stats.cjs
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
const noop = async () => {};
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/worker-heartbeats.ts', { recordWorkerStart: noop, recordWorkerFinish: noop });
mock('lib/email/billing/quotas.ts', {
  getWorkspaceEntitlements: async () => ({}),
  canDispatchForWorkspace: async () => ({ allowed: true }),
  getDispatchInboxPolicyForWorkspace: async () => ({ allowedAccountIds: null }),
});
mock('lib/email/quotas.ts', { checkCanSendEmails: async () => ({ allowed: true, remaining: 1000, limit: 1000, used: 0 }), incrementMonthlySends: noop });
mock('lib/email/bounce-guard.ts', { evaluateAndEnforceCampaignBounceGuard: async () => ({ campaignPaused: false }) });
mock('lib/email/suppression.ts', { isEmailSuppressed: async () => null });
mock('lib/email/ops-telemetry.ts', {
  getOpsDb: () => db, extractProviderCode: () => null, recordSendAttempt: noop, recordJobEvent: noop,
  recordConnectionEvent: noop, recordOpsWorkerHeartbeat: noop, recordBillingWebhookEvent: noop, recordOpsErrorEvent: noop,
});
mock('lib/email/crypto.ts', { decryptCredential: () => JSON.stringify({ password: 'pw' }), encryptCredential: (x) => x });
const { runDispatchPass, isMissingColumnError } = require(path.join(root, 'lib/email/supabase-dispatch.ts'));
const { computeVariantStats } = require(path.join(root, 'lib/email/variant-stats.ts'));

const NOW = new Date('2026-12-16T10:00:00.000Z');
const minsAgo = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const WS = 'ws1';
function seed(n) {
  return createFakeSupabase({
    campaigns: [{ id: 'c1', workspace_id: WS, name: 'Test', status: 'active', timezone: 'UTC', allowed_days: [1, 2, 3, 4, 5], window_start: '08:00', window_end: '18:00', days_of_week: [1, 2, 3, 4, 5], schedule_start_time: '08:00', schedule_end_time: '18:00', enable_esp_matching: false, min_delay_seconds: 0, max_delay_seconds: 0, track_opens: false, track_clicks: false, text_only: true, skip_invalid_leads: true, daily_limit: 1000 }],
    campaign_steps: [{ id: 's1', campaign_id: 'c1', step_order: 1, schedule_mode: 'relative', delay_days: 0, variants: [{ id: 'vA', name: 'Short', subject: 'A', body: 'a', weight: 50 }, { id: 'vB', name: 'Long', subject: 'B', body: 'b', weight: 50 }] }],
    campaign_accounts: [{ campaign_id: 'c1', email_account_id: 'i1' }],
    email_accounts: [{ id: 'i1', workspace_id: WS, email: 'i1@sender.com', provider: 'smtp', auth_type: 'smtp', smtp_host: 'h', smtp_port: 465, imap_host: 'h', imap_port: 993, credentials_encrypted: 'enc', is_active: true, status: 'active', connection_status: 'connected', daily_send_limit: 1000, emails_sent_today: 0, min_wait_minutes: 0, last_sent_at: minsAgo(60), slow_ramp_enabled: false }],
    leads: Array.from({ length: n }, (_, i) => ({ id: `l${i}`, workspace_id: WS, email: `p${i}@prospect.com`, first_name: 'Sam', verification_status: 'valid' })),
    campaign_leads: Array.from({ length: n }, (_, i) => ({ id: `cl${i}`, campaign_id: 'c1', workspace_id: WS, lead_id: `l${i}`, status: 'pending', current_step_order: 1, next_send_at: minsAgo(5), created_at: minsAgo(100 + i) })),
    workspaces: [{ id: WS, physical_address: '1 Main St' }],
    messages: [],
  });
}
async function pass() {
  const sends = [];
  await runDispatchPass(WS, { nowOverride: NOW, dryRunTransport: async (ctx) => { sends.push(ctx.subject); return { messageId: `<m${sends.length}@x>`, threadId: 't' }; } });
  return sends;
}
const origLog = console.log; const origErr = console.error; const origWarn = console.warn; const origInfo = console.info;
const quiet = () => { console.log = console.error = console.warn = console.info = () => {}; };
const loud = () => { console.log = origLog; console.error = origErr; console.warn = origWarn; console.info = origInfo; };
let ok = 0;
const t = async (name, fn) => { quiet(); try { await fn(); } finally { loud(); } ok++; origLog('ok', name); };

(async () => {
  await t('A: each outbound message stores its step and the variant that was used', async () => {
    db = seed(1);
    const sends = await pass();
    assert.ok(sends.length >= 1);
    const m = db.tables.messages[0];
    assert.strictEqual(m.step_order, 1);
    assert.strictEqual(m.variant_id, sends[0] === 'A' ? 'vA' : 'vB', 'variant matches the subject that went out');
  });

  await t('B: before migration 059 the message is still logged, without the new columns', async () => {
    db = seed(1);
    const realFrom = db.from;
    db.from = (tname) => {
      const b = realFrom(tname);
      if (tname !== 'messages') return b;
      const realUpsert = b.upsert;
      b.upsert = (p, o) => ('variant_id' in p ? { then: (r) => r({ data: null, error: { code: 'PGRST204', message: "Could not find the 'step_order' column of 'messages' in the schema cache" } }) } : realUpsert(p, o));
      return b;
    };
    await pass();
    db.from = realFrom;
    assert.strictEqual(db.tables.messages.length, 1, 'logged on the retry');
    assert.ok(!('variant_id' in db.tables.messages[0]));
  });

  await t('C: missing-column check only matches the named columns', async () => {
    assert.ok(isMissingColumnError({ code: '42703', message: 'column "variant_id" does not exist' }, ['variant_id']));
    assert.ok(!isMissingColumnError({ code: '23505', message: 'duplicate key value' }, ['variant_id']));
    assert.ok(!isMissingColumnError({ code: 'PGRST204', message: "Could not find the 'foo' column" }, ['variant_id']));
  });

  await t('D: per-variant numbers split the step correctly', async () => {
    const steps = [{ step_order: 1, variants: [{ id: 'vA', name: 'Short' }, { id: 'vB' }] }, { step_order: 2, variants: [{ id: 'x' }] }];
    const leads = [
      { id: 'a1', current_step_order: 1, status: 'replied', crm_status: 'interested' },
      { id: 'a2', current_step_order: 2, status: 'pending' },
      { id: 'b1', current_step_order: 1, status: 'sent' },
      { id: 'b2', current_step_order: 1, status: 'replied' },
    ];
    const sends = [
      { campaign_lead_id: 'a1', step_order: 1, variant_id: 'vA' },
      { campaign_lead_id: 'a2', step_order: 1, variant_id: 'vA' },
      { campaign_lead_id: 'b1', step_order: 1, variant_id: 'vB' },
      { campaign_lead_id: 'b2', step_order: 1, variant_id: 'vB' },
      { campaign_lead_id: 'b2', step_order: 1, variant_id: 'gone' },
    ];
    const stats = computeVariantStats(steps, leads, sends, new Set(['a1', 'b1']));
    const s1 = stats.get(1);
    assert.deepStrictEqual(s1.map((v) => [v.name, v.sent, v.opened, v.replied, v.positive_replies]), [
      ['Short', 2, 1, 1, 1],
      ['Variant B', 2, 1, 1, 0],
      ['Removed variant', 1, 0, 1, 0],
    ]);
    assert.strictEqual(stats.get(2), null, 'no variant data for step 2');
  });

  await t('E: both variants get used across many leads', async () => {
    db = seed(40);
    await pass();
    const used = new Set(db.tables.messages.map((m) => m.variant_id));
    assert.ok(used.has('vA') && used.has('vB'), [...used].join());
  });

  origLog(`${ok}/5 variant stats checks passed`);
  process.exit(0);
})().catch((e) => { loud(); console.error('FAIL', e); process.exit(1); });
