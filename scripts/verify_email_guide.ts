import assert from 'node:assert/strict';
import { BUNDLED_HELP_ARTICLES } from '../lib/ai/kb/articles';
import { EMAIL_GUIDE_STEPS, countCompletedEmailSteps } from '../lib/email/guide/steps';
import {
  clearEmailSetupStatusCache,
  getEmailSetupStatus,
} from '../lib/email/guide/setup-status';
import type { EmailGuideState, EmailSetupStatus } from '../lib/email/guide/types';
import { applyEmailGuidePatch } from '../app/api/email/guide/route';

const VALID_EMAIL_TABS = new Set([
  'fleet',
  'leads',
  'campaigns',
  'reports',
  'unibox',
  'agents',
]);

function makeEmptyStatus(): EmailSetupStatus {
  return {
    inboxes: { total: 0, active: 0, needsAttention: 0, dnsHealthyCount: 0 },
    trackingDomains: { total: 0, verified: 0 },
    leads: { total: 0, inCampaigns: 0 },
    campaigns: { total: 0, withSteps: 0, active: 0 },
    messaging: { outboundSent: 0, inboundReplies: 0 },
    aiAgents: { configured: 0 },
    manualFlags: { dnsVerified: false, uniboxReviewed: false },
    checkedAt: new Date().toISOString(),
  };
}

async function run() {
  // 1. Validate all 6 EMAIL_GUIDE_STEPS target tabs & KB article slugs
  assert.equal(EMAIL_GUIDE_STEPS.length, 6, 'Expected exactly 6 Email guide steps');
  const kbSlugs = new Set(BUNDLED_HELP_ARTICLES.map((a) => a.slug));

  for (const step of EMAIL_GUIDE_STEPS) {
    assert.ok(
      VALID_EMAIL_TABS.has(step.targetTab),
      `Step ${step.id} has invalid targetTab: ${step.targetTab}`
    );
    assert.ok(step.kbArticleSlugs.length > 0, `Step ${step.id} must link >= 1 KB article`);
    for (const slug of step.kbArticleSlugs) {
      assert.ok(kbSlugs.has(slug), `Step ${step.id} references unknown KB slug: ${slug}`);
    }
  }
  console.log('✓ Test 1 passed: All 6 steps have valid EmailApp tabs and verified KB slugs.');

  // 2. Step completion logic across empty, partial, manual flags, and full workspace
  const empty = makeEmptyStatus();
  assert.equal(countCompletedEmailSteps(empty), 0, 'Empty workspace should have 0/6');

  const partial: EmailSetupStatus = {
    ...makeEmptyStatus(),
    inboxes: { total: 1, active: 1, needsAttention: 0, dnsHealthyCount: 0 },
    leads: { total: 12, inCampaigns: 0 },
    manualFlags: { dnsVerified: true, uniboxReviewed: false },
  };
  assert.equal(
    countCompletedEmailSteps(partial),
    3,
    'Partial workspace (inbox + dnsVerified + leads) should have 3/6'
  );

  const manualUnibox: EmailSetupStatus = {
    ...partial,
    manualFlags: { dnsVerified: true, uniboxReviewed: true },
  };
  assert.equal(
    countCompletedEmailSteps(manualUnibox),
    4,
    'Manual uniboxReviewed flag should complete step 6 (4/6)'
  );

  const full: EmailSetupStatus = {
    inboxes: { total: 2, active: 2, needsAttention: 0, dnsHealthyCount: 1 },
    trackingDomains: { total: 1, verified: 1 },
    leads: { total: 50, inCampaigns: 20 },
    campaigns: { total: 1, withSteps: 1, active: 1 },
    messaging: { outboundSent: 15, inboundReplies: 2 },
    aiAgents: { configured: 1 },
    manualFlags: { dnsVerified: false, uniboxReviewed: false },
    checkedAt: new Date().toISOString(),
  };
  assert.equal(countCompletedEmailSteps(full), 6, 'Live workspace should have 6/6');
  console.log('✓ Test 2 passed: Completion logic verified (0/6, partial, manual flags, 6/6).');

  // 3. Guide state PATCH validation (reopen/replay allowed, invalid rejected)
  const completedState: EmailGuideState = {
    status: 'completed',
    stepId: 'unibox-ai',
    visitedStepIds: ['connect-inbox', 'unibox-ai'],
    updatedAt: new Date(0).toISOString(),
  };
  const reopened = applyEmailGuidePatch(completedState, {
    status: 'active',
    stepId: 'connect-inbox',
  });
  assert.equal(reopened.ok, true);
  assert.equal(reopened.nextState?.status, 'active');
  assert.equal(reopened.nextState?.stepId, 'connect-inbox');

  const skippedState: EmailGuideState = {
    ...completedState,
    status: 'skipped',
  };
  const replayed = applyEmailGuidePatch(skippedState, { status: 'active' });
  assert.equal(replayed.ok, true);
  assert.equal(replayed.nextState?.status, 'active');

  const badStatus = applyEmailGuidePatch(completedState, { status: 'hacked' });
  assert.equal(badStatus.ok, false);

  const badStep = applyEmailGuidePatch(completedState, { stepId: 'nonexistent-step' });
  assert.equal(badStep.ok, false);
  console.log('✓ Test 3 passed: PATCH validation allows reopen/replay and rejects invalid inputs.');

  // 4. TTL cache deduplication & ?fresh=1 bypass
  clearEmailSetupStatusCache();
  let fetchCount = 0;
  const mockFetcher = async () => {
    fetchCount += 1;
    await new Promise((r) => setTimeout(r, 20));
    return makeEmptyStatus();
  };

  const wsId = 'ws-test-dedup-1';
  await Promise.all([
    getEmailSetupStatus(wsId, { fetcher: mockFetcher }),
    getEmailSetupStatus(wsId, { fetcher: mockFetcher }),
    getEmailSetupStatus(wsId, { fetcher: mockFetcher }),
  ]);
  assert.equal(fetchCount, 1, 'Concurrent calls should deduplicate to 1 fetch');

  await getEmailSetupStatus(wsId, { fetcher: mockFetcher });
  assert.equal(fetchCount, 1, 'Cached call within 4s TTL should reuse cached result');

  await getEmailSetupStatus(wsId, { fresh: true, fetcher: mockFetcher });
  assert.equal(fetchCount, 2, 'fresh=true must bypass 4s TTL cache');
  clearEmailSetupStatusCache();
  console.log('✓ Test 4 passed: 4s TTL cache deduplicates concurrent calls and bypasses on fresh=true.');
}

run().catch((err) => {
  console.error('verify_email_guide failed:', err);
  process.exit(1);
});
