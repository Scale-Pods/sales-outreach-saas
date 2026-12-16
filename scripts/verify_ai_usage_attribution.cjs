/**
 * Checks email AI calls say which workspace they are for, so usage totals and the
 * monthly budget see them. Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_ai_usage_attribution.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
const metas = [];
mock('lib/email/ai-budget.ts', {
  emailLlmFetch: (meta) => async () => { metas.push(meta); return new Response('{}', { status: 500 }); },
});
const WS = '11111111-1111-4111-8111-111111111111';
let passed = 0;
(async () => {
  process.env.OPENAI_API_KEY = 'sk-test';
  delete process.env.GEMINI_API_KEY; delete process.env.OPENROUTER_API_KEY; delete process.env.AI_TEST_MOCK;
  const { classifyInboundReply } = require(path.join(root, 'lib/email/reply-classifier.ts'));
  await classifyInboundReply({ workspaceId: WS, inboundBody: 'Sounds good, can we talk Tuesday?', subject: 'Re: hi', fromEmail: 'a@b.com' });
  assert.ok(metas.length > 0, 'classifier called the model');
  assert.ok(metas.every((m) => m.workspaceId === WS), 'classifier passes workspace');
  passed++;

  metas.length = 0;
  const { classifyUniboxMessage } = require(path.join(root, 'lib/email/decision-engine.ts'));
  await classifyUniboxMessage({ workspaceId: WS, body: 'Please send pricing', subject: 'Re: hi', fromEmail: 'a@b.com' });
  assert.ok(metas.length > 0, 'decision engine called the model');
  assert.ok(metas.every((m) => m.workspaceId === WS), 'decision engine passes workspace');
  passed++;
  console.log(`${passed}/2 passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
