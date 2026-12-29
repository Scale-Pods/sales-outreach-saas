import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { InMemoryAiCreditStore } from '../lib/ai/core/credits';
import {
  getAllowedToolsForTier,
  getDynamicKbCategories,
  getDynamicNavAllowlist,
  getRegisteredPlugins,
  registerAgentPlugin,
  unregisterAgentPlugin,
  validateNavRouteForRole,
  type AgentDomainPlugin,
} from '../lib/ai/core/registry';
import { classifyIntentTier } from '../lib/ai/core/classifier';
import { runUnifiedAiTurn, type UnifiedSseEvent } from '../lib/ai/core/router';
import { BUNDLED_HELP_ARTICLES } from '../lib/ai/kb/articles';
import { VOICE_HELP_ARTICLES } from '../lib/ai/kb/voice-articles';
import { WHATSAPP_HELP_ARTICLES } from '../lib/ai/kb/whatsapp-articles';
import {
  getHelpArticleBySlug,
  mergeBundledAndDbArticles,
  searchHelpCenterKb,
} from '../lib/ai/kb/search';
import { initAgentPlugins } from '../lib/ai/plugins';

async function main() {
  initAgentPlugins();

  // -------------------------------------------------------------------------
  // 1. Core Decoupling Static Audit (lib/ai/core/* must NEVER import plugins/kb)
  // -------------------------------------------------------------------------
  const coreDir = path.resolve(__dirname, '../lib/ai/core');
  for (const file of fs.readdirSync(coreDir)) {
    if (!file.endsWith('.ts')) continue;
    const src = fs.readFileSync(path.join(coreDir, file), 'utf8');
    assert.ok(
      !/(?:from|import|require)\s*\(?['"][^'"]*(?:ai\/plugins|\.\.\/plugins|ai\/kb|\.\.\/kb)/m.test(src),
      `Core file ${file} must remain strictly decoupled from concrete plugins and KB`
    );
  }
  console.log('✓ Test 0 passed: lib/ai/core/* has zero concrete plugin/KB imports');

  // -------------------------------------------------------------------------
  // 2. Labeled Intent Classifier Eval Set (24 prompts)
  // -------------------------------------------------------------------------
  const classifierCases: Array<{
    name: string;
    input: Parameters<typeof classifyIntentTier>[0];
    expected: 'free_chat' | 'metered_agent';
  }> = [
    { name: 'greeting hi', input: { message: 'hi' }, expected: 'free_chat' },
    { name: 'greeting hello', input: { message: 'Hello!' }, expected: 'free_chat' },
    { name: 'greeting thanks', input: { message: 'thanks' }, expected: 'free_chat' },
    { name: 'vapi setup guide', input: { message: 'how to setup vapi in your app' }, expected: 'free_chat' },
    { name: 'where daily limits', input: { message: 'where can I set daily send limits?' }, expected: 'free_chat' },
    // something not working is checked against their own setup, so it is metered
    { name: 'not received troubleshooting', input: { message: "didn't receive email not in spam" }, expected: 'metered_agent' },
    { name: 'gmail delivery why', input: { message: "why didn't an email arrive in gmail" }, expected: 'metered_agent' },
    { name: 'what is list-unsubscribe', input: { message: 'what is list-unsubscribe' }, expected: 'free_chat' },
    { name: 'nav bounce analytics', input: { message: 'take me to bounce analytics' }, expected: 'free_chat' },
    { name: 'where are settings', input: { message: 'where are settings' }, expected: 'free_chat' },
    { name: 'how do credits work', input: { message: 'how do ai credits work' }, expected: 'free_chat' },
    { name: 'how to pause howto', input: { message: 'how do i pause a campaign?' }, expected: 'free_chat' },
    { name: 'check connected accounts', input: { message: 'check my connected email accounts' }, expected: 'metered_agent' },
    { name: 'write 3-step sequence', input: { message: 'write a 3-step cold sequence' }, expected: 'metered_agent' },
    { name: 'pause campaign', input: { message: 'pause campaign Test' }, expected: 'metered_agent' },
    { name: 'audit campaign', input: { message: 'audit my campaign Alpha' }, expected: 'metered_agent' },
    { name: 'summarize unibox', input: { message: 'summarize my unibox' }, expected: 'metered_agent' },
    { name: 'why did my campaign bounce', input: { message: 'why did my campaign Test bounce?' }, expected: 'metered_agent' },
    { name: 'diagnose campaign', input: { message: 'diagnose campaign Q4' }, expected: 'metered_agent' },
    { name: 'show leads', input: { message: 'show me my leads' }, expected: 'metered_agent' },
    { name: 'update window', input: { message: 'update send_window_end to 18:30' }, expected: 'metered_agent' },
    { name: 'create 4-step sequence', input: { message: 'create a 4-step sequence for SaaS CTOs' }, expected: 'metered_agent' },
    {
      name: 'image attachment forces metered',
      input: { message: 'hi look at this', attachments: [{ kind: 'image' }] },
      expected: 'metered_agent',
    },
    {
      name: 'confirmMetered forces metered',
      input: { message: "didn't receive email not in spam", confirmMetered: true },
      expected: 'metered_agent',
    },
  ];

  for (const tc of classifierCases) {
    const got = classifyIntentTier(tc.input);
    assert.equal(
      got.tier,
      tc.expected,
      `Classifier mismatch for "${tc.name}": expected ${tc.expected}, got ${got.tier} (${got.reason})`
    );
  }
  console.log(`✓ Test 1 passed: Labeled classifier eval set (${classifierCases.length}/${classifierCases.length} exact matches)`);

  // -------------------------------------------------------------------------
  // 3. Server-Side Free Tier Tool Whitelist Enforcement Proof
  // -------------------------------------------------------------------------
  const expectedFreeTools = [
    'create_support_ticket',
    'get_voice_costs',
    'get_voice_setup_status',
    'navigate_in_app',
    'search_help_center',
  ];
  const freeToolObjects = getAllowedToolsForTier('free', 'owner');
  assert.ok(freeToolObjects.every((t) => t.tier === 'free'), 'Free tier whitelist must only allow free tools');
  const freeToolNames = freeToolObjects.map((t) => t.name).sort();
  assert.deepEqual(freeToolNames, expectedFreeTools);

  const store = new InMemoryAiCreditStore();
  store.ensureWorkspace('ws_free_test', 100);
  const emittedEvents: UnifiedSseEvent[] = [];
  let modelRound = 0;

  const freeTurnRes = await runUnifiedAiTurn({
    workspaceId: 'ws_free_test',
    userId: 'user_free_1',
    userRole: 'owner',
    message: 'how does slow ramp work?',
    creditOptions: { memoryStore: store },
    onEvent: (ev) => emittedEvents.push(ev),
    runModelStep: async ({ tools }) => {
      // Assert model NEVER receives metered tool schemas in free_chat
      const receivedNames = tools.map((t) => t.function.name);
      assert.deepEqual(receivedNames.sort(), expectedFreeTools);
      modelRound++;
      if (modelRound === 1) {
        // Simulated hallucinated / prompt-injected attempt to run metered tools in free tier
        return {
          text: '',
          toolCalls: [
            { id: 'call_blocked_1', name: 'list_campaigns', argumentsJson: '{}' },
            { id: 'call_blocked_2', name: 'propose_set_campaign_status', argumentsJson: '{"status":"paused"}' },
          ],
          modelUsed: 'gpt-6-luna',
          provider: 'openai',
          fallbackUsed: false,
          usage: { prompt: 120, completion: 30, total: 150 },
        };
      }
      return {
        text: JSON.stringify({
          content: 'Slow Ramp starts at 2 emails/day and scales over 14 days.',
          next_steps: ['Open Email Accounts', 'Run a live check'],
        }),
        toolCalls: [],
        modelUsed: 'gpt-6-luna',
        provider: 'openai',
        fallbackUsed: false,
        usage: { prompt: 180, completion: 40, total: 220 },
      };
    },
  });

  assert.equal(freeTurnRes.tier, 'free_chat');
  assert.deepEqual(freeTurnRes.blockedMeteredTools, ['list_campaigns', 'propose_set_campaign_status']);
  assert.equal(freeTurnRes.usage.creditsCharged, 0);
  assert.equal(store.ensureWorkspace('ws_free_test').balance, 100);
  assert.equal(store.ensureWorkspace('ws_free_test').reserved, 0);
  assert.ok(freeTurnRes.upgradeAction?.confirmMetered === true);
  assert.ok(emittedEvents.some((e) => e.type === 'step' && e.status === 'blocked'));
  console.log('✓ Test 2 passed: Server-side free_chat whitelist blocks metered tools with 0 credits deducted');

  // -------------------------------------------------------------------------
  // 4. KB Search, Synonym Expansion, Route Validation & DB Merge
  // -------------------------------------------------------------------------
  // 11 general articles plus every voice and WhatsApp article (both lists grow over time).
  assert.ok(VOICE_HELP_ARTICLES.length >= 27, 'Expected at least 27 voice Help Center articles');
  assert.equal(
    BUNDLED_HELP_ARTICLES.length,
    11 + VOICE_HELP_ARTICLES.length + WHATSAPP_HELP_ARTICLES.length,
    'Expected 11 general articles plus all voice and WhatsApp Help Center articles'
  );

  const vapiHits = await searchHelpCenterKb('how to setup vapi', { skipDb: true });
  assert.ok(vapiHits[0]?.slug.startsWith('voice-'), 'Vapi setup question must land on a voice article');

  const deliverabilityHits = await searchHelpCenterKb("didn't receive email not in spam", {
    skipDb: true,
    limit: 5,
  });
  const delivSlugs = deliverabilityHits.map((h) => h.slug);
  assert.ok(delivSlugs.includes('email-not-received-troubleshooting'));
  assert.ok(delivSlugs.includes('dns-spf-dkim-dmarc-deliverability'));

  // Every bundled article's app_route must be in dynamic nav allowlist for owner
  const ownerNavAllowlist = getDynamicNavAllowlist('owner');
  for (const art of BUNDLED_HELP_ARTICLES) {
    const check = validateNavRouteForRole(art.app_route, 'owner');
    assert.ok(
      check.allowed,
      `Article "${art.slug}" has invalid/unregistered app_route "${art.app_route}"`
    );
  }
  assert.ok(ownerNavAllowlist.length >= 15);

  // DB override & unpublished hiding
  const merged = mergeBundledAndDbArticles(BUNDLED_HELP_ARTICLES, [
    {
      slug: 'email-not-received-troubleshooting',
      title: 'Overridden DB Troubleshooting Title',
      category: 'deliverability',
      summary: 'Updated DB summary for troubleshooting',
      content_md: 'Updated DB Markdown troubleshooting instructions.',
      app_route: '/dashboard/email?tab=campaigns',
      tags: ['deliverability', 'db-override'],
      is_published: true,
    },
    {
      slug: 'db-only-custom-guide',
      title: 'Custom DB Guide',
      category: 'campaigns',
      summary: 'Custom published DB article',
      content_md: 'Published DB custom guide.',
      app_route: '/dashboard/email?tab=campaigns',
      tags: ['custom'],
      is_published: true,
    },
    {
      slug: 'secret-draft-article',
      title: 'Unpublished Draft Secret',
      category: 'deliverability',
      summary: 'Should never appear',
      content_md: 'Top secret draft',
      app_route: '/dashboard/email',
      tags: ['secret', 'draft'],
      is_published: false,
    },
  ]);

  const overridden = merged.find((a) => a.slug === 'email-not-received-troubleshooting');
  assert.equal(overridden?.title, 'Overridden DB Troubleshooting Title');
  assert.equal(overridden?.source, 'database');
  assert.ok(merged.some((a) => a.slug === 'db-only-custom-guide'));
  assert.ok(!merged.some((a) => a.slug === 'secret-draft-article'));

  const secretHits = await searchHelpCenterKb('secret draft article', {
    dbRowsOverride: [
      {
        slug: 'secret-draft-article',
        title: 'Unpublished Draft Secret',
        category: 'deliverability',
        summary: 'Should never appear',
        content_md: 'Top secret draft',
        is_published: false,
      },
    ],
  });
  assert.ok(!secretHits.some((a) => a.slug === 'secret-draft-article'));

  const fetchedMd = await getHelpArticleBySlug('dns-spf-dkim-dmarc-deliverability', { skipDb: true });
  // The custom tracking domain section was removed with that screen (hidden behind a flag), so check the DNS records it does cover.
  assert.ok(fetchedMd?.content_md.includes('SPF') && fetchedMd.content_md.includes('DKIM') && fetchedMd.content_md.includes('DMARC'));
  console.log('✓ Test 3 passed: KB synonym/BM25 ranking, route verification, DB override & draft isolation');

  // -------------------------------------------------------------------------
  // 5. Navigation Security & Role Enforcement
  // -------------------------------------------------------------------------
  const navTool = getAllowedToolsForTier('free', 'owner').find((t) => t.name === 'navigate_in_app')!;
  assert.ok(navTool);

  const validNav = await navTool.execute(
    { route: '/dashboard/email?tab=campaigns', label: 'Campaigns' },
    { workspaceId: 'ws1', userId: 'u1', userRole: 'member' }
  );
  assert.equal(validNav.ok, true);
  assert.equal(validNav.navAction?.route, '/dashboard/email?tab=campaigns');

  // Role-restricted route (/dashboard/email?tab=settings&section=team requires owner|admin)
  const memberRestricted = await navTool.execute(
    { route: '/dashboard/email?tab=settings&section=team', label: 'Team' },
    { workspaceId: 'ws1', userId: 'u1', userRole: 'member' }
  );
  assert.equal(memberRestricted.ok, false);
  const ownerAllowed = await navTool.execute(
    { route: '/dashboard/email?tab=settings&section=team', label: 'Team' },
    { workspaceId: 'ws1', userId: 'u1', userRole: 'owner' }
  );
  assert.equal(ownerAllowed.ok, true);

  const blockedNavPayloads = [
    'https://evil.com',
    '//evil.com',
    '/\\evil.com',
    '/dashboard/../admin',
    'javascript:alert(1)',
    '%2f%2fevil.com',
    '%2F..%2Fadmin',
    '/dashboard/unregistered/mock-route', // Not registered before mock plugin is added!
  ];
  for (const payload of blockedNavPayloads) {
    const res = await navTool.execute(
      { route: payload, label: 'Bad' },
      { workspaceId: 'ws1', userId: 'u1', userRole: 'owner' }
    );
    assert.equal(res.ok, false, `Expected navigation payload to be blocked: ${payload}`);
  }
  console.log('✓ Test 4 passed: Navigation allowlist, traversal/scheme blocking & role enforcement');

  // -------------------------------------------------------------------------
  // 6. Dynamic Plugin Extensibility, Multi-Step Token Summing & Abort Release
  // -------------------------------------------------------------------------
  const mockVoicePlugin: AgentDomainPlugin = {
    id: 'voice_mock_test',
    label: 'Voice AI Agents (Mock)',
    enabled: true,
    systemGuidance: 'Mock Voice AI plugin for extensibility testing.',
    kbCategories: ['voice_agents_mock_cat'],
    routes: [
      {
        route: '/dashboard/unregistered/mock-route',
        label: 'Mock Domain Studio',
        description: 'Configure mock assistants',
      },
    ],
    tools: [
      {
        name: 'list_voice_agents_mock',
        description: 'List voice assistants in mock workspace',
        parameters: { type: 'object', properties: {} },
        tier: 'metered',
        creditWeight: 0.1,
        stepLabelStart: 'Listing voice agents...',
        stepLabelDone: 'Listed voice agents',
        async execute() {
          return {
            ok: true,
            sources: [
              {
                type: 'workspace_data',
                title: 'Voice Assistants',
                subtitle: '/dashboard/voice/setup',
                url: '/dashboard/voice/setup',
              },
            ],
            data: { agents: [{ id: 'va_1', name: 'Outbound Closer' }] },
          };
        },
      },
    ],
  };

  registerAgentPlugin(mockVoicePlugin);
  try {
    assert.ok(getRegisteredPlugins('owner').some((p) => p.id === 'voice_mock_test'));
    assert.ok(getDynamicKbCategories('owner').includes('voice_agents_mock_cat'));
    assert.ok(validateNavRouteForRole('/dashboard/unregistered/mock-route', 'owner').allowed);
    assert.ok(getAllowedToolsForTier('metered', 'owner').some((t) => t.name === 'list_voice_agents_mock'));

    // Multi-step metered turn (Round 1 calls search_help_center + list_voice_agents_mock, Round 2 finalizes)
    const meteredStore = new InMemoryAiCreditStore();
    meteredStore.ensureWorkspace('ws_metered', 100);
    let mRound = 0;

    const meteredRes = await runUnifiedAiTurn({
      workspaceId: 'ws_metered',
      userId: 'u_m',
      userRole: 'owner',
      message: 'check my connected email accounts',
      idempotencyKey: 'idem_multistep_1',
      creditOptions: { memoryStore: meteredStore },
      runModelStep: async () => {
        mRound++;
        if (mRound === 1) {
          return {
            text: '',
            toolCalls: [
              { id: 'tc_1', name: 'search_help_center', argumentsJson: '{"query":"setup vapi"}' },
              { id: 'tc_2', name: 'list_voice_agents_mock', argumentsJson: '{}' },
            ],
            modelUsed: 'gpt-6-luna',
            provider: 'openai',
            fallbackUsed: false,
            usage: { prompt: 10000, cachedInput: 2000, completion: 500, reasoning: 0, total: 10500 },
          };
        }
        return {
          text: JSON.stringify({
            content: '1. Checked voice agents.\n2. Grounded with Help Center.',
            next_steps: ['Open Voice Agent Studio', 'Inspect Credentials'],
          }),
          toolCalls: [],
          modelUsed: 'gpt-6-luna',
          provider: 'openai',
          fallbackUsed: false,
          usage: { prompt: 8000, cachedInput: 4000, completion: 1000, reasoning: 0, total: 9000 },
        };
      },
    });

    assert.equal(meteredRes.tier, 'metered_agent');
    // OpenAI's prompt count includes the cached tokens; they are counted and priced once
    assert.equal(meteredRes.usage.tokens.input, 12000);
    assert.equal(meteredRes.usage.tokens.cachedInput, 6000);
    assert.equal(meteredRes.usage.tokens.output, 1500);
    assert.ok(meteredRes.usage.creditsCharged > 0);
    assert.ok(meteredRes.sources.some((s) => s.type === 'help_article' && String(s.slug).startsWith('voice-')));
    assert.ok(meteredRes.sources.some((s) => s.type === 'workspace_data'));
    assert.equal(meteredStore.ensureWorkspace('ws_metered').reserved, 0);
    assert.ok(meteredStore.ensureWorkspace('ws_metered').balance < 100);

    // Abort mid-turn releases reservation cleanly with 0 credits charged
    const abortCtrl = new AbortController();
    const beforeAbortBal = meteredStore.ensureWorkspace('ws_metered').balance;
    await assert.rejects(
      () =>
        runUnifiedAiTurn({
          workspaceId: 'ws_metered',
          userId: 'u_m',
          userRole: 'owner',
          message: 'audit my campaign Test',
          idempotencyKey: 'idem_abort_1',
          signal: abortCtrl.signal,
          creditOptions: { memoryStore: meteredStore },
          runModelStep: async () => {
            abortCtrl.abort();
            return {
              text: '',
              toolCalls: [{ id: 'tc_a', name: 'list_voice_agents_mock', argumentsJson: '{}' }],
              modelUsed: 'gpt-6-luna',
              provider: 'openai',
              fallbackUsed: false,
              usage: { prompt: 500, completion: 100, total: 600 },
            };
          },
        }),
      /aborted/i
    );
    assert.equal(meteredStore.ensureWorkspace('ws_metered').reserved, 0);
    assert.equal(meteredStore.ensureWorkspace('ws_metered').balance, beforeAbortBal);

    // Insufficient credits gracefully downgrades metered intent -> free_chat (lowCreditNotice: true)
    const lowStore = new InMemoryAiCreditStore();
    lowStore.ensureWorkspace('ws_low', 1.0); // < DEFAULT_RESERVE_CREDITS (5.0)
    const lowRes = await runUnifiedAiTurn({
      workspaceId: 'ws_low',
      userId: 'u_low',
      userRole: 'owner',
      message: 'check my connected email accounts',
      idempotencyKey: 'idem_low_1',
      creditOptions: { memoryStore: lowStore },
      runModelStep: async ({ tools }) => {
        assert.deepEqual(
          tools.map((t) => t.function.name).sort(),
          expectedFreeTools
        );
        return {
          text: JSON.stringify({
            content: 'Credits are low; check Email Accounts manually via Billing.',
            next_steps: ['Open Billing', 'View Free Guides'],
          }),
          toolCalls: [],
          modelUsed: 'gpt-6-luna',
          provider: 'openai',
          fallbackUsed: false,
          usage: { prompt: 100, completion: 30, total: 130 },
        };
      },
    });
    assert.equal(lowRes.lowCreditNotice, true);
    assert.equal(lowRes.tier, 'free_chat');
    assert.equal(lowRes.usage.creditsCharged, 0);
    assert.equal(lowStore.ensureWorkspace('ws_low').balance, 1.0);
  } finally {
    unregisterAgentPlugin('voice_mock_test');
  }

  console.log('✓ Test 5 passed: Dynamic plugin registration, 2-step settlement, abort release & low-credit downgrade');
  console.log('ALL AI PLUGIN ROUTER & KB CHECKS PASSED');
}

main().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
