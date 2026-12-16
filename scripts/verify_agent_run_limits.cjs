/**
 * Manual agent runs are rate limited per workspace (database-backed), before any work.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_agent_run_limits.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
const WS = '11111111-1111-4111-8111-111111111111';
const AG = '33333333-3333-4333-8333-333333333333';
const buckets = new Map();
const rpc = {
  check_rate_limit: ({ p_bucket_key, p_max_hits }) => {
    const n = (buckets.get(p_bucket_key) || 0) + 1;
    buckets.set(p_bucket_key, n);
    return { data: [{ allowed: n <= p_max_hits, hit_count: n, retry_after_seconds: 60 }], error: null };
  },
};
const db = createFakeSupabase({
  workspace_agents: [
    { id: AG, workspace_id: WS, agent_type: 'reply_agent', status: 'paused' },
    { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', workspace_id: WS, agent_type: 'deliverability_agent' },
  ],
}, rpc);
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: db, user: { id: 'u1' } }) });
const realWs = require(path.join(root, 'lib/email/workspace.ts'));
mock('lib/email/workspace.ts', { ...realWs, getActiveWorkspace: async () => ({ id: WS, owner_id: 'u1' }) });
let cycles = 0;
mock('lib/email/deliverability-agent.ts', { runDeliverabilityCycle: async () => { cycles++; return { cycle: {}, recommendations: [] }; } });
const { NextRequest } = require('next/server');
const replies = require(path.join(root, 'app/api/email/agents/[id]/run-replies/route.ts'));
const deliv = require(path.join(root, 'app/api/email/agents/[id]/run-deliverability/route.ts'));
const req = (u) => new NextRequest(`https://app.example.com${u}`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
let passed = 0;
(async () => {
  // A0. requests for an unknown agent don't use up the workspace's runs
  for (let i = 0; i < 8; i++) {
    const r = await replies.POST(req('/r'), { params: Promise.resolve({ id: '99999999-9999-4999-8999-999999999999' }) });
    assert.strictEqual(r.status, 404);
  }
  // A. reply runs: 5 per window per workspace, 6th refused
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await replies.POST(req('/r'), { params: Promise.resolve({ id: AG }) })).status);
  assert.deepStrictEqual(codes.slice(0, 5), [400, 400, 400, 400, 400]); // paused agent: reaches the normal checks
  assert.strictEqual(codes[5], 429);
  assert.ok([...buckets.keys()].some((k) => k.startsWith(`agent_run_replies:u:ws:${WS}`)));
  passed++;
  // B. deliverability runs: 10 per hour, 11th refused before the check runs
  const id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  let last;
  for (let i = 0; i < 11; i++) last = await deliv.POST(req('/d'), { params: Promise.resolve({ id }) });
  assert.strictEqual(last.status, 429);
  assert.strictEqual(cycles, 10);
  passed++;
  console.log(`${passed}/2 passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
