/**
 * Reply drafts on Gemini: current model, fallback, token counts, thought parts dropped.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_gemini_draft_model.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
process.env.GEMINI_API_KEY = 'k';
const { generateGeminiDraft, getDraftGeminiCandidates } = require(path.join(root, 'lib/email/supabase-ai-copilot.ts'));

const res = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const okBody = {
  candidates: [{ content: { parts: [{ thought: true, text: 'thinking...' }, { text: 'Hi Sam,\n\nThanks. ' }, { text: 'Talk soon.' }] } }],
  usageMetadata: { promptTokenCount: 812, candidatesTokenCount: 41 },
};
let ok = 0;
const t = async (name, fn) => { delete process.env.REPLY_DRAFT_GEMINI_MODEL; await fn(); ok++; console.log('ok', name); };

(async () => {
  await t('uses a current model, no retired 1.5, no temperature', async () => {
    const calls = [];
    const out = await generateGeminiDraft('p', async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return res(200, okBody); });
    assert.match(calls[0].url, /models\/gemini-3\.5-flash-lite:generateContent/);
    assert.strictEqual('temperature' in calls[0].body.generationConfig, false);
    assert.strictEqual(out.model, 'gemini-3.5-flash-lite');
    assert.strictEqual(out.text, 'Hi Sam,\n\nThanks. Talk soon.');
    assert.strictEqual(out.promptTokens, 812);
    assert.strictEqual(out.completionTokens, 41);
  });
  await t('falls back when the first model is missing', async () => {
    const urls = [];
    const out = await generateGeminiDraft('p', async (url) => { urls.push(url); return urls.length === 1 ? res(404, 'NOT_FOUND') : res(200, okBody); });
    assert.strictEqual(urls.length, 2);
    assert.strictEqual(out.model, 'gemini-3.1-flash-lite');
  });
  await t('a real error (quota) throws instead of being read as a draft', async () => {
    await assert.rejects(generateGeminiDraft('p', async () => res(429, 'RESOURCE_EXHAUSTED')), /429/);
  });
  await t('env pin is honoured, junk pin ignored', async () => {
    process.env.REPLY_DRAFT_GEMINI_MODEL = 'gemini-3.6-flash';
    assert.deepStrictEqual(getDraftGeminiCandidates(), ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
    process.env.REPLY_DRAFT_GEMINI_MODEL = 'gemini/../x?key=';
    assert.deepStrictEqual(getDraftGeminiCandidates(), ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  });
  console.log(`${ok}/4 Gemini draft checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
