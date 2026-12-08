import Link from "next/link";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { FaEnvelope } from "react-icons/fa";
import {
    ArrowUpRight,
    Ban,
    CreditCard,
    FileSignature,
    Gavel,
    LifeBuoy,
    Lock,
    Server,
    ShieldAlert,
    UserRound,
} from "lucide-react";
import { PublicShell } from "@/components/marketing/public-shell";

const BLUE = "#0066FF";
const GREEN = "#00C48C";

const SECTIONS: { id: string; number: string; title: string; icon: any }[] = [
    { id: "acceptance", number: "01", title: "Acceptance of terms", icon: FileSignature },
    { id: "accounts", number: "02", title: "Accounts and access", icon: UserRound },
    { id: "acceptable-use", number: "03", title: "Acceptable use", icon: Ban },
    { id: "billing", number: "04", title: "Subscriptions and billing", icon: CreditCard },
    { id: "ip", number: "05", title: "Intellectual property", icon: Lock },
    { id: "availability", number: "06", title: "Service availability", icon: Server },
    { id: "termination", number: "07", title: "Termination", icon: ShieldAlert },
    { id: "liability", number: "08", title: "Limitation of liability", icon: Gavel },
    { id: "contact", number: "09", title: "Contact us", icon: FaEnvelope },
];

function TermsSection({ id, number, title, icon: Icon, children }: { id: string; number: string; title: string; icon: any; children: ReactNode }) {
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

export default function TermsPage() {
    return (
        <PublicShell>
            <div className="mx-auto max-w-5xl px-4 pb-24 pt-14 sm:px-6 sm:pt-16">
                {/* Header */}
                <div className="max-w-3xl">
                    <div
                        className="mb-5 inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em]"
                        style={{ color: "#8FC5FF", background: "rgba(0,102,255,0.10)", border: "1px solid rgba(0,102,255,0.22)" }}
                    >
                        <FileSignature size={13} /> Legal
                    </div>
                    <h1 className="text-[34px] font-semibold leading-[1.1] tracking-[-0.04em] sm:text-[46px]">Terms of Service</h1>
                    <p className="mt-3 text-[13px]" style={{ color: "rgba(235,238,245,0.45)" }}>
                        Last updated: November 23, 2026
                    </p>
                    <p className="mt-5 text-[15px] leading-relaxed" style={{ color: "rgba(235,238,245,0.58)" }}>
                        These terms govern your use of ScalePods Sales OS, operated by <strong className="font-semibold text-white">Scalepods LLP</strong>, our sales engagement workspace for email, WhatsApp and AI voice outreach. By creating an account or using the platform you agree to them, so please read them carefully.
                    </p>
                </div>

                {/* Contents */}
                <div className="mt-10 rounded-xl p-5 sm:p-6" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
                    <div className="mb-3 text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "rgba(235,238,245,0.38)" }}>In these terms</div>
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
                    <TermsSection id="acceptance" number="01" title="Acceptance of terms" icon={FileSignature}>
                        <p>
                            By accessing or using ScalePods Sales OS, you confirm that you are at least 18 years old, have the authority to enter into these terms, and accept them on behalf of yourself and any organisation you represent. If you do not agree, do not use the service.
                        </p>
                        <p>
                            We may update these terms from time to time. When we do, we will revise the “Last updated” date above and, for material changes, notify active customers by email before the changes take effect.
                        </p>
                    </TermsSection>

                    <TermsSection id="accounts" number="02" title="Accounts and access" icon={UserRound}>
                        <p>
                            You are responsible for providing accurate account information, keeping your password secure and managing access for teammates you invite. Any activity that happens under your account is your responsibility.
                        </p>
                        <p>
                            Notify us promptly at <a href="mailto:support@scalepods.co" className="font-medium text-white hover:underline">support@scalepods.co</a> if you suspect unauthorised access. We may suspend a workspace where we reasonably believe its security has been compromised.
                        </p>
                    </TermsSection>

                    <TermsSection id="acceptable-use" number="03" title="Acceptable use" icon={Ban}>
                        <p>You agree not to use the service to:</p>
                        <ul className="list-disc space-y-2 pl-5">
                            <li>send unsolicited bulk messages, spam or messages that violate anti-spam or marketing laws;</li>
                            <li>contact individuals without a lawful basis or ignore opt-out and unsubscribe requests;</li>
                            <li>harass, threaten, defame or discriminate against others;</li>
                            <li>upload malware, attempt to gain unauthorised access, or interfere with the service or other users;</li>
                            <li>scrape, resell or commercially exploit the platform or its content without permission;</li>
                            <li>use the service to store or distribute illegal, infringing or harmful material.</li>
                        </ul>
                        <p>
                            You are responsible for the leads you import, the messages you send and the consent you have obtained. We may investigate reported abuse and suspend accounts that breach this section.
                        </p>
                    </TermsSection>

                    <TermsSection id="billing" number="04" title="Subscriptions and billing" icon={CreditCard}>
                        <p>
                            Paid plans are billed monthly or annually in advance. Your subscription renews automatically at the end of each billing period until you cancel. Prices are shown at checkout and in your workspace settings, and may change with at least 30 days&apos; notice before your next renewal.
                        </p>
                        <p>
                            Trials run for the period stated at sign-up. Unless you cancel before the trial ends, we may charge the plan you selected. Fees are non-refundable except where required by law or where we agree otherwise in writing. You can cancel at any time from your billing settings; cancellation takes effect at the end of the current period.
                        </p>
                        <p>
                            Usage limits such as email sends, WhatsApp messages and voice minutes are defined per plan. Exceeding a limit may pause sending until the next period or require an upgrade; we will notify you before this happens where practical.
                        </p>
                    </TermsSection>

                    <TermsSection id="ip" number="05" title="Intellectual property" icon={Lock}>
                        <p>
                            ScalePods and its licensors own the platform, software, design, documentation and brand assets. We grant you a limited, non-exclusive, non-transferable right to use the service for your internal business purposes during your subscription.
                        </p>
                        <p>
                            You retain ownership of the leads, messages and other content you upload. You grant us a licence to host and process that content solely to provide, secure and support the service. Feedback you send us may be used without restriction or obligation.
                        </p>
                    </TermsSection>

                    <TermsSection id="availability" number="06" title="Service availability" icon={Server}>
                        <p>
                            We aim to keep the service available and secure, but access may be interrupted by maintenance, upstream provider issues or events outside our control. We work to restore service quickly and publish incident updates on our <Link href="/dashboard/status" className="font-medium text-white hover:underline">status page</Link>.
                        </p>
                        <p>
                            The service is provided on an “as is” basis. Except where a service level agreement is agreed in writing, we do not guarantee uninterrupted or error-free operation.
                        </p>
                    </TermsSection>

                    <TermsSection id="termination" number="07" title="Termination" icon={ShieldAlert}>
                        <p>
                            You may close your workspace at any time. We may suspend or terminate access if you materially breach these terms, fail to pay fees, or if continued provision would create legal or security risk.
                        </p>
                        <p>
                            On termination, your right to use the service ends. Data export remains available for the period described in our Privacy Policy, after which workspace data is deleted in line with our retention practices. Sections that by their nature should survive — including payment obligations, intellectual property, disclaimers and liability limits — survive termination.
                        </p>
                    </TermsSection>

                    <TermsSection id="liability" number="08" title="Limitation of liability" icon={Gavel}>
                        <p>
                            To the fullest extent permitted by law, ScalePods and its suppliers are not liable for indirect, incidental, special or consequential damages, or for lost profits, revenue or data arising from use of the service.
                        </p>
                        <p>
                            Our aggregate liability for claims relating to the service is limited to the amount you paid us in the twelve months before the claim arose. Nothing in these terms limits liability for fraud, wilful misconduct, death or personal injury caused by negligence, or any other liability that cannot lawfully be limited.
                        </p>
                        <p>
                            These terms are governed by applicable law, and any dispute will be handled in accordance with mandatory consumer protections in your jurisdiction.
                        </p>
                    </TermsSection>

                    <TermsSection id="contact" number="09" title="Contact us" icon={FaEnvelope}>
                        <p>
                            If you have a question about these terms or need help with your account, our team is happy to assist.
                        </p>
                        <div className="mt-1 flex flex-col gap-3 rounded-xl p-5 sm:flex-row sm:items-center sm:justify-between" style={{ background: `${BLUE}0D`, border: `1px solid ${BLUE}2A` }}>
                            <div>
                                <div className="text-[13px] font-semibold">Scalepods LLP legal &amp; support</div>
                                <a href="mailto:support@scalepods.co" className="text-[13px] hover:underline" style={{ color: "#8FC5FF" }}>support@scalepods.co</a>
                            </div>
                            <div className="flex items-center gap-4 text-[12px] font-medium">
                                <Link href="/dashboard/support" className="inline-flex items-center gap-1.5 text-white hover:underline">
                                    <LifeBuoy size={13} /> Support
                                </Link>
                                <Link href="/privacy" className="inline-flex items-center gap-1.5 hover:underline" style={{ color: GREEN }}>
                                    Privacy policy <ArrowUpRight size={12} />
                                </Link>
                            </div>
                        </div>
                    </TermsSection>
                </div>
            </div>
        </PublicShell>
    );
}
