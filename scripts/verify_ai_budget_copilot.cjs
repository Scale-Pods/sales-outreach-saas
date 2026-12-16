/** AI Ops chat stops at the monthly budget without calling a model. Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_ai_budget_copilot.cjs */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => { const f = require.resolve(path.join(root, rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
let over = true;
mock('lib/email/ai-budget.ts', { isWorkspaceOverAiBudget: async () => over });
let recorded = 0;
mock('lib/platform/llm-usage.ts', { recordLlm: async () => { recorded++; } });
let fetched = 0;
global.fetch = async () => { fetched++; throw new Error('should not call provider'); };
process.env.ANTHROPIC_API_KEY = 'x'; process.env.OPENAI_API_KEY = 'y';
const { runRoutedAgentTurn } = require(path.join(root, 'lib/email/ai-model-router.ts'));
(async () => {
  const r = await runRoutedAgentTurn({
    selection: { provider: 'anthropic', model: 'claude-sonnet-5-5', fallbackProvider: 'openai', fallbackModel: 'gpt-6-sol', reason: 't', isComplex: false },
    messages: [{ role: 'user', content: 'hi' }], tools: [], workspaceId: '11111111-1111-4111-8111-111111111111',
  });
  assert.strictEqual(fetched, 0);
  assert.strictEqual(recorded, 0);
  assert.strictEqual(r.fallbackReason, 'ai_budget_reached');
  assert.match(r.text, /AI budget/);
  console.log('1/1 passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
