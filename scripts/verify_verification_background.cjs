/**
 * #27: email verification jobs move forward from the background tick, and two callers
 * (open tab + tick) never send the same job to Reoon twice.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_verification_background.cjs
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
let db;
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/ai/core/credits.ts', {
  getWorkspaceCreditBalance: async () => 1e9,
  releaseTurnCredits: async () => ({}),
  reserveTurnCredits: async () => ({}),
  settleTurnCredits: async () => ({}),
});
let singleCalls = 0, bulkCreates = 0, bulkPolls = 0, bulkDone = false;
mock('lib/email/reoon.ts', {
  verifySingleEmailWithReoon: async (email) => {
    singleCalls++;
    await new Promise((r) => setTimeout(r, 20));
    return { email, status: 'valid', raw: {} };
  },
  createReoonBulkTask: async () => { bulkCreates++; await new Promise((r) => setTimeout(r, 20)); return { taskId: 'task-1' }; },
  getReoonBulkTaskResult: async () => {
    bulkPolls++;
    if (!bulkDone) return { status: 'running', progressPct: 50, results: {} };
    const results = {};
    for (let i = 0; i < 12; i++) results[`b${i}@x.com`] = { email: `b${i}@x.com`, status: 'valid', raw: {} };
    return { status: 'completed', results };
  },
});
const J = require(path.join(root, 'lib/email/verification-jobs.ts'));

const WS = '11111111-1111-4111-8111-111111111111';
function lockRpc() {
  const locks = new Map();
  let n = 0;
  return {
    try_acquire_worker_lock_owned: ({ p_lock_key }) => {
      if (locks.has(p_lock_key)) return { data: null, error: null };
      const t = `t${++n}`; locks.set(p_lock_key, t); return { data: t, error: null };
    },
    release_worker_lock_owned: ({ p_lock_key, p_owner_token }) => {
      if (locks.get(p_lock_key) === p_owner_token) locks.delete(p_lock_key);
      return { data: true, error: null };
    },
    _locks: locks,
  };
}
const smallLeads = [1, 2, 3].map((i) => ({ id: `s${i}`, workspace_id: WS, email: `s${i}@x.com` }));
const bulkLeads = Array.from({ length: 12 }, (_, i) => ({ id: `l${i}`, workspace_id: WS, email: `b${i}@x.com` }));
const job = (id, lead_ids, extra = {}) => ({
  id, workspace_id: WS, status: 'queued', total_emails: lead_ids.length, processed_emails: 0,
  credits_deducted: 1, credits_refunded: 0, lead_ids, external_task_id: null,
  created_at: new Date(Date.now() - 60_000).toISOString(), ...extra,
});

let passed = 0;
(async () => {
  // A. tab and tick hit the same small job at once: emails are checked once, job completes
  {
    const rpc = lockRpc();
    db = createFakeSupabase({ verification_jobs: [job('j-small', smallLeads.map((l) => l.id))], leads: smallLeads.map((l) => ({ ...l })) }, rpc);
    singleCalls = 0;
    await Promise.all([J.processVerificationJob('j-small'), J.processVerificationJob('j-small')]);
    assert.strictEqual(singleCalls, 3, 'each email sent to Reoon once');
    const { data } = await db.from('verification_jobs').select('*').eq('id', 'j-small').maybeSingle();
    assert.strictEqual(data.status, 'completed');
    assert.strictEqual(rpc._locks.size, 0, 'lock released');
    passed++; console.log('ok A: no double check when two callers race');
  }
  // B. two callers on a big job create only one Reoon bulk task
  {
    const rpc = lockRpc();
    db = createFakeSupabase({ verification_jobs: [job('j-bulk', bulkLeads.map((l) => l.id))], leads: bulkLeads.map((l) => ({ ...l })) }, rpc);
    bulkCreates = 0;
    await Promise.all([J.processVerificationJob('j-bulk'), J.processVerificationJob('j-bulk')]);
    assert.strictEqual(bulkCreates, 1, 'one bulk task');
    passed++; console.log('ok B: one bulk task when two callers race');
  }
  // C. background pass with no workspace: polls the bulk job to completion
  {
    bulkDone = true; bulkPolls = 0;
    const n = await J.pollPendingVerificationJobs(undefined, { deadlineMs: Date.now() + 60_000, maxSmallJobs: 2 });
    assert.strictEqual(n, 1);
    assert.strictEqual(bulkPolls, 1);
    const { data } = await db.from('verification_jobs').select('*').eq('id', 'j-bulk').maybeSingle();
    assert.strictEqual(data.status, 'completed');
    passed++; console.log('ok C: background tick finishes a job with no tab open');
  }
  // D. background pass respects its deadline and the small-job cap
  {
    const rpc = lockRpc();
    const leads = [];
    const jobs = [];
    for (let k = 0; k < 4; k++) {
      const ls = [1, 2].map((i) => ({ id: `d${k}_${i}`, workspace_id: WS, email: `d${k}_${i}@x.com` }));
      leads.push(...ls);
      jobs.push(job(`j-d${k}`, ls.map((l) => l.id)));
    }
    db = createFakeSupabase({ verification_jobs: jobs, leads }, rpc);
    singleCalls = 0;
    const n = await J.pollPendingVerificationJobs(undefined, { deadlineMs: Date.now() + 60_000, maxSmallJobs: 2 });
    assert.strictEqual(n, 2, 'only two small jobs per run');
    assert.strictEqual(singleCalls, 4);
    const none = await J.pollPendingVerificationJobs(undefined, { deadlineMs: Date.now() - 1, maxSmallJobs: 2 });
    assert.strictEqual(none, 0, 'nothing started past the deadline');
    const tabPoll = await J.pollPendingVerificationJobs(WS);
    assert.strictEqual(tabPoll, 2, 'the page poll has no cap, as before');
    passed++; console.log('ok D: deadline and small-job cap hold');
  }
  // E. a job already being worked on is left alone and returned as it stands
  {
    const rpc = lockRpc();
    db = createFakeSupabase({ verification_jobs: [job('j-busy', smallLeads.map((l) => l.id))], leads: smallLeads.map((l) => ({ ...l })) }, rpc);
    rpc._locks.set('verify_job:j-busy', 'other');
    singleCalls = 0;
    const res = await J.processVerificationJob('j-busy');
    assert.strictEqual(res.status, 'queued');
    assert.strictEqual(singleCalls, 0);
    passed++; console.log('ok E: busy job untouched');
  }
  console.log(`\n${passed}/5 passed`);
})().catch((e) => { console.error(e); process.exit(1); });
