/**
 * Replies to someone a WhatsApp campaign wrote to use the agent that campaign picked.
 * Run: npm test -- campaign_agent_reply
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');

const asked = [];
let lastCampaign = [{ campaign_id: 'c1' }];
let choice = { source: 'agent', agent_id: '11111111-1111-4111-8111-111111111111', file_ids: null, tone: 'warm' };
let broken = false;
const file = require.resolve(path.join(root, 'lib/supabase/admin.ts'));
require.cache[file] = { id: file, filename: file, loaded: true, exports: {
  eq: (v) => `eq.${encodeURIComponent(v)}`,
  db: {
    get: async (q) => {
      asked.push(q);
      if (broken) throw new Error('database away');
      if (q.startsWith('channel_messages')) return lastCampaign;
      if (q.startsWith('workspace_settings')) return choice ? [{ value: choice }] : [];
      if (q.startsWith('workspace_agents')) return [{ id: 'a', name: 'Solar', tone_instructions: 'Keep it short.', custom_constraints: 'No discounts.' }];
      if (q.startsWith('agent_knowledge_files')) return [{ id: 'f1', filename: 'solar.pdf', extracted_text: 'Panels last 25 years.' }];
      return [];
    },
  },
} };
const { applyChatCampaignAgent } = require(path.join(root, 'lib/whatsapp/campaign-ai.ts'));
const { systemPrompt } = require(path.join(root, 'lib/whatsapp/ai-reply.ts'));

const base = {
  config: { tone: 'plain', systemPrompt: 'You reply for {{company}}.', language: 'English', maxTokens: 300 },
  kb: { companyBrief: 'We sell roofs.', faqs: [{ q: 'a', a: 'b' }] }, files: [{ id: 'w1', filename: 'roofs.pdf' }], saved: true, company: 'Acme',
};

(async () => {
  let out = await applyChatCampaignAgent(base, 'w', '919999999999');
  assert.deepStrictEqual(out.files.map((f) => f.id), ['f1']);
  assert.strictEqual(out.kb.companyBrief, '');
  assert.strictEqual(out.config.tone, 'warm');
  assert.ok(systemPrompt(out, null, '').includes('How to write: Keep it short.\nNo discounts.'));
  console.log('ok a campaign with an agent: its documents, rules and tone answer the reply');

  for (const [name, set] of [
    ['a campaign on the WhatsApp knowledge base', () => { choice = { source: 'whatsapp', agent_id: null, file_ids: null, tone: '' }; }],
    ['a campaign that only uses lead data for its variables', () => { choice = { source: 'none', agent_id: null, file_ids: null, tone: '' }; }],
    ['someone no campaign wrote to', () => { lastCampaign = []; }],
    ['a database error', () => { lastCampaign = [{ campaign_id: 'c1' }]; broken = true; }],
  ]) {
    set();
    out = await applyChatCampaignAgent(base, 'w', '919999999999');
    assert.strictEqual(out, base, name);
    console.log(`ok ${name}: the workspace's own setup, as before`);
  }
  assert.ok(!systemPrompt(base, null, '').includes('How to write:'));
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1); });
