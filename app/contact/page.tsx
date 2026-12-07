import React from 'react';
import Link from 'next/link';
import { Building2, Mail, MapPin, Clock, ShieldCheck } from 'lucide-react';
import { LegalPageShell } from '@/components/email/LegalPageShell';

export const metadata = {
  title: 'Contact Us | ScalePods Sales Pod',
  description:
    'Official company details, registered operating address, billing support contact, and response SLA for ScalePods AI Infrastructure.',
};

export default function ContactPage() {
  return (
    <LegalPageShell
      title="Contact Us"
      subtitle="Support, billing inquiries, and legal correspondence for ScalePods Sales Pod."
      activePath="/contact"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-[#09090B] border border-white/[0.08] space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
            <Building2 className="w-4 h-4 text-blue-400 shrink-0" />
            <span>Legal Entity</span>
          </div>
          <div className="text-sm font-semibold text-white">ScalePods AI Infrastructure</div>
          <p className="text-xs text-zinc-400">Product: ScalePods Sales Pod (sales.scalepods.tech)</p>
        </div>

        <div className="p-4 rounded-xl bg-[#09090B] border border-white/[0.08] space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
            <Mail className="w-4 h-4 text-blue-400 shrink-0" />
            <span>Support &amp; Billing Email</span>
          </div>
          <a
            href="mailto:info@scalepods.tech"
            className="text-sm font-semibold text-blue-400 hover:text-blue-300 underline block"
          >
            info@scalepods.tech
          </a>
          <p className="text-xs text-zinc-400">Workspace support, GST invoices &amp; refund requests</p>
        </div>

        <div className="p-4 rounded-xl bg-[#09090B] border border-white/[0.08] space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
            <MapPin className="w-4 h-4 text-blue-400 shrink-0" />
            <span>Registered / Operating Address</span>
          </div>
          <div className="text-sm font-semibold text-white">Mumbai, Maharashtra, India</div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            503-A, 5th Floor, 159/161, Crescent House, Princess Dock, Near Dongri Police Station, Mumbai, Maharashtra 400009, India
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#09090B] border border-white/[0.08] space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
            <Clock className="w-4 h-4 text-blue-400 shrink-0" />
            <span>Business Hours &amp; Response SLA</span>
          </div>
          <div className="text-sm font-semibold text-white tabular-nums">1–2 Business Days</div>
          <p className="text-xs text-zinc-400">Mon–Fri, 9:30 AM – 6:30 PM IST (UTC+05:30)</p>
        </div>
      </div>

      <section className="space-y-2 pt-2 border-t border-white/[0.08]">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>Self-Service Compliance &amp; Billing Resources</span>
        </div>
        <p className="text-xs text-zinc-400">
          Review our{' '}
          <Link href="/refund-policy" className="text-blue-400 hover:text-blue-300 underline">
            Refund &amp; Cancellation Policy
          </Link>
          ,{' '}
          <Link href="/terms" className="text-blue-400 hover:text-blue-300 underline">
            Terms of Service
          </Link>
          ,{' '}
          <Link href="/privacy" className="text-blue-400 hover:text-blue-300 underline">
            Privacy Policy
          </Link>
          , or submit automated opt-out/data deletion requests in the{' '}
          <Link href="/privacy-center" className="text-blue-400 hover:text-blue-300 underline">
            Privacy &amp; Opt-Out Center
          </Link>
          .
        </p>
      </section>
    </LegalPageShell>
  );
}
