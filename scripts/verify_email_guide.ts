import assert from 'node:assert/strict';
import { BUNDLED_HELP_ARTICLES } from '../lib/ai/kb/articles';
import {
  EMAIL_GUIDE_STEPS,
  countCompletedEmailSteps,
  linkifyInternalDashboardRoutes,
  getStepTasks,
  VERIFY_CREDITS_LABEL,
} from '../lib/email/guide/steps';
import { creditsPerUnit } from '../lib/credits/pricing';
import { readFileSync, readdirSync } from 'node:fs';

const guideAttrSources = readdirSync('components/email')
  .filter((f) => f.endsWith('.tsx'))
  .map((f) => readFileSync(`components/email/${f}`, 'utf8'));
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
    campaigns: { total: 0, withSteps: 0, withInboxes: 0, readyToLaunch: 0, active: 0 },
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
    const allTasks = [...step.tasks, ...(step.paths ?? []).flatMap((p) => p.tasks)];
    assert.ok(allTasks.length > 0, `Step ${step.id} must have tasks`);
    for (const t of allTasks) {
      assert.ok(!/next sub-step/i.test(t.text), 'No "Next Sub-Step" wording');
      if (t.target) {
        const found = guideAttrSources.some((src) => src.includes(`data-guide="${t.target}"`));
        assert.ok(found, `Step ${step.id} points at missing data-guide="${t.target}"`);
      }
    }
    for (const link of (step.paths ?? []).flatMap((p) => p.links ?? [])) {
      assert.ok(link.href.startsWith('https://') && link.external, `Path link "${link.label}" must be external https`);
    }
    if (step.resourceLinks) {
      for (const link of step.resourceLinks) {
        if (link.href.startsWith('https://')) {
          assert.equal(
            link.external,
            true,
            `External resourceLink "${link.label}" must set external: true`
          );
        } else {
          assert.ok(
            link.href.startsWith('/dashboard/'),
            `Internal resourceLink "${link.label}" must start with /dashboard/`
          );
        }
      }
    }
  }
  const linkified = linkifyInternalDashboardRoutes(
    'Open **Email Accounts** (`/dashboard/email?tab=fleet`) or `/dashboard/email?tab=campaigns`.'
  );
  assert.ok(
    !linkified.includes('(`/dashboard/email?tab=fleet`)') &&
      linkified.includes('[Open Email Accounts](/dashboard/email?tab=fleet)') &&
      linkified.includes('[Open Campaigns](/dashboard/email?tab=campaigns)'),
    `Expected linkified markdown links, got: ${linkified}`
  );
  const campaignStep = EMAIL_GUIDE_STEPS.find((s) => s.id === 'create-campaign');
  assert.ok(
    campaignStep && campaignStep.tasks.filter((t) => t.target).length >= 3,
    'Step 4 (create-campaign) must point at >= 3 places on the page'
  );
  const connect = EMAIL_GUIDE_STEPS[0];
  assert.equal(connect.paths?.[0].id, 'google', 'Gmail / Google Workspace is the first choice');
  assert.ok(
    !connect.paths![0].tasks.some((t) => /smtp|imap/i.test(t.text)),
    'Gmail path must not send people through SMTP / IMAP setup'
  );
  assert.deepEqual(getStepTasks(connect, 'other'), connect.paths!.find((p) => p.id === 'other')!.tasks);
  assert.deepEqual(getStepTasks(connect, 'nope'), connect.paths![0].tasks, 'unknown choice falls back to first path');
  const allText = JSON.stringify(EMAIL_GUIDE_STEPS.map((st) => [st.title, st.subtitle, st.tasks, st.paths, st.proTip]));
  assert.ok(!/tracking domain|cname/i.test(allText), 'Custom tracking domains are off, so the guide must not ask for one');
  assert.ok(allText.includes(`${VERIFY_CREDITS_LABEL} credits per email`), 'Verification price comes from the credit table');
  assert.equal(VERIFY_CREDITS_LABEL, String(+creditsPerUnit('reoon_verify').toFixed(2)), 'label matches credit table');
  console.log('✓ Test 1 passed: All 6 steps have valid EmailApp tabs, verified KB slugs, and tasks that point at real page elements.');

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

  // Campaign draft with steps but 0 inboxes must NOT complete Step 4
  const draftNoInbox: EmailSetupStatus = {
    ...partial,
    campaigns: { total: 1, withSteps: 1, withInboxes: 0, readyToLaunch: 0, active: 0 },
  };
  assert.equal(
    countCompletedEmailSteps(draftNoInbox),
    3,
    'Campaign with 0 inboxes must NOT complete Step 4'
  );

  // Default AI agent config or uniboxReviewed before launch must NOT complete Step 6
  const unlaunchedWithAgent: EmailSetupStatus = {
    ...partial,
    campaigns: { total: 1, withSteps: 1, withInboxes: 1, readyToLaunch: 1, active: 0 },
    aiAgents: { configured: 1 },
    manualFlags: { dnsVerified: true, uniboxReviewed: true },
  };
  assert.equal(
    countCompletedEmailSteps(unlaunchedWithAgent),
    4,
    'Step 6 must stay incomplete until a campaign is active or outbound email sent'
  );

  // Once campaign is launched + reviewed, Step 6 completes (Step 4 + Step 5 + Step 6 = 6/6)
  const launchedAndReviewed: EmailSetupStatus = {
    ...unlaunchedWithAgent,
    campaigns: { total: 1, withSteps: 1, withInboxes: 1, readyToLaunch: 1, active: 1 },
  };
  assert.equal(
    countCompletedEmailSteps(launchedAndReviewed),
    6,
    'Step 6 should complete once launched and reviewed'
  );

  const full: EmailSetupStatus = {
    inboxes: { total: 2, active: 2, needsAttention: 0, dnsHealthyCount: 1 },
    trackingDomains: { total: 1, verified: 1 },
    leads: { total: 50, inCampaigns: 20 },
    campaigns: { total: 1, withSteps: 1, withInboxes: 1, readyToLaunch: 1, active: 1 },
    messaging: { outboundSent: 15, inboundReplies: 2 },
    aiAgents: { configured: 1 },
    manualFlags: { dnsVerified: false, uniboxReviewed: false },
    checkedAt: new Date().toISOString(),
  };
  assert.equal(countCompletedEmailSteps(full), 6, 'Live workspace should have 6/6');
  console.log('✓ Test 2 passed: Completion logic verified (0/6, no-inbox block, pre-launch Step 6 block, 6/6).');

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
