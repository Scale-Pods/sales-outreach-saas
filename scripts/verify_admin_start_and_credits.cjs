/**
 * Developer console: starting a campaign (same checks as the customer's Start, plus a working inbox
 * and leads waiting) and adding or removing AI credits.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_admin_start_and_credits.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  const real = require(file);
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...real, ...exports } };
};
mock('lib/email/decision-engine.ts', { auditCampaignStepCopy: async () => ({ readiness_score: 80, warnings: [] }) });
const { launchCampaign } = require(path.join(root, 'lib/email/campaign-launch.ts'));
const { adjustWorkspaceCredits, parseCreditChange, CreditAdjustError } = require(path.join(root, 'lib/email/admin/credit-adjust.ts'));

const WS = 'w1';
const CID = '11111111-1111-4111-8111-111111111111';
const seed = (o = {}) =>
  createFakeSupabase({
    campaigns: [{ id: CID, workspace_id: WS, name: 'Spring', status: 'paused', pause_reason: 'Paused by ScalePods support', timezone: 'UTC', send_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], send_window_start: '00:00', send_window_end: '23:59' }],
    campaign_steps: [{ id: 's1', campaign_id: CID, workspace_id: WS, step_order: 1, subject: 'Hi', body_text: 'Hi', variants: [], schedule_mode: 'delay', delay_days: 1 }],
    campaign_accounts: o.accounts ?? [{ id: 'ca1', campaign_id: CID, email_account_id: 'a1', workspace_id: WS }],
    email_accounts: o.inboxes ?? [{ id: 'a1', workspace_id: WS, email: 's@x.com', is_active: true, connection_status: 'connected', status: 'connected' }],
    leads: [{ id: 'L1', workspace_id: WS, email: 'p@acme.com' }],
    campaign_leads: o.leads ?? [{ id: 'C1', workspace_id: WS, campaign_id: CID, lead_id: 'L1', status: 'pending', current_step_order: 1, next_send_at: null }],
    global_blocklist: [],
  });
const ADMIN = { requireUsableInbox: true, requireLeads: true, scopeAccountsToWorkspace: true };

let ok = 0;
(async () => {
  // 1. Start from the console runs and clears the pause.
  let db = seed();
  let r = await launchCampaign(db, WS, CID, ADMIN);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const camp = db.tables.campaigns[0];
  assert.strictEqual(camp.status, 'active');
  assert.strictEqual(camp.pause_reason, null);
  ok++; console.log('ok console start launches a paused campaign');

  // 2. Blocks: no inbox, inbox off, inbox needs reconnect, no leads waiting.
  db = seed({ accounts: [] });
  r = await launchCampaign(db, WS, CID, ADMIN);
  assert.strictEqual(r.ok, false); assert.match(r.error, /assigned sending accounts/);
  db = seed({ inboxes: [{ id: 'a1', workspace_id: WS, email: 's@x.com', is_active: false, connection_status: 'connected' }] });
  r = await launchCampaign(db, WS, CID, ADMIN);
  assert.strictEqual(r.ok, false); assert.match(r.error, /on and connected/);
  assert.strictEqual(db.tables.campaigns[0].status, 'paused', 'blocked start changes nothing');
  db = seed({ inboxes: [{ id: 'a1', workspace_id: WS, email: 's@x.com', is_active: true, connection_status: 'needs_reconnect' }] });
  r = await launchCampaign(db, WS, CID, ADMIN);
  assert.strictEqual(r.ok, false);
  db = seed({ leads: [{ id: 'C1', workspace_id: WS, campaign_id: CID, lead_id: 'L1', status: 'sent' }] });
  r = await launchCampaign(db, WS, CID, ADMIN);
  assert.strictEqual(r.ok, false); assert.match(r.error, /no leads waiting/);
  // The customer's own Start keeps its old checks: an off inbox does not block it.
  db = seed({ inboxes: [{ id: 'a1', workspace_id: WS, email: 's@x.com', is_active: false, connection_status: 'connected' }] });
  r = await launchCampaign(db, WS, CID);
  assert.strictEqual(r.ok, true);
  // Wrong workspace finds nothing.
  db = seed();
  r = await launchCampaign(db, 'w2', CID, ADMIN);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(db.tables.campaigns[0].status, 'paused');
  ok++; console.log('ok console start runs the launch checks and blocks cleanly');

  // 3. Credit amounts.
  assert.strictEqual(parseCreditChange('50'), 50);
  assert.strictEqual(parseCreditChange(-12.345), -12.35);
  for (const bad of [0, 'abc', '', null, 1e9]) assert.throws(() => parseCreditChange(bad), CreditAdjustError);

  // 4. Add goes through the top-up function, remove through charge, both with a stable key.
  const calls = [];
  const rpcDb = (reply) => ({ rpc: async (fn, args) => { calls.push({ fn, args }); return { data: reply(fn, args), error: null }; } });
  let out = await adjustWorkspaceCredits(rpcDb(() => ({ ok: true, balance: 150, available: 150, ledger_id: 'g1' })), WS, 50, 'req-1');
  assert.strictEqual(calls[0].fn, 'apply_workspace_ai_credit_topup');
  assert.strictEqual(calls[0].args.p_tier, 'adjustment');
  assert.strictEqual(calls[0].args.p_credits, 50);
  assert.strictEqual(calls[0].args.p_idempotency_key, 'admin_adjust:req-1');
  assert.strictEqual(out.available, 150);
  out = await adjustWorkspaceCredits(rpcDb(() => ({ ok: true, balance: 130, available: 130, ledger_id: 'g2' })), WS, -20, 'req-2');
  assert.strictEqual(calls[1].fn, 'charge_ai_credits');
  assert.strictEqual(calls[1].args.p_credits, 20);
  assert.strictEqual(calls[1].args.p_feature, 'admin.adjustment');
  assert.strictEqual(calls[1].args.p_allow_partial, false);
  await assert.rejects(
    adjustWorkspaceCredits(rpcDb(() => ({ ok: false, code: 'INSUFFICIENT_CREDITS', available: 5 })), WS, -20, 'req-3'),
    (e) => e instanceof CreditAdjustError && e.status === 409 && /Only 5 credits/.test(e.message)
  );
  ok++; console.log('ok credits add and remove through the ledger functions');

  console.log(`${ok}/3 admin start and credits checks passed`);
  console.log('ALL_ADMIN_START_AND_CREDITS_TESTS_PASS');
})().catch((e) => { console.error(e); process.exit(1); });
