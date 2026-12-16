/**
 * Checks that email AI calls on platform keys charge the workspace's plan credits
 * (lib/email/ai-budget.ts emailLlmFetch + lib/credits/charge.ts).
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_credit_charging.cjs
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
const usageRows = [];
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/supabase/admin.ts', {
  supabaseConfigured: () => true,
  db: { insert: async (t, row) => { if (t === 'ai_usage_log') usageRows.push(row); } },
});

let providerCalls = 0;
global.fetch = async () => {
  providerCalls++;
  return new Response(
    JSON.stringify({ model: 'gpt-6-luna', usage: { prompt_tokens: 100000, completion_tokens: 20000 } }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
};

const B = require(path.join(root, 'lib/email/ai-budget.ts'));
const C = require(path.join(root, 'lib/credits/charge.ts'));

const WS = '11111111-1111-4111-8111-111111111111';
const EMPTY = '22222222-2222-4222-8222-222222222222';
let passed = 0;

// charge_ai_credits stand-in with the same rules as migration 056
function makeDb(balances, { missingFn = false } = {}) {
  const seen = new Map();
  const charges = [];
  const d = createFakeSupabase(
    { workspace_ai_credits: Object.entries(balances).map(([workspace_id, balance]) => ({ workspace_id, balance, reserved: 0 })) },
    {
      charge_ai_credits: async (a, tables) => {
        if (missingFn) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.charge_ai_credits' } };
        if (seen.has(a.p_idempotency_key)) return { data: seen.get(a.p_idempotency_key), error: null };
        const row = tables.workspace_ai_credits.find((r) => r.workspace_id === a.p_workspace_id);
        const avail = Number(row.balance) - Number(row.reserved);
        let amt = a.p_credits;
        if (amt > avail) {
          if (!a.p_allow_partial) return { data: { ok: false, code: 'INSUFFICIENT_CREDITS', available: avail }, error: null };
          amt = Math.max(0, avail);
        }
        row.balance = Number(row.balance) - amt;
        const out = { ok: true, code: 'CHARGED', charged: amt, available: row.balance };
        seen.set(a.p_idempotency_key, out);
        charges.push({ ...a, charged: amt });
        return { data: out, error: null };
      },
    }
  );
  d.charges = charges;
  return d;
}

(async () => {
  delete process.env.AI_WORKSPACE_MONTHLY_BUDGET_USD;
  delete process.env.NEXT_PUBLIC_CREDIT_MARKUP;

  // A. price math: 100K in + 20K out on Luna = $0.01 + $0.01 = $0.02 -> x3 -> 6 credits
  const m = C.creditsForModelCall('gpt-6-luna', 100000, 0, 20000);
  assert.ok(Math.abs(m.costUsd - 0.02) < 1e-9, `cost ${m.costUsd}`);
  assert.strictEqual(m.credits, 6);
  // Haiku over 100K prompt tokens costs 5x
  const h = C.creditsForModelCall('claude-haiku-5-5', 200000, 0, 0);
  assert.ok(Math.abs(h.costUsd - 0.1) < 1e-9, `haiku long ${h.costUsd}`);
  passed++;

  // B. platform-key call charges the workspace and still records usage
  db = makeDb({ [WS]: 100 });
  B.__resetAiBudgetCache();
  providerCalls = 0;
  const res = await B.emailLlmFetch({ feature: 'reply_agent', workspaceId: WS, callId: 'c1' })('https://api.openai.com/v1/chat', { body: '{"model":"gpt-6-luna"}' });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(providerCalls, 1);
  assert.strictEqual(db.charges.length, 1);
  assert.strictEqual(db.charges[0].p_credits, 6);
  assert.strictEqual(db.charges[0].p_feature, 'reply_agent');
  assert.strictEqual(db.charges[0].p_allow_partial, true);
  assert.strictEqual(db.tables.workspace_ai_credits[0].balance, 94);
  assert.strictEqual(usageRows.length, 1);
  passed++;

  // C. workspace's own key: not charged
  const res2 = await B.emailLlmFetch({ feature: 'reply_agent', workspaceId: WS, keyOwner: 'workspace' })('https://api.openai.com/v1/chat', {});
  assert.strictEqual(res2.status, 200);
  assert.strictEqual(db.charges.length, 1);
  passed++;

  // D. no credits left: refused before reaching the provider
  db = makeDb({ [EMPTY]: 0 });
  B.__resetAiBudgetCache();
  providerCalls = 0;
  const res3 = await B.emailLlmFetch({ feature: 'reply_triage', workspaceId: EMPTY })('https://api.openai.com/v1/chat', {});
  assert.strictEqual(res3.status, 429);
  assert.match(await res3.text(), /ai_credits_exhausted/);
  assert.strictEqual(providerCalls, 0);
  passed++;

  // E. last credits: a call that costs more than what is left takes what is left, then the next is refused
  db = makeDb({ [WS]: 2 });
  B.__resetAiBudgetCache();
  await B.emailLlmFetch({ feature: 'reply_agent', workspaceId: WS })('https://api.openai.com/v1/chat', {});
  assert.strictEqual(db.charges[0].charged, 2);
  assert.strictEqual(db.tables.workspace_ai_credits[0].balance, 0);
  const res4 = await B.emailLlmFetch({ feature: 'reply_agent', workspaceId: WS })('https://api.openai.com/v1/chat', {});
  assert.strictEqual(res4.status, 429);
  passed++;

  // F. credit function not deployed yet: call goes ahead uncharged (fail-open)
  db = makeDb({ [WS]: 100 }, { missingFn: true });
  B.__resetAiBudgetCache();
  providerCalls = 0;
  const res5 = await B.emailLlmFetch({ feature: 'reply_agent', workspaceId: WS })('https://api.openai.com/v1/chat', {});
  assert.strictEqual(res5.status, 200);
  assert.strictEqual(providerCalls, 1);
  assert.strictEqual(db.tables.workspace_ai_credits[0].balance, 100);
  passed++;

  // G. no workspace row yet (never used credits): allowed
  db = makeDb({});
  B.__resetAiBudgetCache();
  assert.strictEqual(await C.isOutOfCredits(WS), false);
  passed++;

  console.log(`${passed}/7 passed`);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
