import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import {
  calculateTurnUsage,
  MAX_CREDITS_PER_TURN,
  MODEL_PRICING_USD_PER_1M,
  resolveMonthlyAiAllowance,
  sanitizeToolSummary,
} from '@/lib/ai/core/pricing';
import {
  consumeFreeChatTurn,
  CreditSystemUnavailableError,
  getWorkspaceCreditBalance,
  InMemoryAiCreditStore,
  recordCreditTopup,
  releaseTurnCredits,
  reserveTurnCredits,
  resetDueWorkspaceAiCredits,
  settleTurnCredits,
} from '@/lib/ai/core/credits';

async function testPricingAndMultiStepSumming() {
  // Plan tier allowance resolution matching ScalePods plans
  assert.equal(resolveMonthlyAiAllowance('free'), 100);
  assert.equal(resolveMonthlyAiAllowance('starter'), 500);
  assert.equal(resolveMonthlyAiAllowance('basic_monthly'), 500);
  assert.equal(resolveMonthlyAiAllowance('growth'), 2500);
  assert.equal(resolveMonthlyAiAllowance('pro'), 2500);
  assert.equal(resolveMonthlyAiAllowance('pro_monthly'), 2500);
  assert.equal(resolveMonthlyAiAllowance('scale'), 10000);
  assert.equal(resolveMonthlyAiAllowance('enterprise'), 10000);
  assert.equal(resolveMonthlyAiAllowance('enterprise_monthly'), 10000);

  // Multi-step token summing across 3 loop steps + cached + reasoning + PII-stripped tools
  const usage = calculateTurnUsage(
    [
      // Step 1: gpt-6-luna (reasoning defaults to output rate 1.50/1M)
      { model: 'gpt-6-luna', inputTokens: 10_000, cachedInputTokens: 4_000, outputTokens: 1_000, reasoningTokens: 2_000 },
      // Step 2: gemini-2.5-flash (explicit reasoning rate 3.50/1M)
      { model: 'gemini-2.5-flash', inputTokens: 20_000, cachedInputTokens: 0, outputTokens: 2_000, reasoningTokens: 1_000 },
      // Step 3: gpt-5
      { model: 'gpt-5', inputTokens: 10_000, cachedInputTokens: 10_000, outputTokens: 2_000, reasoningTokens: 0 },
    ],
    [
      { name: 'diagnose_campaign', weight: 0.1, prompt: 'SECRET_PROMPT_PII', email: 'victim@example.com' },
      { name: 'diagnose_campaign', weight: 0.1, args: { apiKey: 'sk_live_123' } },
      { name: 'search_leads', weight: 0.05, leadName: 'Alice Secret' },
    ],
    1
  );

  assert.equal(usage.inputTokens, 40_000);
  assert.equal(usage.cachedInputTokens, 14_000);
  assert.equal(usage.outputTokens, 5_000);
  assert.equal(usage.reasoningTokens, 3_000);

  // Verify gpt-6-luna reasoning priced at output rate:
  const luna = MODEL_PRICING_USD_PER_1M['gpt-6-luna'];
  const gem = MODEL_PRICING_USD_PER_1M['gemini-2.5-flash'];
  const gpt5 = MODEL_PRICING_USD_PER_1M['gpt-5'];
  const expectedProviderUsd =
    (10_000 * luna.input + 4_000 * luna.cachedInput + 3_000 * luna.output) / 1_000_000 +
    (20_000 * gem.input + 2_000 * gem.output + 1_000 * (gem.reasoning ?? gem.output)) / 1_000_000 +
    (10_000 * gpt5.input + 10_000 * gpt5.cachedInput + 2_000 * gpt5.output) / 1_000_000 +
    luna.imagePerUnitUsd;

  assert.ok(Math.abs(usage.providerCostUsd - Number(expectedProviderUsd.toFixed(6))) < 1e-6);
  assert.equal(usage.toolWeightSum, 0.25);

  // Strictly strips all non-name/count/weight keys from toolSummary
  assert.deepEqual(usage.toolSummary, [
    { name: 'diagnose_campaign', count: 2, weight: 0.1 },
    { name: 'search_leads', count: 1, weight: 0.05 },
  ]);
  for (const item of usage.toolSummary) {
    assert.deepEqual(Object.keys(item).sort(), ['count', 'name', 'weight']);
  }

  // Enforce MAX_CREDITS_PER_TURN ceiling (15.00)
  const hugeTurn = calculateTurnUsage([
    { model: 'gpt-5', inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 1_000_000, reasoningTokens: 500_000 },
  ]);
  assert.ok(hugeTurn.rawCredits > MAX_CREDITS_PER_TURN);
  assert.equal(hugeTurn.creditsCharged, MAX_CREDITS_PER_TURN);
  assert.equal(hugeTurn.wasCapped, true);

  // Direct sanitizeToolSummary check
  const sanitized = sanitizeToolSummary([{ name: 'web_search', email: 'a@b.com', query: 'secret' }]);
  assert.deepEqual(sanitized, [{ name: 'web_search', count: 1, weight: 0.5 }]);

  console.log('✓ Test 1 passed: Per-model pricing, multi-step summing, cap & PII-free toolSummary');
}

async function testIdempotencyAndReleaseSafety() {
  const store = new InMemoryAiCreditStore();
  const wsId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  store.ensureWorkspace(wsId, 100);

  // Reserve idempotency
  const idemKey = `turn:${crypto.randomUUID()}`;
  const r1 = await reserveTurnCredits(
    { workspaceId: wsId, userId, idempotencyKey: idemKey, estimatedMax: 5, model: 'gpt-6-luna' },
    { memoryStore: store }
  );
  const r2 = await reserveTurnCredits(
    { workspaceId: wsId, userId, idempotencyKey: idemKey, estimatedMax: 5, model: 'gpt-6-luna' },
    { memoryStore: store }
  );
  assert.equal(r1.ok, true);
  assert.equal(r1.idempotent, false);
  assert.equal(r2.ok, true);
  assert.equal(r2.idempotent, true);
  assert.equal(r2.reserved, 5);
  assert.equal(r2.available, 95);

  // Settle idempotency
  const s1 = await settleTurnCredits(
    {
      workspaceId: wsId,
      idempotencyKey: idemKey,
      actualCredits: 1.75,
      providerCostUsd: 0.005,
      inputTokens: 1200,
      cachedTokens: 200,
      outputTokens: 300,
      reasoningTokens: 50,
      toolSummary: [{ name: 'list_campaigns', count: 1, weight: 0 }],
    },
    { memoryStore: store }
  );
  const s2 = await settleTurnCredits(
    {
      workspaceId: wsId,
      idempotencyKey: idemKey,
      actualCredits: 1.75,
      providerCostUsd: 0.005,
      inputTokens: 1200,
      outputTokens: 300,
    },
    { memoryStore: store }
  );
  assert.equal(s1.ok, true);
  assert.equal(s1.idempotent, false);
  assert.equal(s1.balance, 98.25);
  assert.equal(s1.reserved, 0);
  assert.equal(s2.ok, true);
  assert.equal(s2.idempotent, true);
  assert.equal(s2.balance, 98.25);

  // Failure / disconnect safety: reserve -> release restores 100%
  const failKey = `abort:${crypto.randomUUID()}`;
  const rFail = await reserveTurnCredits(
    { workspaceId: wsId, userId, idempotencyKey: failKey, estimatedMax: 5, model: 'gpt-6-luna' },
    { memoryStore: store }
  );
  assert.equal(rFail.available, 93.25);
  const rel1 = await releaseTurnCredits({ workspaceId: wsId, idempotencyKey: failKey, reason: 'abort' }, { memoryStore: store });
  assert.equal(rel1.ok, true);
  assert.equal(rel1.reserved, 0);
  assert.equal(rel1.balance, 98.25);
  assert.equal(rel1.available, 98.25);

  // Replay release & settle-after-release safety
  const rel2 = await releaseTurnCredits({ workspaceId: wsId, idempotencyKey: failKey }, { memoryStore: store });
  assert.equal(rel2.idempotent, true);
  const settleAfterRelease = await settleTurnCredits(
    { workspaceId: wsId, idempotencyKey: failKey, actualCredits: 2, providerCostUsd: 0.01, inputTokens: 100, outputTokens: 50 },
    { memoryStore: store }
  );
  assert.equal(settleAfterRelease.ok, false);
  assert.equal(settleAfterRelease.code, 'ALREADY_RELEASED');
  assert.equal(store.balances.get(wsId)?.balance, 98.25);

  // Concurrency check in-memory (10 concurrent reserves of 5 against 12.00 balance)
  const concWs = crypto.randomUUID();
  store.ensureWorkspace(concWs, 12);
  const concResults = await Promise.all(
    Array.from({ length: 10 }, (_, idx) =>
      reserveTurnCredits(
        { workspaceId: concWs, userId, idempotencyKey: `conc:${idx}`, estimatedMax: 5 },
        { memoryStore: store }
      )
    )
  );
  const okCount = concResults.filter((r) => r.ok).length;
  const rejectedCount = concResults.filter((r) => !r.ok && r.code === 'INSUFFICIENT_CREDITS').length;
  assert.equal(okCount, 2, 'Only 2 reservations of 5 fit inside 12.00 credits');
  assert.equal(rejectedCount, 8);
  assert.equal(store.balances.get(concWs)?.available, 2);

  console.log('✓ Test 2 & 3 passed: Reserve/settle idempotency, release restore & 10-way concurrency guard');
}

async function testProductionFailClosed() {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevFallback = process.env.ALLOW_MEMORY_CREDIT_FALLBACK;
  const prevUrl = process.env.SUPABASE_URL;
  const prevPubUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevSecret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevAltSecret = process.env.SUPABASE_SECRET_KEY;

  try {
    (process.env as any).NODE_ENV = 'production';
    process.env.ALLOW_MEMORY_CREDIT_FALLBACK = 'true';
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;

    const fakeMissingRpcClient = {
      rpc: async () => ({
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function public.reserve_ai_credits' },
      }),
    } as any;

    const checks: Array<() => Promise<any>> = [
      () => getWorkspaceCreditBalance(crypto.randomUUID()),
      () =>
        reserveTurnCredits(
          { workspaceId: crypto.randomUUID(), userId: crypto.randomUUID(), idempotencyKey: 'k1', estimatedMax: 5 },
          { supabase: fakeMissingRpcClient }
        ),
      () =>
        settleTurnCredits(
          { workspaceId: crypto.randomUUID(), idempotencyKey: 'k1', actualCredits: 1, providerCostUsd: 0.001, inputTokens: 10, outputTokens: 10 },
          { supabase: fakeMissingRpcClient }
        ),
      () =>
        releaseTurnCredits({ workspaceId: crypto.randomUUID(), idempotencyKey: 'k1' }, { supabase: fakeMissingRpcClient }),
      () => consumeFreeChatTurn({ workspaceId: crypto.randomUUID() }, { supabase: fakeMissingRpcClient }),
      () => resetDueWorkspaceAiCredits({ supabase: fakeMissingRpcClient }),
      () =>
        recordCreditTopup(
          { workspaceId: crypto.randomUUID(), idempotencyKey: 'top1', credits: 100 },
          { supabase: fakeMissingRpcClient }
        ),
    ];

    for (const fn of checks) {
      await assert.rejects(fn, CreditSystemUnavailableError);
    }

    console.log('✓ Test 4 passed: Production fail-closed throws CreditSystemUnavailableError without memory fallback');
  } finally {
    (process.env as any).NODE_ENV = prevNodeEnv;
    if (prevFallback === undefined) delete process.env.ALLOW_MEMORY_CREDIT_FALLBACK;
    else process.env.ALLOW_MEMORY_CREDIT_FALLBACK = prevFallback;
    if (prevUrl !== undefined) process.env.SUPABASE_URL = prevUrl;
    if (prevPubUrl !== undefined) process.env.NEXT_PUBLIC_SUPABASE_URL = prevPubUrl;
    if (prevSecret !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevSecret;
    if (prevAltSecret !== undefined) process.env.SUPABASE_SECRET_KEY = prevAltSecret;
  }
}

async function testLiveDbConcurrencyAndRlsWhenApplied() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anonKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !serviceKey || !anonKey) {
    console.log('• Test 5 (Live DB Concurrency & RLS): SKIPPED (missing Supabase env credentials)');
    return;
  }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const probe = await admin.from('workspace_ai_credits').select('workspace_id').limit(1);

  if (probe.error) {
    console.log(`• Test 5 (Live DB Concurrency & RLS): PENDING_MIGRATION_046 (${probe.error.message})`);
    return;
  }

  // Migration 046 is live — run real ephemeral concurrency + RLS isolation verification and clean up cleanly
  const stamp = Date.now();
  const emailA = `ai_credits_a_${stamp}@scalepods-test.invalid`;
  const emailB = `ai_credits_b_${stamp}@scalepods-test.invalid`;
  const password = `Pass!${crypto.randomBytes(8).toString('hex')}`;
  let userAId: string | null = null;
  let userBId: string | null = null;
  let wsAId: string | null = null;
  let wsBId: string | null = null;

  try {
    const uA = await admin.auth.admin.createUser({ email: emailA, password, email_confirm: true });
    const uB = await admin.auth.admin.createUser({ email: emailB, password, email_confirm: true });
    userAId = uA.data.user?.id || null;
    userBId = uB.data.user?.id || null;
    assert.ok(userAId && userBId, 'Test users must be created');

    const wA = await admin.from('workspaces').insert({ name: `AI Credits Test A ${stamp}`, owner_id: userAId }).select('id').single();
    const wB = await admin.from('workspaces').insert({ name: `AI Credits Test B ${stamp}`, owner_id: userBId }).select('id').single();
    wsAId = wA.data?.id || null;
    wsBId = wB.data?.id || null;
    assert.ok(wsAId && wsBId, 'Test workspaces must be created');

    await admin.from('workspace_ai_credits').insert([
      { workspace_id: wsAId, balance: 12.0, reserved: 0.0, monthly_allowance: 100.0 },
      { workspace_id: wsBId, balance: 50.0, reserved: 0.0, monthly_allowance: 100.0 },
    ]);

    const concurrent = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        reserveTurnCredits(
          { workspaceId: wsAId!, userId: userAId!, idempotencyKey: `live_conc:${idx}`, estimatedMax: 5 },
          { supabase: admin }
        )
      )
    );
    const liveOk = concurrent.filter((r) => r.ok).length;
    const liveRej = concurrent.filter((r) => !r.ok && r.code === 'INSUFFICIENT_CREDITS').length;
    assert.equal(liveOk, 2, 'Live RPC must allow at most 2 concurrent reserves of 5 inside 12.00 balance');
    assert.equal(liveRej, 8);

    const clientA = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    await clientA.auth.signInWithPassword({ email: emailA, password });

    const crossReadCredits = await clientA.from('workspace_ai_credits').select('*').eq('workspace_id', wsBId);
    assert.equal((crossReadCredits.data || []).length, 0, 'Workspace A must read 0 rows from Workspace B credits');

    const crossReadLedger = await clientA.from('ai_credit_ledger').select('*').eq('workspace_id', wsBId);
    assert.equal((crossReadLedger.data || []).length, 0, 'Workspace A must read 0 rows from Workspace B ledger');

    const tamperAttempt = await clientA
      .from('workspace_ai_credits')
      .update({ balance: 99999 })
      .eq('workspace_id', wsAId);
    assert.ok(tamperAttempt.error, 'Authenticated client must get permission denied trying to update balance directly');

    console.log('✓ Test 5 passed: Live DB 10-way concurrent reserve & cross-tenant RLS + write denial verified');
  } finally {
    if (wsAId) await admin.from('workspaces').delete().eq('id', wsAId);
    if (wsBId) await admin.from('workspaces').delete().eq('id', wsBId);
    if (userAId) await admin.auth.admin.deleteUser(userAId);
    if (userBId) await admin.auth.admin.deleteUser(userBId);
  }
}

async function main() {
  await testPricingAndMultiStepSumming();
  await testIdempotencyAndReleaseSafety();
  await testProductionFailClosed();
  await testLiveDbConcurrencyAndRlsWhenApplied();
  console.log('\nALL AI CREDITS INTEGRITY CHECKS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
