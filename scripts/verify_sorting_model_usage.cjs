/**
 * The sorting models' tokens are counted and priced, so the call is charged.
 * Run: npm test -- sorting_model_usage
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const rows = [];
const file = require.resolve(path.join(root, 'lib/supabase/admin.ts'));
require.cache[file] = { id: file, filename: file, loaded: true, exports: { db: { insert: async (_t, r) => rows.push(r) }, supabaseConfigured: () => true } };
const { llmFetch } = require(path.join(root, 'lib/platform/llm-usage.ts'));
const { creditsForModelCall } = require(path.join(root, 'lib/credits/charge.ts'));

(async () => {
  for (const usage of [{ total_input_tokens: 2000, total_tokens: 2000 }, { total_tokens: 2000 }]) {
    global.fetch = async () => new Response(JSON.stringify({ answers: {}, usage }), { headers: { 'content-type': 'application/json' } });
    let charged;
    await llmFetch({ feature: 'email.reply_classifier', onUsage: (u) => { charged = u; } })(
      'https://generativelanguage.googleapis.com/v1beta/decisions', { method: 'POST', body: JSON.stringify({ model: 'gemini-decision-2' }) });
    const row = rows.pop();
    assert.deepStrictEqual([row.model, row.input_tokens, row.output_tokens], ['gemini-decision-2', 2000, 0]);
    assert.ok(Math.abs(row.cost_usd - 0.0002) < 1e-12, String(row.cost_usd));
    assert.strictEqual(charged.input, 2000);
    assert.ok(creditsForModelCall(charged.model, charged.input, charged.cached, charged.output).credits > 0);
  }
  console.log('ok sorting calls are counted, priced and charged');
  // other providers are read as before
  global.fetch = async () => new Response(JSON.stringify({ model: 'gpt-6-luna', usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }), { headers: { 'content-type': 'application/json' } });
  await llmFetch({ feature: 'x' })('https://api.openai.com/v1/chat/completions', { method: 'POST', body: '{}' });
  assert.deepStrictEqual([rows[0].input_tokens, rows[0].output_tokens], [100, 10]);
  console.log('ok other models are counted as before');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1); });
