/** Campaign copy check is rate limited before the AI call. Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_copy_check_limit.cjs */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => { const f = require.resolve(path.join(root, rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
const WS = '11111111-1111-4111-8111-111111111111', C = '44444444-4444-4444-8444-444444444444';
const buckets = new Map();
const db = createFakeSupabase({ campaigns: [{ id: C, name: 'c', workspace_id: WS }], campaign_steps: [] }, {
  check_rate_limit: ({ p_bucket_key, p_max_hits }) => { const n = (buckets.get(p_bucket_key) || 0) + 1; buckets.set(p_bucket_key, n); return { data: [{ allowed: n <= p_max_hits, hit_count: n, retry_after_seconds: 30 }], error: null }; },
});
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: db, user: { id: 'u1' } }) });
const realWs = require(path.join(root, 'lib/email/workspace.ts'));
mock('lib/email/workspace.ts', { ...realWs, getActiveWorkspace: async () => ({ id: WS }) });
let audits = 0;
const realDe = require(path.join(root, 'lib/email/decision-engine.ts'));
mock('lib/email/decision-engine.ts', { ...realDe, auditCampaignStepCopy: async () => { audits++; return { score: 90, warnings: [] }; } });
const { NextRequest } = require('next/server');
const { POST } = require(path.join(root, 'app/api/email/campaigns/[id]/copy-check/route.ts'));
(async () => {
  let last;
  for (let i = 0; i < 21; i++) last = await POST(new NextRequest('https://a.example.com/x', { method: 'POST' }), { params: Promise.resolve({ id: C }) });
  assert.strictEqual(last.status, 429);
  assert.ok(audits <= 20, `audits ${audits}`);
  console.log('1/1 passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
