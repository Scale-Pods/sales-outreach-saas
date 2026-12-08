import React from 'react';
import Link from 'next/link';
import { LegalPageShell } from '@/components/email/LegalPageShell';

export const metadata = {
  title: 'Refund & Cancellation Policy | ScalePods Sales Pod',
  description:
    'Subscription cancellation, proration, and 5–7 business day Razorpay refund policy for ScalePods Sales Pod (Scalepods LLP).',
};

export default function RefundPolicyPage() {
  return (
    <LegalPageShell
      title="Refund & Cancellation Policy"
      subtitle="Clear subscription cancellation, plan change, and refund terms for ScalePods Sales Pod (Scalepods LLP)."
      activePath="/refund-policy"
    >
      <section className="space-y-2">
        <h2 className="text-base font-semibold text-white">1. Subscription Cancellation</h2>
        <p>
          You may cancel your paid ScalePods Sales Pod subscription at any time directly from{' '}
          <strong className="text-white">Settings → Billing &amp; Plans</strong> inside your workspace:
        </p>
        <ul className="list-disc pl-5 space-y-1 text-zinc-300">
          <li>
            <strong className="text-white">Cancel at End of Cycle:</strong> Your recurring Razorpay autopay mandate
            stops immediately, and your workspace retains full paid quotas until the end of the current billing
            period with zero further charges.
          </li>
          <li>
            <strong className="text-white">Cancel Immediately:</strong> Ends the active mandate right away and
            reverts workspace limits to the Free tier.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-white">2. Refund Eligibility</h2>
        <p>Refunds are evaluated promptly and issued under the following circumstances:</p>
        <ul className="list-disc pl-5 space-y-1 text-zinc-300">
          <li>
            <strong className="text-white">Duplicate Charges or Billing Errors:</strong> Any duplicate debit or
            verified payment processing error is refunded in full.
          </li>
          <li>
            <strong className="text-white">7-Day Initial Subscription Guarantee:</strong> First-time paid
            subscribers may request a full refund within <strong className="text-white">7 calendar days</strong> of
            initial purchase if the workspace has not exhausted material outbound sending or verification quotas.
          </li>
          <li>
            Partial-month refunds are not issued for mid-cycle cancellations after the 7-day window; instead, full
            paid access continues through the remainder of the paid cycle.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-white">3. How to Request a Refund &amp; Timeline</h2>
        <p>
          To request a refund, email{' '}
          <a href="mailto:info@scalepods.tech" className="text-blue-400 hover:text-blue-300 underline">
            info@scalepods.tech
          </a>{' '}
          from your workspace owner email with your workspace name and Razorpay payment or invoice number (visible
          under <strong className="text-white">Settings → Billing &amp; Plans → GST Tax Invoices</strong>).
        </p>
        <p>
          Approved refunds are initiated via Razorpay and credited back to your original payment method within{' '}
          <strong className="text-white">5–7 business days</strong> (subject to issuing bank or card network settlement
          timelines).
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-white">4. Upgrades, Downgrades &amp; Proration</h2>
        <p>
          Mid-cycle plan upgrades unlock higher quotas immediately and automatically calculate usage-adjusted
          proration credit for remaining cycle days and unused send quota, while replacing your previous Razorpay
          mandate to prevent double billing. Scheduled downgrades take effect cleanly at the start of the next
          billing cycle. For billing assistance, see{' '}
          <Link href="/contact" className="text-blue-400 hover:text-blue-300 underline">
            Contact Us
          </Link>
          .
        </p>
      </section>
    </LegalPageShell>
  );
}
