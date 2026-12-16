/**
 * Read-Only Billing, Subscriptions, Invoices, Webhooks & Credits Audit Script
 *
 * Usage:
 *   npx tsx scripts/audit_billing_readonly.ts
 *
 * Strictly READ-ONLY: executes ONLY SELECT queries against Supabase.
 * Masks all emails, GSTINs, and payment/subscription/invoice IDs (first 4 + last 4).
 */
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';

for (const raw of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const idx = line.indexOf('=');
  if (idx > 0) {
    const k = line.slice(0, idx).trim();
    let v = line.slice(idx + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
if (!SUPABASE_URL || !SERVICE_KEY) {
  throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
}

const sb = createClient(SUPABASE_URL, SERVICE_KEY);

function maskId(val: string | null | undefined): string | null {
  if (!val) return null;
  const s = String(val).trim();
  if (s.length <= 8) return `${s.slice(0, 2)}****${s.slice(-2)}`;
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

function maskEmail(val: string | null | undefined): string | null {
  if (!val) return null;
  const s = String(val).trim();
  const at = s.indexOf('@');
  if (at <= 0) return '***';
  return `${s.slice(0, Math.min(2, at))}***@${s.slice(at + 1)}`;
}

function maskGstin(val: string | null | undefined): string | null {
  if (!val) return null;
  const s = String(val).trim();
  if (s.length < 8) return '***';
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

function expectedPlanSlugFromEnv(rzpPlanId: string | null | undefined): string {
  if (!rzpPlanId) return 'free';
  const id = rzpPlanId.trim();
  if (id && id === (process.env.RAZORPAY_PLAN_BASIC_MONTHLY || '').trim()) return 'basic_monthly';
  if (id && id === (process.env.RAZORPAY_PLAN_PRO_MONTHLY || '').trim()) return 'pro_monthly';
  if (id && id === (process.env.RAZORPAY_PLAN_ENTERPRISE_MONTHLY || '').trim()) return 'enterprise_monthly';
  return 'unknown_or_other_mode';
}

async function main() {
  const [
    subsRes,
    invRes,
    profRes,
    rzpEvtRes,
    webhookEvtsRes,
    aiCredRes,
    aiLedgerRes,
    walletRes,
    auditRes,
  ] = await Promise.all([
    sb.from('workspace_subscriptions').select('*'),
    sb.from('workspace_invoices').select('*').order('issued_at', { ascending: false }),
    sb.from('workspace_billing_profiles').select('*'),
    sb.from('razorpay_webhook_events').select('*').order('processed_at', { ascending: false }),
    sb
      .schema('ops')
      .from('billing_webhook_events')
      .select('id, razorpay_event_id, event_type, workspace_id, signature_valid, processed_at, error_message, created_at')
      .order('created_at', { ascending: false })
      .limit(200),
    sb.from('workspace_ai_credits').select('*'),
    sb
      .from('ai_credit_ledger')
      .select('id, workspace_id, tier, status, reserved_amount, credits_delta, idempotency_key, created_at')
      .order('created_at', { ascending: false })
      .limit(500),
    sb.from('workspace_credit_wallets').select('*'),
    sb
      .from('audit_logs')
      .select('workspace_id, action, resource_type, resource_id, actor_email, metadata, created_at')
      .ilike('action', 'billing.%')
      .order('created_at', { ascending: false })
      .limit(100),
  ]);

  const subs = subsRes.data || [];
  const invoices = invRes.data || [];
  const profiles = profRes.data || [];
  const profileByWs = new Map(profiles.map((p: any) => [p.workspace_id, p]));

  // 1. Subscriptions by plan and status + plan_slug vs razorpay_plan_id mismatch
  const subSummary: Record<string, number> = {};
  const subMismatches: any[] = [];
  for (const s of subs) {
    const key = `${s.plan_slug}:${s.subscription_status}`;
    subSummary[key] = (subSummary[key] || 0) + 1;
    const expected = expectedPlanSlugFromEnv(s.razorpay_plan_id);
    if (s.razorpay_plan_id && expected !== s.plan_slug) {
      subMismatches.push({
        workspace_id: maskId(s.workspace_id),
        plan_slug: s.plan_slug,
        razorpay_plan_id: maskId(s.razorpay_plan_id),
        expected_from_env: expected,
        status: s.subscription_status,
      });
    }
  }

  // 2. Invoices audit
  const invNumberCounts = new Map<string, number>();
  const mathMismatches: any[] = [];
  const missingCustomerSnapshot: any[] = [];
  const unexpectedTaxType: any[] = [];
  const withoutPayment: any[] = [];
  const decSwitchExamples: any[] = [];

  for (const inv of invoices) {
    invNumberCounts.set(inv.invoice_number, (invNumberCounts.get(inv.invoice_number) || 0) + 1);
    const subtotal = Number(inv.subtotal_paise || 0);
    const gst = Number(inv.gst_paise || 0);
    const credit = Number(inv.credit_applied_paise || 0);
    const total = Number(inv.total_paise || 0);
    if (subtotal + gst - credit !== total) {
      mathMismatches.push({
        invoice_number: maskId(inv.invoice_number),
        plan_slug: inv.plan_slug,
        subtotal_paise: subtotal,
        gst_paise: gst,
        credit_applied_paise: credit,
        total_paise: total,
        computed_subtotal_plus_gst_minus_credit: subtotal + gst - credit,
      });
    }
    const prof = profileByWs.get(inv.workspace_id);
    if (!inv.gstin_snapshot && !prof?.legal_name) {
      missingCustomerSnapshot.push(maskId(inv.invoice_number));
    }
    const pos = String(inv.place_of_supply || '').toUpperCase();
    if (pos === 'KA' || pos === 'KARNATAKA' || pos === 'MH' || pos === 'MAHARASHTRA') {
      unexpectedTaxType.push({
        invoice_number: maskId(inv.invoice_number),
        place_of_supply: inv.place_of_supply,
        note: 'Code treats KA (not MH) as intra-state CGST+SGST while supplier header says Mumbai, Maharashtra',
      });
    }
    if (!inv.razorpay_payment_id) {
      withoutPayment.push({
        invoice_number: maskId(inv.invoice_number),
        razorpay_invoice_id: maskId(inv.razorpay_invoice_id),
        total_paise: total,
      });
    }
    if (
      String(inv.issued_at || '').startsWith('2026-12-02') ||
      String(inv.issued_at || '').startsWith('2026-12-03') ||
      String(inv.issued_at || '').startsWith('2026-12-14')
    ) {
      decSwitchExamples.push({
        workspace_id: maskId(inv.workspace_id),
        invoice_number: maskId(inv.invoice_number),
        razorpay_invoice_id: maskId(inv.razorpay_invoice_id),
        razorpay_payment_id: maskId(inv.razorpay_payment_id),
        plan_slug: inv.plan_slug,
        subtotal_paise: subtotal,
        gst_paise: gst,
        credit_applied_paise: credit,
        total_paise: total,
        place_of_supply: inv.place_of_supply,
        gstin_snapshot: maskGstin(inv.gstin_snapshot),
        issued_at: inv.issued_at,
      });
    }
  }

  const duplicateInvoiceNumbers = Array.from(invNumberCounts.entries())
    .filter(([, c]) => c > 1)
    .map(([num, c]) => ({ invoice_number: maskId(num), count: c }));

  // 3. Webhooks
  const rzpEvents = rzpEvtRes.data || [];
  const opsEvents = webhookEvtsRes.data || [];
  const lastByType: Record<string, string> = {};
  let failedOpsWebhooks = 0;
  let invalidSigWebhooks = 0;
  for (const ev of opsEvents) {
    if (!lastByType[ev.event_type]) lastByType[ev.event_type] = ev.created_at;
    if (ev.error_message) failedOpsWebhooks++;
    if (ev.signature_valid === false) invalidSigWebhooks++;
  }
  for (const ev of rzpEvents) {
    if (!lastByType[ev.event_type]) lastByType[ev.event_type] = ev.processed_at;
  }

  // 4. Credit ledger anomalies
  const aiCredits = aiCredRes.data || [];
  const aiLedger = aiLedgerRes.data || [];
  const negativeBalances = aiCredits.filter((c: any) => Number(c.balance) < 0 || Number(c.reserved) < 0);
  const monthlyGrantsByPeriod = new Map<string, number>();
  for (const l of aiLedger) {
    if (l.tier === 'monthly_reset') {
      const ym = String(l.created_at || '').slice(0, 7);
      const k = `${l.workspace_id}:${ym}`;
      monthlyGrantsByPeriod.set(k, (monthlyGrantsByPeriod.get(k) || 0) + 1);
    }
  }
  const duplicateMonthlyGrants = Array.from(monthlyGrantsByPeriod.entries())
    .filter(([, c]) => c > 1)
    .map(([k, c]) => ({ key: maskId(k.split(':')[0]) + ':' + k.split(':')[1], count: c }));

  const auditSummary = (auditRes.data || []).map((a: any) => ({
    workspace_id: maskId(a.workspace_id),
    action: a.action,
    resource_id: maskId(a.resource_id),
    actor_email: maskEmail(a.actor_email),
    metadata: a.metadata,
    created_at: a.created_at,
  }));

  console.log(
    JSON.stringify(
      {
        subscriptions_count: subs.length,
        subscriptions_by_plan_status: subSummary,
        subscription_plan_mismatches: subMismatches,
        invoices_count: invoices.length,
        invoice_math_mismatches_count: mathMismatches.length,
        invoice_math_mismatches_sample: mathMismatches.slice(0, 5),
        duplicate_invoice_numbers: duplicateInvoiceNumbers,
        invoices_without_supplier_gstin_count: invoices.length, // supplier GSTIN is never stored/printed
        invoices_without_customer_snapshot_count: missingCustomerSnapshot.length,
        unexpected_tax_type_count: unexpectedTaxType.length,
        unexpected_tax_type_sample: unexpectedTaxType.slice(0, 5),
        invoices_without_payment_count: withoutPayment.length,
        invoices_without_payment_sample: withoutPayment.slice(0, 5),
        recent_dec_invoices: decSwitchExamples,
        billing_profiles_count: profiles.length,
        billing_profiles_with_credit_balance: profiles
          .filter((p: any) => Number(p.credit_balance_paise || 0) > 0)
          .map((p: any) => ({
            workspace_id: maskId(p.workspace_id),
            credit_balance_paise: p.credit_balance_paise,
            gstin: maskGstin(p.gstin),
            billing_state: p.billing_state,
          })),
        razorpay_webhook_events_count: rzpEvents.length,
        ops_billing_webhook_events_count: opsEvents.length,
        ops_failed_webhooks: failedOpsWebhooks,
        ops_invalid_sig_webhooks: invalidSigWebhooks,
        last_webhook_by_event_type: lastByType,
        ai_credits_workspaces_count: aiCredits.length,
        ai_credits_negative_balances: negativeBalances.length,
        ai_ledger_rows_sampled: aiLedger.length,
        duplicate_monthly_grants: duplicateMonthlyGrants,
        legacy_wallets_count: (walletRes.data || []).length,
        recent_billing_audit_logs: auditSummary.slice(0, 15),
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
