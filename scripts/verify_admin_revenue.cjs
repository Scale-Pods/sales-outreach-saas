/**
 * Admin overview revenue: what subscriptions actually pay, not a fixed test price per plan.
 * Run: npm test -- admin_revenue
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const root = path.resolve(__dirname, '..');
const { loadRevenue } = require(path.join(root, 'lib/email/admin/revenue.ts'));
const { BILLING_PLANS } = require(path.join(root, 'lib/email/billing/plans.ts'));

const sub = (ws, plan_slug, subscription_status = 'active') => ({ workspace_id: ws, plan_slug, subscription_status });
const inv = (ws, plan_slug, total_paise, issued_at, extra = {}) => ({ id: `${ws}-${issued_at}`, workspace_id: ws, plan_slug, total_paise, currency: 'INR', status: 'paid', issued_at, ...extra });

(async () => {
  const db = createFakeSupabase({
    workspace_subscriptions: [
      sub('w1', 'basic_monthly'),
      sub('w2', 'pro_monthly'),
      sub('w3', 'enterprise_monthly', 'pending'),
      sub('w4', 'basic_monthly', 'created'), // never paid
      sub('w5', 'free'),
      sub('w6', 'pro_monthly', 'cancelled'),
      sub('w7', 'basic_monthly'),
    ],
    workspace_invoices: [
      inv('w1', 'basic_monthly', 100, '2026-11-01T00:00:00Z'),
      inv('w1', 'basic_monthly', 249900, '2026-12-01T00:00:00Z'), // the newest one counts
      inv('w2', 'basic_monthly', 100, '2026-12-05T00:00:00Z'), // an old plan's invoice does not
      inv('w3', 'enterprise_monthly', 300, '2026-12-01T00:00:00Z'), // really billed at the test amount
      inv('w7', 'basic_monthly', 2900, '2026-12-01T00:00:00Z', { currency: 'USD' }),
      inv('w7', 'basic_monthly', 999999, '2026-12-20T00:00:00Z', { status: 'failed' }),
    ],
  });
  const r = await loadRevenue(db);
  assert.strictEqual(r.mrr_inr_paise, 249900 + BILLING_PLANS.pro_monthly.pricePaise + 300);
  assert.deepStrictEqual([r.active_subs_inr, r.active_subs_usd, r.mrr_usd_cents], [3, 1, 2900]);
  assert.strictEqual(r.test_prices, false);
  console.log('ok revenue from invoices and plan prices');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
