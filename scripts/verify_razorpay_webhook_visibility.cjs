/**
 * Razorpay webhook: a missing secret or a crash leaves a record, and the health
 * check names a missing webhook secret.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_razorpay_webhook_visibility.cjs
 */
require('tsx/cjs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const billingRows = [];
const errorRows = [];
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  const real = require(file);
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...real, ...exports } };
};
mock('lib/email/ops-telemetry.ts', {
  recordBillingWebhookEvent: async (e) => { billingRows.push(e); },
  recordOpsErrorEvent: async (e) => { errorRows.push(e); },
});
let adminThrows = false;
mock('lib/email/supabase/admin.ts', {
  createAdminClient: () => { if (adminThrows) throw new Error('database unreachable'); throw new Error('unexpected admin use'); },
});
const { NextRequest } = require('next/server');
const { POST } = require(path.join(root, 'app/api/email/razorpay/webhook/route.ts'));
const { getProductionEnvAudit } = require(path.join(root, 'lib/email/health.ts'));

const post = (body, headers = {}) =>
  POST(new NextRequest('http://l/api/email/razorpay/webhook', { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } }));

(async () => {
  let passed = 0;
  const ok = (m) => { passed++; console.log('ok', m); };

  // 1. No secret: 503 and one record naming the problem.
  delete process.env.RAZORPAY_WEBHOOK_SECRET;
  const body = JSON.stringify({ event: 'subscription.charged', payload: {} });
  let res = await post(body);
  assert.strictEqual(res.status, 503);
  assert.strictEqual(billingRows.length, 1);
  assert.strictEqual(billingRows[0].eventType, 'webhook_secret_missing');
  assert.strictEqual(billingRows[0].rawPayload.claimed_event, 'subscription.charged');
  assert.ok(billingRows[0].razorpayEventId.startsWith('no_secret_'));
  ok('missing secret answers 503 and is recorded');

  // 2. A retry of the same event maps to the same record id (upsert, not a new row per retry).
  await post(body);
  assert.strictEqual(billingRows[1].razorpayEventId, billingRows[0].razorpayEventId);
  ok('retries of one event share one record');

  // 3. Signed event that crashes inside: 500 and an error record.
  process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test';
  adminThrows = true;
  const evt = JSON.stringify({ event: 'subscription.charged', payload: { subscription: { entity: { id: 'sub_1', notes: { app: 'sales_saas' } } } } });
  const sig = crypto.createHmac('sha256', 'whsec_test').update(evt).digest('hex');
  res = await post(evt, { 'x-razorpay-signature': sig });
  assert.strictEqual(res.status, 500);
  assert.strictEqual(errorRows.length, 1);
  assert.strictEqual(errorRows[0].errorCode, 'razorpay_webhook_unhandled');
  ok('a crash answers 500 and is recorded');

  // 4. Other apps' events on the shared account still get 200 with no database use.
  adminThrows = false;
  const other = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1', notes: { app: 'other' } } } } });
  res = await post(other, { 'x-razorpay-signature': crypto.createHmac('sha256', 'whsec_test').update(other).digest('hex') });
  assert.strictEqual(res.status, 200);
  ok('other apps\' events are still answered 200');

  // 5. Health check names a missing webhook secret only when Razorpay is in use.
  process.env.RAZORPAY_KEY_ID = 'rzp_live_x'; process.env.RAZORPAY_KEY_SECRET = 'k';
  delete process.env.RAZORPAY_WEBHOOK_SECRET;
  assert.ok(getProductionEnvAudit().billing_warnings.some((w) => w.name === 'RAZORPAY_WEBHOOK_SECRET'));
  process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test';
  assert.strictEqual(getProductionEnvAudit().billing_warnings.length, 0);
  delete process.env.RAZORPAY_KEY_ID; delete process.env.RAZORPAY_KEY_SECRET; delete process.env.RAZORPAY_WEBHOOK_SECRET;
  assert.strictEqual(getProductionEnvAudit().billing_warnings.length, 0);
  assert.ok(!JSON.stringify(getProductionEnvAudit()).includes('whsec_test'));
  ok('health names a missing webhook secret, never a value');

  console.log(`${passed}/5 razorpay webhook visibility checks passed`);
})().catch((e) => { console.error('FAIL', e.message || e); process.exit(1); });
