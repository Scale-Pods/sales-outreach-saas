import Link from "next/link";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { FaEnvelope } from "react-icons/fa";
import {
    ArrowUpRight,
    Cookie,
    Database,
    FileText,
    Globe2,
    Lock,
    ShieldCheck,
    UserCheck,
    Users,
} from "lucide-react";
import { PublicShell } from "@/components/marketing/public-shell";

const BLUE = "#0066FF";
const GREEN = "#00C48C";

const SECTIONS: { id: string; number: string; title: string; icon: any }[] = [
    { id: "information", number: "01", title: "Information we collect", icon: Database },
    { id: "use", number: "02", title: "How we use information", icon: FileText },
    { id: "sharing", number: "03", title: "How we share data", icon: Users },
    { id: "retention", number: "04", title: "Data retention", icon: Globe2 },
    { id: "security", number: "05", title: "Security", icon: Lock },
    { id: "rights", number: "06", title: "Your rights and choices", icon: UserCheck },
    { id: "cookies", number: "07", title: "Cookies and analytics", icon: Cookie },
    { id: "contact", number: "08", title: "Contact us", icon: FaEnvelope },
];

function PolicySection({ id, number, title, icon: Icon, children }: { id: string; number: string; title: string; icon: any; children: ReactNode }) {
    return (
        <section id={id} className="scroll-mt-24 border-t pt-9" style={{ borderColor: "rgba(255,255,255,0.07)" }}>
            <div className="mb-4 flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg" style={{ background: `${BLUE}1A`, color: "#8FC5FF", border: `1px solid ${BLUE}33` }}>
                    <Icon size={17} />
                </span>
                <h2 className="text-[19px] font-semibold tracking-[-0.025em]">
                    <span className="mr-2 text-[12px] font-semibold" style={{ color: GREEN }}>{number}</span>
                    {title}
                </h2>
            </div>
            <div className="space-y-4 pl-0 text-[14px] leading-[1.8] sm:pl-12" style={{ color: "rgba(235,238,245,0.62)" }}>
                {children}
            </div>
        </section>
    );
}

export default function PrivacyPage() {
    return (
        <PublicShell>
            <div className="mx-auto max-w-5xl px-4 pb-24 pt-14 sm:px-6 sm:pt-16">
                {/* Header */}
                <div className="max-w-3xl">
                    <div
                        className="mb-5 inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em]"
                        style={{ color: GREEN, background: "rgba(0,196,140,0.10)", border: "1px solid rgba(0,196,140,0.24)" }}
                    >
                        <ShieldCheck size={13} /> Legal
                    </div>
                    <h1 className="text-[34px] font-semibold leading-[1.1] tracking-[-0.04em] sm:text-[46px]">Privacy Policy</h1>
                    <p className="mt-3 text-[13px]" style={{ color: "rgba(235,238,245,0.45)" }}>
                        Last updated: November 23, 2026
                    </p>
                    <p className="mt-5 text-[15px] leading-relaxed" style={{ color: "rgba(235,238,245,0.58)" }}>
                        This policy explains what information ScalePods Sales OS, operated by <strong className="font-semibold text-white">Scalepods LLP</strong>, collects when you use our sales engagement workspace, why we use it, and the controls you have over it. We keep it written in plain language and we will let you know if anything material changes.
                    </p>
                </div>

                {/* Contents */}
                <div className="mt-10 rounded-xl p-5 sm:p-6" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
                    <div className="mb-3 text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "rgba(235,238,245,0.38)" }}>In this policy</div>
                    <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                        {SECTIONS.map((section) => (
                            <a key={section.id} href={`#${section.id}`} className="text-[13px] transition-colors hover:text-white" style={{ color: "rgba(235,238,245,0.54)" }}>
                                {section.number}. {section.title}
                            </a>
                        ))}
                    </div>
                </div>

                {/* Sections */}
                <div className="mt-12 flex flex-col gap-10">
                    <PolicySection id="information" number="01" title="Information we collect" icon={Database}>
                        <p>
                            <strong className="font-semibold text-white/90">Account and workspace data.</strong> When you create an account we collect your name, work email address, company name, password hash and workspace settings. If you invite teammates, we store the details needed to give them access.
                        </p>
                        <p>
                            <strong className="font-semibold text-white/90">Lead and conversation data.</strong> We store the leads you import or create, their contact details, custom fields, tags and the full history of email, WhatsApp and voice interactions generated through the platform, including message content, call transcripts and outcomes.
                        </p>
                        <p>
                            <strong className="font-semibold text-white/90">Usage and technical data.</strong> We collect IP addresses, browser and device information, timestamps, feature usage and performance logs to keep the service secure, debug issues and understand which features are useful.
                        </p>
                        <p>
                            <strong className="font-semibold text-white/90">Billing data.</strong> Plan selections, invoices and payment status are handled by our payment provider. We do not store full card numbers on our systems.
                        </p>
                    </PolicySection>

                    <PolicySection id="use" number="02" title="How we use information" icon={FileText}>
                        <p>We use the information above to:</p>
                        <ul className="list-disc space-y-2 pl-5">
                            <li>provide, operate and maintain the Sales OS workspace and its channels;</li>
                            <li>run sequences, deliver messages, record replies and generate reports;</li>
                            <li>authenticate users, enforce permissions and prevent abuse;</li>
                            <li>process subscriptions, send invoices and manage trials;</li>
                            <li>respond to support requests and send service announcements;</li>
                            <li>improve reliability, security and product features through aggregated usage analysis.</li>
                        </ul>
                        <p>
                            We do not sell your personal information, and we do not use lead data you upload to train third-party models.
                        </p>
                    </PolicySection>

                    <PolicySection id="sharing" number="03" title="How we share data" icon={Users}>
                        <p>We only share data where it is needed to run the service or where the law requires it:</p>
                        <ul className="list-disc space-y-2 pl-5">
                            <li><strong className="font-semibold text-white/90">Service providers.</strong> Hosting, email delivery, WhatsApp Business API, voice agents, analytics and payment processors act on our instructions under data processing agreements.</li>
                            <li><strong className="font-semibold text-white/90">Within your workspace.</strong> Teammates you invite can see leads, conversations and reports according to the roles you assign.</li>
                            <li><strong className="font-semibold text-white/90">Legal requests.</strong> We may disclose information if required by law, court order or a valid government request, and will notify you where we are permitted to do so.</li>
                            <li><strong className="font-semibold text-white/90">Business transfers.</strong> If ScalePods is involved in a merger, acquisition or sale of assets, data may be transferred as part of that transaction, subject to this policy.</li>
                        </ul>
                    </PolicySection>

                    <PolicySection id="retention" number="04" title="Data retention" icon={Globe2}>
                        <p>
                            We keep account and workspace data for as long as your subscription is active. After cancellation, workspace data remains available for export for 30 days and is then deleted from active systems within a further 30 days, except where retention is required by law or for fraud prevention.
                        </p>
                        <p>
                            Backups are rotated on a short cycle and overwritten in the ordinary course of operations. Aggregated, non-identifying usage statistics may be retained indefinitely to help us improve the product.
                        </p>
                    </PolicySection>

                    <PolicySection id="security" number="05" title="Security" icon={Lock}>
                        <p>
                            We use encryption in transit and at rest, role-based access control, audit logging for sensitive actions and least-privilege access for our staff. API keys are scoped to workspaces and can be rotated at any time in Settings.
                        </p>
                        <p>
                            No system is completely secure. If we detect a breach affecting your data, we will investigate, contain it and notify affected customers and regulators as required by applicable law.
                        </p>
                    </PolicySection>

                    <PolicySection id="rights" number="06" title="Your rights and choices" icon={UserCheck}>
                        <p>Depending on where you live, you may have the right to:</p>
                        <ul className="list-disc space-y-2 pl-5">
                            <li>access, correct or export the personal data we hold about you;</li>
                            <li>ask us to delete data, subject to legal retention requirements;</li>
                            <li>object to or restrict certain processing activities;</li>
                            <li>withdraw consent where processing is based on consent;</li>
                            <li>lodge a complaint with your local data protection authority.</li>
                        </ul>
                        <p>
                            To exercise any of these rights, email <a href="mailto:support@scalepods.co" className="font-medium text-white hover:underline">support@scalepods.co</a>. We will verify your identity and respond within the timeframe required by law. If you manage leads on behalf of a company, that company may act as the controller and we will direct your request to them where appropriate.
                        </p>
                    </PolicySection>

                    <PolicySection id="cookies" number="07" title="Cookies and analytics" icon={Cookie}>
                        <p>
                            We use essential cookies to keep you signed in and protect your session. We also use a small set of analytics cookies to understand how the dashboard is used and to improve navigation. These analytics are aggregated wherever possible.
                        </p>
                        <p>
                            You can block or delete cookies in your browser settings, although some parts of the app may no longer work as expected. Our marketing pages do not use advertising trackers.
                        </p>
                    </PolicySection>

                    <PolicySection id="contact" number="08" title="Contact us" icon={FaEnvelope}>
                        <p>
                            Questions about this policy, a data request, or a privacy concern? Reach our team and we will get back to you.
                        </p>
                        <div className="mt-1 flex flex-col gap-3 rounded-xl p-5 sm:flex-row sm:items-center sm:justify-between" style={{ background: `${BLUE}0D`, border: `1px solid ${BLUE}2A` }}>
                            <div>
                                <div className="text-[13px] font-semibold">Scalepods LLP privacy team</div>
                                <a href="mailto:support@scalepods.co" className="text-[13px] hover:underline" style={{ color: "#8FC5FF" }}>support@scalepods.co</a>
                            </div>
                            <Link href="/dashboard/support" className="inline-flex items-center gap-1.5 text-[12px] font-medium text-white hover:underline">
                                Open a support ticket <ArrowUpRight size={13} />
                            </Link>
                        </div>
                    </PolicySection>
                </div>
            </div>
        </PublicShell>
    );
}
