/**
 * WhatsApp guides: they are well formed, every link works, the Help Center and ScalePods AI find the
 * right one, and an email or voice question still gets its own guide. No model is called.
 * Run: npx tsx scripts/verify_whatsapp_help.ts
 */
import assert from 'node:assert/strict';
import { InMemoryAiCreditStore } from '../lib/ai/core/credits';
import { validateNavRouteForRole } from '../lib/ai/core/registry';
import { classifyIntentTier } from '../lib/ai/core/classifier';
import { runUnifiedAiTurn } from '../lib/ai/core/router';
import { sanitizeMarkdownHref } from '../lib/ai/ui/markdown-safety';
import { BUNDLED_HELP_ARTICLES } from '../lib/ai/kb/articles';
import { WHATSAPP_HELP_ARTICLES, WHATSAPP_HELP_COLLECTIONS } from '../lib/ai/kb/whatsapp-articles';
import { searchHelpCenterKb } from '../lib/ai/kb/search';
import { HELP_CATALOG_ARTICLES } from '../lib/help/catalog';
import { rankHelpDocs } from '../lib/email/help-search';
import { initAgentPlugins } from '../lib/ai/plugins';

const QUESTIONS: [string, string][] = [
  ['why was my whatsapp template rejected', 'template-rejected'],
  ['how long does template approval take on whatsapp', 'template-rejected'],
  ['whatsapp marketing vs utility template which to use', 'marketing-vs-utility'],
  ['how to create a new meta account for whatsapp', 'meta-account'],
  ['meta developer account and business suite', 'meta-account'],
  ['whatsapp business verification documents', 'business-verification'],
  ['connect my phone number to whatsapp', 'connect-number'],
  ['whatsapp verification code otp not received', 'phone-verification'],
  ['whatsapp display name rejected', 'phone-verification'],
  ['how to get green tick on whatsapp', 'phone-verification'],
  ['whatsapp messaging limit how to increase', 'messaging-limits'],
  ['whatsapp quality rating is red', 'quality-rating'],
  ['my whatsapp account is banned', 'account-restricted'],
  ['whatsapp error 131049', 'messages-failing'],
  ['131042', 'messages-failing'],
  ['why are my whatsapp messages failing', 'messages-failing'],
  ['whatsapp campaign not sending', 'campaign-not-sending'],
  ['how do I run a better whatsapp campaign', 'better-campaigns'],
  ['create a whatsapp campaign', 'create-campaign'],
  ['whatsapp 24 hour window', 'rules'],
  ['whatsapp opt in rules', 'rules'],
  ['whatsapp cost per message payment method', 'billing'],
  ['whatsapp ai not replying', 'ai-replies'],
  ['whatsapp template character limit and buttons', 'template-rules'],
  ['where do I find whatsapp templates in the app', 'navigation'],
  ['whatsapp number needs attention replies not arriving', 'connection-problems'],
];
/** Short questions, asked from a WhatsApp screen. */
const ON_SCREEN: [string, string][] = [
  ['template rejected', 'template-rejected'],
  ['daily limit', 'messaging-limits'],
  ['campaign not sending', 'campaign-not-sending'],
  ['verify my business', 'business-verification'],
  ['add payment method', 'billing'],
  ['quality is low', 'quality-rating'],
];
const OTHER_CHANNELS: [string, string][] = [
  ['emails going to spam', 'dns-spf-dkim-dmarc-deliverability'],
  ['connect gmail app password', 'email-account-connection-oauth-smtp'],
  ['campaign not sending', 'email-not-received-troubleshooting'],
  ['daily limit', 'campaigns-sequences-delays-limits'],
  ['why is my email not received', 'email-not-received-troubleshooting'],
  ['ai credits', 'ai-credits-audit-logs-and-security'],
  ['connect vapi', 'voice-vapi-key'],
  ['call not going out', 'voice-not-calling'],
  ['upload leads from excel', 'voice-leads-upload'],
];

async function main() {
  initAgentPlugins();

  // 1. well formed
  const slugs = BUNDLED_HELP_ARTICLES.map((a) => a.slug);
  assert.equal(new Set(slugs).size, slugs.length, 'every guide has its own slug');
  assert.ok(WHATSAPP_HELP_COLLECTIONS.every((c) => c.articles.length > 0));
  for (const a of WHATSAPP_HELP_ARTICLES) {
    assert.ok(validateNavRouteForRole(a.app_route.split('#')[0], 'owner').allowed, `${a.slug}: ${a.app_route}`);
    assert.ok(HELP_CATALOG_ARTICLES.some((h) => h.slug === a.slug), `${a.slug} is on the help pages`);
    for (const [, label, href] of a.content_md.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
      const check = sanitizeMarkdownHref(href);
      assert.ok(check.safe, `${a.slug}: link "${label}" is blocked (${href})`);
      if (check.kind === 'help') assert.ok(slugs.includes(href.replace('/help/', '')), `${a.slug}: no guide at ${href}`);
      if (href.includes('#')) assert.equal(check.href, href, `${a.slug}: the tab is kept in ${href}`);
    }
  }
  console.log(`✓ ${WHATSAPP_HELP_ARTICLES.length} WhatsApp guides: slugs, screens and links are good`);

  // 2. the right guide is among the four the assistant reads
  const find = async (q: string, preferCategory: 'whatsapp' | null = null) =>
    (await searchHelpCenterKb(q, { skipDb: true, limit: 4, preferCategory })).map((a) => a.slug);
  for (const [q, want] of QUESTIONS) assert.ok((await find(q)).includes(`whatsapp-${want}`), `"${q}" misses ${want}`);
  for (const [q, want] of ON_SCREEN) assert.ok((await find(q, 'whatsapp')).includes(`whatsapp-${want}`), `on screen, "${q}" misses ${want}`);
  for (const [q, want] of OTHER_CHANNELS) assert.equal((await find(q))[0], want, `"${q}" should still lead with ${want}`);
  console.log(`✓ ${QUESTIONS.length + ON_SCREEN.length} WhatsApp questions find their guide; ${OTHER_CHANNELS.length} email and voice questions still lead with theirs`);

  // 3. the help page search
  for (const [q, want] of [['131049', 'messages-failing'], ['template rejected', 'template-rejected'], ['payment method', 'billing'], ['otp', 'phone-verification'], ['quality rating', 'quality-rating']]) {
    assert.equal(rankHelpDocs(HELP_CATALOG_ARTICLES, q)[0]?.slug, `whatsapp-${want}`, `help page search "${q}"`);
  }
  console.log('✓ Help page search finds WhatsApp guides, error codes included');

  // 4. a whole free-chat turn, with the model stood in for: it is told how to answer and gets the guide
  let round = 0;
  let system = '';
  let read = '';
  const turn = await runUnifiedAiTurn({
    workspaceId: 'ws-test',
    userId: 'user-test',
    userRole: 'member',
    message: 'why was my template rejected?',
    pageContext: { pathname: '/dashboard/whatsapp/settings' },
    creditOptions: { memoryStore: new InMemoryAiCreditStore() },
    runModelStep: async ({ messages }) => {
      round++;
      system = String(messages[0].content);
      if (round === 1) {
        return {
          text: '',
          toolCalls: [{ id: 'c1', name: 'search_help_center', argumentsJson: '{"query":"template rejected"}' }],
          modelUsed: 'gpt-6-luna',
          provider: 'openai',
          fallbackUsed: false,
          usage: { prompt: 1, completion: 1, total: 2 },
        };
      }
      read = String(messages.filter((m) => m.role === 'tool').at(-1)?.content || '');
      return {
        text: JSON.stringify({ content: 'ok', next_steps: ['a', 'b'] }),
        toolCalls: [],
        modelUsed: 'gpt-6-luna',
        provider: 'openai',
        fallbackUsed: false,
        usage: { prompt: 1, completion: 1, total: 2 },
      };
    },
  });
  assert.equal(turn.tier, 'free_chat');
  assert.ok(system.includes('For any WhatsApp question'), 'the WhatsApp guidance is in the prompt');
  assert.ok(system.includes('/dashboard/whatsapp/settings'), 'the WhatsApp screens can be linked');
  assert.ok(read.includes('Why Meta rejects a template'), 'the rejection guide reached the model');
  assert.ok(turn.sources.some((s) => s.slug === 'whatsapp-template-rejected'));
  for (const message of ['how do I verify my business on Meta?', 'what is a utility template']) {
    assert.equal(classifyIntentTier({ message }).tier, 'free_chat', `"${message}" costs no credits`);
  }
  // a problem report reads the workspace's own data to find the cause, so it is charged
  assert.equal(classifyIntentTier({ message: 'why are my whatsapp messages failing?' }).tier, 'metered_agent');
  console.log('✓ ScalePods AI gets the guide and the WhatsApp instructions in free chat');
  console.log('ALL WHATSAPP HELP CHECKS PASSED');
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
