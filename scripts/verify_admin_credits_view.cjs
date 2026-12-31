/**
 * Admin credits view (app/api/email/admin/workspaces/[id]/credits): totals by feature and model.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_admin_credits_view.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
let db;
mock('lib/email/admin/withAdminAction.ts', {
  withAdminAction: async (_opts, fn) => ({ json: async () => ({ ok: true, ...(await fn(null, db)).result }) }),
});
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
const route = require(path.join(root, 'app/api/email/admin/workspaces/[id]/credits/route.ts'));
const WS = '11111111-1111-4111-8111-111111111111';
const now = new Date().toISOString();
const old = new Date(Date.now() - 400 * 86400_000).toISOString();
(async () => {
  db = createFakeSupabase({
    workspace_ai_credits: [{ workspace_id: WS, balance: 2490, reserved: 0, monthly_allowance: 2500, plan_tier: 'pro_monthly', next_monthly_reset_at: now }],
    ai_credit_ledger: [
      { id: 'l1', workspace_id: WS, status: 'settled', credits_delta: -6, feature: 'email.reply_agent', provider_cost_usd: 0.02, created_at: now },
      { id: 'l2', workspace_id: WS, status: 'settled', credits_delta: -3.6, model: 'reoon-power', tier: 'metered_agent', created_at: now },
      { id: 'l3', workspace_id: WS, status: 'settled', credits_delta: -0.4, tier: 'metered_agent', created_at: now },
      { id: 'l4', workspace_id: WS, status: 'settled', credits_delta: 2400, tier: 'adjustment', feature: 'plan_allowance', created_at: now },
      { id: 'l5', workspace_id: WS, status: 'settled', credits_delta: -99, feature: 'email.reply_agent', created_at: old },
      { id: 'l6', workspace_id: WS, status: 'reserved', credits_delta: 0, created_at: now },
    ],
    ai_usage_log: [
      { id: 'u1', workspace_id: WS, key_owner: 'platform', model: 'gpt-6-luna', input_tokens: 100000, cached_input_tokens: 0, output_tokens: 20000, cost_usd: 0.02, created_at: now },
      { id: 'u2', workspace_id: WS, key_owner: 'workspace', model: 'gpt-6-luna', input_tokens: 10, cached_input_tokens: 0, output_tokens: 10, cost_usd: 1, created_at: now },
    ],
  });
  const res = await route.GET({}, { params: Promise.resolve({ id: WS }) });
  const j = await res.json();
  assert.strictEqual(j.pool.available, 2490);
  assert.strictEqual(j.month.credits_used, 10);
  assert.strictEqual(j.month.credits_added, 2400);
  assert.strictEqual(j.month.platform_cost_usd, 0.02);
  assert.strictEqual(j.month.own_key_cost_usd, 1);
  const f = Object.fromEntries(j.month.by_feature.map((x) => [x.feature, x.credits]));
  assert.deepStrictEqual(f, { 'email.reply_agent': 6, 'email.verification': 3.6, copilot: 0.4 });
  assert.strictEqual(j.month.by_model.length, 2);
  assert.ok(j.recent.length >= 4);
  // email checks cost us their credits worked back from the markup (3x): 3.6 / 100 / 3
  assert.deepStrictEqual([j.month.lead_fee_usd, j.month.verification_fee_usd], [0, 0.012]);

  // lead data: a reveal and a search fee count; an AI step of a search does not (it is in ai_usage_log)
  db = createFakeSupabase({
    workspace_ai_credits: [],
    ai_credit_ledger: [
      { id: 'a', workspace_id: WS, status: 'settled', credits_delta: -300, feature: 'leads.enrich', provider_cost_usd: 0, created_at: now },
      { id: 'b', workspace_id: WS, status: 'settled', credits_delta: -4, feature: 'leads.search', created_at: now },
      { id: 'c', workspace_id: WS, status: 'settled', credits_delta: -0.1, feature: 'leads.search', model: 'gpt-6-luna', provider_cost_usd: 0.0003, created_at: now },
      { id: 'd', workspace_id: WS, status: 'settled', credits_delta: -3, idempotency_key: 'reoon_verify:job1', provider_cost_usd: 0.0119, created_at: now },
    ],
    ai_usage_log: [],
  });
  const j2 = await (await route.GET({}, { params: Promise.resolve({ id: WS }) })).json();
  assert.deepStrictEqual([j2.month.lead_fee_usd, j2.month.verification_fee_usd], [1.0133, 0.0119]);
  console.log('2/2 passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
