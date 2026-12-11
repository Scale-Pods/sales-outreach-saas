import Link from "next/link";
import { PublicShell } from "@/components/marketing/public-shell";
import { COMPANY } from "@/lib/legal/company";
import { LEGAL_DOCS } from "@/lib/legal/docs";

export const metadata = { title: "Legal and privacy · ScalePods" };

const EXTRA = [
    { path: "/refund-policy", title: "Refund Policy", summary: "Cancellations, refunds and timelines." },
    { path: "/privacy-center", title: "Privacy Center", summary: "Opt out, or ask for your data to be deleted or shared with you." },
    { path: "/contact", title: "Contact", summary: "Company details and how to reach us." },
];

export default function LegalIndex() {
    return (
        <PublicShell>
            <div className="mx-auto max-w-5xl px-4 pb-20 pt-10 sm:px-6">
                <h1 className="text-[30px] font-semibold tracking-[-0.03em] sm:text-[38px]">Legal and privacy</h1>
                <p className="mt-2 text-[14px] text-fg-2">Policies for {COMPANY.product}, operated by {COMPANY.legalName}. Last updated {COMPANY.updated}.</p>
                <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {[...LEGAL_DOCS, ...EXTRA].map((d) => (
                        <li key={d.path}>
                            <Link href={d.path} className="glass block h-full rounded-xl p-4 transition-colors hover:bg-tint/[0.05]">
                                <span className="block text-[14px] font-semibold text-fg">{d.title}</span>
                                <span className="mt-1 block text-[12.5px] leading-relaxed text-fg-3">{d.summary}</span>
                            </Link>
                        </li>
                    ))}
                </ul>
            </div>
        </PublicShell>
    );
}
