/**
 * Checks the monthly AI budget guard for email features (lib/email/ai-budget.ts),
 * including the SQL-sum path from migration 060.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_ai_budget.cjs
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
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
let providerCalls = 0;
mock('lib/platform/llm-usage.ts', {
  llmFetch: () => async () => { providerCalls++; return new Response('{"ok":true}', { status: 200 }); },
});
const B = require(path.join(root, 'lib/email/ai-budget.ts'));

const WS = '11111111-1111-4111-8111-111111111111';
const WS2 = '22222222-2222-4222-8222-222222222222';
const thisMonth = new Date().toISOString();
const lastYear = new Date(Date.now() - 400 * 86400_000).toISOString();
let passed = 0;
(async () => {
  db = createFakeSupabase({
    ai_usage_log: [
      { id: 'a', workspace_id: WS, key_owner: 'platform', cost_usd: '6.0', created_at: thisMonth },
      { id: 'b', workspace_id: WS, key_owner: 'platform', cost_usd: 5, created_at: thisMonth },
      { id: 'c', workspace_id: WS, key_owner: 'workspace', cost_usd: 100, created_at: thisMonth },
      { id: 'd', workspace_id: WS2, key_owner: 'platform', cost_usd: 50, created_at: lastYear },
      { id: 'e', workspace_id: WS2, key_owner: 'platform', cost_usd: 2, created_at: thisMonth },
    ],
  });

  // A. no cap configured -> never blocks
  delete process.env.AI_WORKSPACE_MONTHLY_BUDGET_USD;
  assert.strictEqual(await B.isWorkspaceOverAiBudget(WS), false);
  passed++;

  // B. counts only this month's platform-key spend
  process.env.AI_WORKSPACE_MONTHLY_BUDGET_USD = '10';
  B.__resetAiBudgetCache();
  assert.strictEqual(await B.getWorkspaceAiSpendThisMonth(WS), 11);
  assert.strictEqual(await B.getWorkspaceAiSpendThisMonth(WS2), 2);
  passed++;

  // C. over-cap workspace gets a 429 without reaching the provider; others go through
  B.__resetAiBudgetCache();
  providerCalls = 0;
  const blocked = await B.emailLlmFetch({ feature: 't', workspaceId: WS })('https://api.openai.com/x', {});
  assert.strictEqual(blocked.status, 429);
  assert.match(await blocked.text(), /ai_budget_reached/);
  const ok = await B.emailLlmFetch({ feature: 't', workspaceId: WS2 })('https://api.openai.com/x', {});
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(providerCalls, 1);
  passed++;

  // D. own-key calls and calls with no workspace are never capped
  const own = await B.emailLlmFetch({ feature: 't', workspaceId: WS, keyOwner: 'workspace' })('https://api.openai.com/x', {});
  const anon = await B.emailLlmFetch({ feature: 't' })('https://api.openai.com/x', {});
  assert.strictEqual(own.status, 200);
  assert.strictEqual(anon.status, 200);
  passed++;

  // E. spend is cached: a second check does not re-read the log
  B.__resetAiBudgetCache();
  await B.isWorkspaceOverAiBudget(WS);
  const before = db.log ? db.log.length : null;
  db.tables.ai_usage_log.length = 0; // if it re-read, spend would drop to 0
  assert.strictEqual(await B.isWorkspaceOverAiBudget(WS), true);
  passed++;

  // G. unpriced models still count (token estimate); calls at the same moment share one read
  B.__resetAiBudgetCache();
  db = createFakeSupabase({
    ai_usage_log: [
      { id: 'g1', workspace_id: WS, key_owner: 'platform', cost_usd: null, input_tokens: 2_000_000, output_tokens: 1_000_000, created_at: thisMonth },
      { id: 'g2', workspace_id: WS, key_owner: 'platform', cost_usd: null, input_tokens: 0, output_tokens: 0, created_at: thisMonth },
    ],
  });
  let reads = 0;
  const realFrom = db.from.bind(db);
  db.from = (t) => { reads++; return realFrom(t); };
  const spends = await Promise.all([1, 2, 3, 4, 5].map(() => B.getWorkspaceAiSpendThisMonth(WS)));
  assert.ok(spends.every((x) => Math.abs(x - 6.01) < 1e-9), `spend ${spends[0]}`);
  assert.strictEqual(reads, 1, 'one shared read');
  passed++;

  // F. a failed read fails open
  B.__resetAiBudgetCache();
  db = { from() { throw new Error('db down'); } };
  assert.strictEqual(await B.isWorkspaceOverAiBudget(WS), false);
  passed++;
  // G. with migration 060 the spend comes from one SQL sum, not the row scan
  B.__resetAiBudgetCache();
  let scans = 0;
  db = { rpc: async (fn, args) => (fn === 'ai_workspace_spend_usd' && args.p_workspace_id === WS ? { data: '12.5', error: null } : { data: null, error: { code: 'PGRST202', message: 'missing' } }), from() { scans++; throw new Error('should not scan'); } };
  assert.strictEqual(await B.getWorkspaceAiSpendThisMonth(WS), 12.5);
  assert.strictEqual(scans, 0);
  passed++;
  console.log(`${passed}/8 passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
