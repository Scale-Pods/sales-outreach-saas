/**
 * Checks the monthly AI budget guard for email features (lib/email/ai-budget.ts).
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

  // F. a failed read fails open
  B.__resetAiBudgetCache();
  db = { from() { throw new Error('db down'); } };
  assert.strictEqual(await B.isWorkspaceOverAiBudget(WS), false);
  passed++;
  console.log(`${passed}/6 passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
