/**
 * Monthly recurring revenue for the admin overview: what each active subscription actually pays.
 * The amount is the newest paid invoice for its current plan; before the first invoice, the plan's
 * price as checkout charges it (which follows the test-price switch).
 */
import { BILLING_PLANS, PAID_PLAN_SLUGS, type PaidBillingPlanSlug } from '@/lib/email/billing/plans';
import { fetchAllRows } from '@/lib/email/chunked-supabase';
import { TEST_PRICES } from '@/lib/saas/plans';

export type Revenue = {
  mrr_inr_paise: number;
  mrr_usd_cents: number;
  active_subs_inr: number;
  active_subs_usd: number;
  test_prices: boolean;
};

type Sub = { workspace_id: string; plan_slug: PaidBillingPlanSlug };
type Invoice = { workspace_id: string; plan_slug: string; total_paise: number; currency: string | null; issued_at: string };

const ACTIVE = ['active', 'authenticated', 'pending'];

export function sumRevenue(subs: Sub[], invoices: Invoice[]): Omit<Revenue, 'test_prices'> {
  const newest = new Map<string, Invoice>();
  for (const inv of invoices) {
    const key = `${inv.workspace_id}:${inv.plan_slug}`;
    const seen = newest.get(key);
    if (!seen || Date.parse(inv.issued_at) > Date.parse(seen.issued_at)) newest.set(key, inv);
  }
  const out = { mrr_inr_paise: 0, mrr_usd_cents: 0, active_subs_inr: 0, active_subs_usd: 0 };
  for (const sub of subs) {
    const inv = newest.get(`${sub.workspace_id}:${sub.plan_slug}`);
    const amount = inv ? Number(inv.total_paise || 0) : BILLING_PLANS[sub.plan_slug].pricePaise;
    if (String(inv?.currency || 'INR').toUpperCase() === 'USD') {
      out.mrr_usd_cents += amount;
      out.active_subs_usd += 1;
    } else {
      out.mrr_inr_paise += amount;
      out.active_subs_inr += 1;
    }
  }
  return out;
}

export async function loadRevenue(db: any): Promise<Revenue> {
  const subs = await fetchAllRows<Sub & { id?: string }>(
    () => db.from('workspace_subscriptions').select('workspace_id, plan_slug').in('subscription_status', ACTIVE).in('plan_slug', PAID_PLAN_SLUGS),
    { maxRows: 50_000, orderColumn: 'workspace_id' }
  );
  if (subs.error) throw new Error(subs.error.message || 'Could not read subscriptions');
  const ids = subs.rows.map((s) => s.workspace_id);
  const invoices: Invoice[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const page = await fetchAllRows<Invoice & { id: string }>(
      () => db.from('workspace_invoices').select('id, workspace_id, plan_slug, total_paise, currency, issued_at').eq('status', 'paid').in('workspace_id', ids.slice(i, i + 200)),
      { maxRows: 100_000 }
    );
    if (page.error) throw new Error(page.error.message || 'Could not read invoices');
    invoices.push(...page.rows);
  }
  return { ...sumRevenue(subs.rows, invoices), test_prices: TEST_PRICES };
}
