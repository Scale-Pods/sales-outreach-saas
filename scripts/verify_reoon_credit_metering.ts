import assert from 'node:assert/strict';
import { InMemoryAiCreditStore } from '../lib/ai/core/credits';
import { USD_PER_CREDIT } from '../lib/ai/core/pricing';
import {
  CREDIT_UNIT_USD,
  UNIFIED_CREDIT_RATES,
  calculateReoonVerificationCredits,
} from '../lib/credits/pricing';
import {
  UnifiedInsufficientCreditsError,
  executeReoonBatchWithCredits,
  partitionLeadsByVerificationCache,
} from '../lib/email/reoon-metering';

async function run() {
  // 1. Unified pricing constants ($0.01 = 1 cr)
  assert.equal(CREDIT_UNIT_USD, 0.01);
  assert.equal(USD_PER_CREDIT, 0.01);
  assert.equal(UNIFIED_CREDIT_RATES.kb_help, 0);
  assert.equal(UNIFIED_CREDIT_RATES.reply_triage_gemini1, 0.25);
  assert.equal(UNIFIED_CREDIT_RATES.ai_copilot_haiku55, 1);
  assert.equal(UNIFIED_CREDIT_RATES.ai_copilot_luna6, 3);
  assert.equal(UNIFIED_CREDIT_RATES.reoon_verify, 0.5);

  const calc = calculateReoonVerificationCredits(10);
  assert.equal(calc.creditsRequired, 5);
  assert.equal(calc.estimatedProviderCostUsd, 0.0119);
  console.log('✓ Test 1 passed: Unified pricing constants & Reoon calculation verified.');

  // 2. 30-day workspace cache filter (0 cr for recently verified emails)
  const nowMs = Date.UTC(2026, 11, 10, 12, 0, 0);
  const tenDaysAgo = new Date(nowMs - 10 * 86_400_000).toISOString();
  const fortyDaysAgo = new Date(nowMs - 40 * 86_400_000).toISOString();

  const partitioned = partitionLeadsByVerificationCache(
    [
      { id: '1', email: 'cached@acme.com', verification_status: 'safe', verified_at: tenDaysAgo },
      { id: '2', email: 'stale@acme.com', verification_status: 'safe', verified_at: fortyDaysAgo },
      { id: '3', email: 'unknown@acme.com', verification_status: 'unknown', verified_at: tenDaysAgo },
      { id: '4', email: 'fresh@acme.com', verification_status: 'unverified', verified_at: null },
    ],
    nowMs
  );
  assert.equal(partitioned.cached.length, 1);
  assert.equal(partitioned.cached[0].id, '1');
  assert.equal(partitioned.uniqueUncachedEmails.length, 3);
  console.log('✓ Test 2 passed: 30-day workspace cache filter excludes recent conclusive leads.');

  // 3. Pre-flight 402 rejection when balance is insufficient (zero Reoon API calls)
  const lowStore = new InMemoryAiCreditStore();
  lowStore.ensureWorkspace('ws-low', 2); // 2.0 credits available, 5.0 needed for 10 emails
  let reoonCalls = 0;

  await assert.rejects(
    async () => {
      await executeReoonBatchWithCredits({
        workspaceId: 'ws-low',
        userId: 'user-1',
        leads: Array.from({ length: 10 }, (_, i) => ({
          id: `l-${i}`,
          email: `lead${i}@example.com`,
          verification_status: 'unverified',
        })),
        verifyEmail: async (email) => {
          reoonCalls += 1;
          return { email, status: 'safe', raw: {} };
        },
        creditOpts: { memoryStore: lowStore },
      });
    },
    (err: unknown) =>
      err instanceof UnifiedInsufficientCreditsError &&
      err.status === 402 &&
      err.requiredCredits === 5 &&
      err.availableCredits === 2
  );
  assert.equal(reoonCalls, 0, 'Zero Reoon calls must occur on 402 pre-flight failure');
  console.log('✓ Test 3 passed: Pre-flight 402 rejects insufficient balance with zero API calls.');

  // 4. Mixed batch settlement: 10 uncached = 5.0 cr reserved -> 8 conclusive + 2 unknown -> 1.0 cr refunded, net 4.0 cr charged
  const store = new InMemoryAiCreditStore();
  store.ensureWorkspace('ws-batch', 20); // 20.0 credits

  const batchResult = await executeReoonBatchWithCredits({
    workspaceId: 'ws-batch',
    userId: 'user-1',
    idempotencyKey: 'reoon_test_batch_1',
    leads: Array.from({ length: 10 }, (_, i) => ({
      id: `b-${i}`,
      email: `prospect${i}@example.com`,
      verification_status: 'unverified',
    })),
    verifyEmail: async (email) => ({
      email,
      status: email.startsWith('prospect8') || email.startsWith('prospect9') ? 'unknown' : 'safe',
      raw: {},
    }),
    creditOpts: { memoryStore: store },
  });

  assert.equal(batchResult.summary.verifiedCount, 8);
  assert.equal(batchResult.summary.unknownRefundedCount, 2);
  assert.equal(batchResult.summary.creditsCharged, 4);
  assert.equal(batchResult.summary.remainingCredits, 16);
  console.log('✓ Test 4 passed: Mixed batch settled 4.0 cr for 8 conclusive and refunded 1.0 cr for 2 unknown.');
}

run().catch((err) => {
  console.error('verify_reoon_credit_metering failed:', err);
  process.exit(1);
});
