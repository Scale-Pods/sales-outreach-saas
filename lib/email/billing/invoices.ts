import { createAdminClient } from '@/lib/email/supabase/admin';
import { BILLING_PLANS, BillingPlanSlug } from './plans';

export const INDIAN_GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export function isValidGstin(gstin: string): boolean {
  return INDIAN_GSTIN_REGEX.test(gstin.trim().toUpperCase());
}

export interface SafePaymentMethodMeta {
  payment_method_type: 'card' | 'upi' | 'emandate' | 'netbanking' | null;
  payment_method_label: string | null;
}

function maskVpa(vpa: string): string {
  const clean = vpa.trim();
  const [handle, domain] = clean.split('@');
  if (!handle || !domain) return 'UPI AutoPay';
  const visible = handle.slice(0, Math.min(3, handle.length));
  return `${visible}***@${domain}`;
}

/**
 * Extracts ONLY non-sensitive display metadata from a Razorpay payment entity.
 * Never persists raw PANs, full tokens, CVV, or unmasked personal bank identifiers.
 */
export function extractSafePaymentMetadata(payEntity: any): SafePaymentMethodMeta {
  if (!payEntity || typeof payEntity !== 'object') {
    return { payment_method_type: null, payment_method_label: null };
  }

  const rawMethod = String(payEntity.method || '').toLowerCase();
  if (rawMethod === 'card') {
    const network = payEntity.card?.network ? String(payEntity.card.network) : 'Card';
    const last4 = payEntity.card?.last4 ? String(payEntity.card.last4) : '';
    return {
      payment_method_type: 'card',
      payment_method_label: last4 ? `${network} ending ${last4}` : `${network} Card`,
    };
  }

  if (rawMethod === 'upi') {
    const vpa = payEntity.vpa || payEntity.upi?.vpa || '';
    return {
      payment_method_type: 'upi',
      payment_method_label: vpa ? `UPI AutoPay (${maskVpa(String(vpa))})` : 'UPI AutoPay',
    };
  }

  if (rawMethod === 'emandate') {
    const bank = payEntity.bank ? String(payEntity.bank) : 'Bank';
    return {
      payment_method_type: 'emandate',
      payment_method_label: `eMandate (${bank})`,
    };
  }

  if (rawMethod === 'netbanking') {
    const bank = payEntity.bank ? String(payEntity.bank) : 'Bank';
    return {
      payment_method_type: 'netbanking',
      payment_method_label: `NetBanking (${bank})`,
    };
  }

  return { payment_method_type: null, payment_method_label: null };
}

export interface GstBreakdown {
  subtotalPaise: number;
  gstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  isIntraStateKa: boolean;
  gstApplicable: boolean;
}

export function calculateGstBreakdown(
  totalPaise: number,
  billingState?: string | null,
  billingCountry?: string | null
): GstBreakdown {
  const safeTotal = Math.max(0, Math.round(totalPaise));
  const country = (billingCountry || 'IN').trim().toUpperCase();
  const stateNorm = (billingState || '').trim().toUpperCase();

  if (country !== 'IN' && country !== 'INDIA') {
    return {
      subtotalPaise: safeTotal,
      gstPaise: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      totalPaise: safeTotal,
      isIntraStateKa: false,
      gstApplicable: false,
    };
  }

  const subtotalPaise = Math.round(safeTotal / 1.18);
  const gstPaise = Math.max(0, safeTotal - subtotalPaise);
  const isIntraStateKa = stateNorm === 'KA' || stateNorm === 'KARNATAKA';

  const cgstPaise = isIntraStateKa ? Math.floor(gstPaise / 2) : 0;
  const sgstPaise = isIntraStateKa ? gstPaise - cgstPaise : 0;
  const igstPaise = isIntraStateKa ? 0 : gstPaise;

  return {
    subtotalPaise,
    gstPaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    totalPaise: safeTotal,
    isIntraStateKa,
    gstApplicable: true,
  };
}

export async function upsertWorkspaceInvoice(input: {
  workspaceId: string;
  planSlug: BillingPlanSlug;
  razorpayInvoiceId?: string | null;
  razorpayPaymentId?: string | null;
  totalPaise?: number;
  creditAppliedPaise?: number;
  status?: 'paid' | 'open' | 'failed';
  hostedUrl?: string | null;
  issuedAtIso?: string;
}): Promise<void> {
  const admin = createAdminClient();
  const plan = BILLING_PLANS[input.planSlug] || BILLING_PLANS.free;
  const chargePaise =
    typeof input.totalPaise === 'number' && input.totalPaise >= 0
      ? Math.round(input.totalPaise)
      : plan.pricePaise;

  if (chargePaise <= 0 && !input.razorpayPaymentId && !input.razorpayInvoiceId) {
    return;
  }

  const { data: profile } = await admin
    .from('workspace_billing_profiles')
    .select('gstin, billing_state, billing_country')
    .eq('workspace_id', input.workspaceId)
    .maybeSingle();

  const gst = calculateGstBreakdown(
    chargePaise,
    profile?.billing_state || null,
    profile?.billing_country || 'IN'
  );

  const issuedAt = input.issuedAtIso || new Date().toISOString();
  const ym = issuedAt.slice(0, 7).replace('-', '');
  const suffixSeed = (input.razorpayInvoiceId || input.razorpayPaymentId || Math.random().toString(36).slice(2, 10))
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-8)
    .toUpperCase();
  const invoiceNumber = `INV-${ym}-${suffixSeed}`;

  const row = {
    workspace_id: input.workspaceId,
    razorpay_invoice_id: input.razorpayInvoiceId || null,
    razorpay_payment_id: input.razorpayPaymentId || null,
    invoice_number: invoiceNumber,
    plan_slug: input.planSlug,
    subtotal_paise: gst.subtotalPaise,
    gst_paise: gst.gstPaise,
    credit_applied_paise: Math.max(0, Math.round(input.creditAppliedPaise || 0)),
    total_paise: gst.totalPaise,
    currency: 'INR',
    status: input.status || 'paid',
    gstin_snapshot: profile?.gstin || null,
    place_of_supply: profile?.billing_state || profile?.billing_country || 'India',
    hosted_url: input.hostedUrl || null,
    issued_at: issuedAt,
  };

  if (input.razorpayInvoiceId) {
    await admin
      .from('workspace_invoices')
      .upsert(row, { onConflict: 'razorpay_invoice_id', ignoreDuplicates: true });
    return;
  }

  if (input.razorpayPaymentId) {
    const { data: existing } = await admin
      .from('workspace_invoices')
      .select('id')
      .eq('workspace_id', input.workspaceId)
      .eq('razorpay_payment_id', input.razorpayPaymentId)
      .maybeSingle();
    if (existing) return;
  }

  await admin
    .from('workspace_invoices')
    .upsert(row, { onConflict: 'invoice_number', ignoreDuplicates: true });
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInrFromPaise(paise: number): string {
  const rupees = Number(paise || 0) / 100;
  return `₹${rupees.toFixed(2)}`;
}

export function renderGstInvoiceHtml(
  invoice: any,
  billingProfile: any,
  workspaceName: string
): string {
  const plan = BILLING_PLANS[(invoice.plan_slug as BillingPlanSlug) || 'free'] || BILLING_PLANS.free;
  const totalPaise = Number(invoice.total_paise || 0);
  const subtotalPaise = Number(invoice.subtotal_paise || 0);
  const gstPaise = Number(invoice.gst_paise || 0);
  const creditAppliedPaise = Number(invoice.credit_applied_paise || 0);
  const placeOfSupply = String(invoice.place_of_supply || billingProfile?.billing_state || 'India');
  const country = String(billingProfile?.billing_country || 'IN');
  const gst = calculateGstBreakdown(totalPaise, placeOfSupply, country);
  const effectiveCgst = gstPaise > 0 && gst.isIntraStateKa ? Math.floor(gstPaise / 2) : 0;
  const effectiveSgst = gstPaise > 0 && gst.isIntraStateKa ? gstPaise - effectiveCgst : 0;
  const effectiveIgst = gstPaise > 0 && !gst.isIntraStateKa ? gstPaise : 0;

  const customerName = escapeHtml(billingProfile?.legal_name || workspaceName || 'ScalePods Customer');
  const customerGstin = escapeHtml(invoice.gstin_snapshot || billingProfile?.gstin || 'Unregistered / B2C');
  const customerAddress = escapeHtml(billingProfile?.billing_address || 'Address not provided');
  const customerEmail = escapeHtml(billingProfile?.billing_email || '—');
  const issuedDate = new Date(invoice.issued_at || Date.now()).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Tax Invoice ${escapeHtml(invoice.invoice_number)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 32px 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #f4f4f5;
      color: #18181b;
    }
    .toolbar {
      max-width: 820px;
      margin: 0 auto 16px;
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    .btn {
      background: #2563eb;
      color: #fff;
      border: 0;
      border-radius: 8px;
      padding: 10px 16px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .sheet {
      max-width: 820px;
      margin: 0 auto;
      background: #fff;
      border: 1px solid #e4e4e7;
      border-radius: 12px;
      padding: 36px;
      box-shadow: 0 6px 24px rgba(0, 0, 0, 0.06);
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #18181b;
      padding-bottom: 20px;
      margin-bottom: 24px;
    }
    .brand { font-size: 20px; font-weight: 800; letter-spacing: -0.02em; }
    .muted { color: #52525b; font-size: 12px; line-height: 1.5; }
    .badge {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      background: #dcfce7;
      color: #166534;
    }
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 24px;
      margin-bottom: 28px;
    }
    .box h4 {
      margin: 0 0 8px;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #71717a;
    }
    .box p { margin: 2px 0; font-size: 13px; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 24px;
      font-size: 13px;
    }
    th {
      text-align: left;
      padding: 10px 12px;
      background: #f4f4f5;
      border-bottom: 1px solid #e4e4e7;
      font-size: 11px;
      text-transform: uppercase;
      color: #52525b;
    }
    td {
      padding: 12px;
      border-bottom: 1px solid #f4f4f5;
      vertical-align: top;
    }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .totals {
      margin-left: auto;
      width: 320px;
      font-size: 13px;
    }
    .totals-row {
      display: flex;
      justify-content: space-between;
      padding: 6px 0;
      border-bottom: 1px solid #f4f4f5;
    }
    .totals-grand {
      font-size: 15px;
      font-weight: 700;
      border-top: 2px solid #18181b;
      border-bottom: 0;
      padding-top: 10px;
      margin-top: 4px;
    }
    .footer {
      margin-top: 32px;
      padding-top: 16px;
      border-top: 1px solid #e4e4e7;
      font-size: 11px;
      color: #71717a;
      display: flex;
      justify-content: space-between;
    }
    @media print {
      body { background: #fff; padding: 0; }
      .toolbar { display: none; }
      .sheet { border: 0; box-shadow: none; padding: 16px; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button class="btn" onclick="window.print()">Print / Save PDF</button>
  </div>
  <div class="sheet">
    <div class="header">
      <div>
        <div class="brand">ScalePods LLP</div>
        <div class="muted">
          Tax Invoice &middot; SaaS Subscription Services (SAC: 998314)<br />
          Mumbai, Maharashtra, India<br />
          billing@scalepods.co
        </div>
      </div>
      <div style="text-align:right">
        <div style="font-size:18px;font-weight:700;margin-bottom:6px;">TAX INVOICE</div>
        <div class="muted">
          <strong>Invoice #:</strong> ${escapeHtml(invoice.invoice_number)}<br />
          <strong>Issued:</strong> ${escapeHtml(issuedDate)}<br />
          <span class="badge">${escapeHtml(invoice.status || 'paid')}</span>
        </div>
      </div>
    </div>

    <div class="grid">
      <div class="box">
        <h4>Billed To</h4>
        <p><strong>${customerName}</strong></p>
        <p class="muted">${customerAddress}</p>
        <p class="muted">State / Place of Supply: ${escapeHtml(placeOfSupply)} (${escapeHtml(country)})</p>
        <p class="muted">GSTIN: <strong>${customerGstin}</strong></p>
        <p class="muted">Email: ${customerEmail}</p>
      </div>
      <div class="box" style="text-align:right">
        <h4>Payment Reference</h4>
        <p class="muted"><strong>Payment ID:</strong> ${escapeHtml(invoice.razorpay_payment_id || '—')}</p>
        <p class="muted"><strong>Razorpay Invoice ID:</strong> ${escapeHtml(invoice.razorpay_invoice_id || '—')}</p>
        <p class="muted"><strong>Currency:</strong> ${escapeHtml(invoice.currency || 'INR')}</p>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th>Description</th>
          <th>SAC</th>
          <th class="num">Taxable Value</th>
          <th class="num">GST (18%)</th>
          <th class="num">Amount</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <strong>ScalePods Sales SaaS &mdash; ${escapeHtml(plan.name)} Plan</strong><br />
            <span class="muted">Monthly subscription (${escapeHtml(plan.slug)})</span>
          </td>
          <td>998314</td>
          <td class="num">${formatInrFromPaise(subtotalPaise)}</td>
          <td class="num">${formatInrFromPaise(gstPaise)}</td>
          <td class="num"><strong>${formatInrFromPaise(totalPaise)}</strong></td>
        </tr>
      </tbody>
    </table>

    <div class="totals">
      <div class="totals-row">
        <span>Taxable Subtotal</span>
        <span>${formatInrFromPaise(subtotalPaise)}</span>
      </div>
      ${
        effectiveCgst > 0 || effectiveSgst > 0
          ? `<div class="totals-row"><span>CGST (9%)</span><span>${formatInrFromPaise(effectiveCgst)}</span></div>
             <div class="totals-row"><span>SGST (9%)</span><span>${formatInrFromPaise(effectiveSgst)}</span></div>`
          : `<div class="totals-row"><span>IGST (18%)</span><span>${formatInrFromPaise(effectiveIgst)}</span></div>`
      }
      ${
        creditAppliedPaise > 0
          ? `<div class="totals-row"><span>Proration Credit Recorded</span><span>-${formatInrFromPaise(creditAppliedPaise)}</span></div>`
          : ''
      }
      <div class="totals-row totals-grand">
        <span>Total (${escapeHtml(invoice.currency || 'INR')})</span>
        <span>${formatInrFromPaise(totalPaise)}</span>
      </div>
    </div>

    <div class="footer">
      <span>Generated electronically by ScalePods Sales SaaS Billing.</span>
      <span>SAC 998314 &middot; Computer-generated invoice</span>
    </div>
  </div>
</body>
</html>`;
}
