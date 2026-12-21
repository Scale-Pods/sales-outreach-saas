/**
 * Public privacy form: limits held in the database (survive across server instances),
 * per address cap, bounded body. Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_privacy_request_limits.cjs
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
const buckets = new Map();
const rpc = {
  check_rate_limit: ({ p_bucket_key, p_max_hits }) => {
    const n = (buckets.get(p_bucket_key) || 0) + 1;
    buckets.set(p_bucket_key, n);
    return { data: [{ allowed: n <= p_max_hits, hit_count: n, retry_after_seconds: 60 }], error: null };
  },
};
let db = createFakeSupabase({ privacy_requests: [], leads: [], campaign_leads: [], global_blocklist: [] }, rpc);
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
let mails = 0;
mock('lib/platform/mailer.ts', { sendMail: async () => { mails++; return true; } });
const { NextRequest } = require('next/server');
const { POST } = require(path.join(root, 'app/api/email/privacy/request/route.ts'));

const req = (body, ip = '1.1.1.1') =>
  new NextRequest('https://app.example.com/api/email/privacy/request', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
let passed = 0;
(async () => {
  // A. uses the database-backed limiter (would be in-memory before)
  const r1 = await POST(req({ email: 'a@x.com', request_type: 'opt_out' }));
  assert.strictEqual(r1.status, 200);
  assert.ok([...buckets.keys()].some((k) => k.startsWith('privacy_request:')), 'per-minute bucket in DB');
  passed++;

  // B. same address from different networks: 4th request in a day is refused
  await POST(req({ email: 'b@x.com', request_type: 'data_deletion' }, '2.2.2.2'));
  await POST(req({ email: 'b@x.com', request_type: 'data_deletion' }, '3.3.3.3'));
  await POST(req({ email: 'b@x.com', request_type: 'data_deletion' }, '4.4.4.4'));
  const r4 = await POST(req({ email: 'b@x.com', request_type: 'data_deletion' }, '5.5.5.5'));
  assert.strictEqual(r4.status, 429);
  assert.strictEqual(mails, 3, 'support team mailed at most 3 times for one address');
  assert.ok([...buckets.keys()].some((k) => k.startsWith('privacy_request_email_data_deletion:')), 'per-address bucket in DB');
  // a stranger using up the quota does not block the owner's own opt-out
  for (const ip of ['8.8.8.1', '8.8.8.2', '8.8.8.3']) await POST(req({ email: 'v@x.com', request_type: 'data_access' }, ip));
  const optOut = await POST(req({ email: 'v@x.com', request_type: 'opt_out' }, '8.8.8.4'));
  assert.strictEqual(optOut.status, 200, 'opt-out still accepted');
  passed++;

  // C. per-IP minute limit across addresses
  let last;
  for (let i = 0; i < 9; i++) last = await POST(req({ email: `c${i}@x.com`, request_type: 'opt_out' }, '6.6.6.6'));
  assert.strictEqual(last.status, 429);
  passed++;

  // D. oversized body refused before any work
  const big = await POST(req(JSON.stringify({ email: 'd@x.com', pad: 'x'.repeat(6000) }), '7.7.7.7'));
  assert.strictEqual(big.status, 413);
  passed++;
  console.log(`${passed}/4 passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
