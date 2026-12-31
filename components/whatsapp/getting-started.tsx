"use client";

import { cachedFetchJson } from "@/lib/email/client-cache";
import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Circle, Compass, X } from "lucide-react";
import { Button, Card } from "@/components/saas/ui";
import { useWhatsAppGuide } from "@/components/whatsapp/setup-guide";

/**
 * WhatsApp getting-started guide on the WhatsApp overview: each step links to where it's done, shows
 * a tick once the workspace has done it (checked on the server), and explains itself on hover.
 * Every step after connecting is optional; WhatsApp works on its own or next to email and voice.
 */
const STEPS: { id: string; title: string; href: string; why: string; optional?: boolean }[] = [
    { id: "connect", title: "Connect your WhatsApp Business number", href: "/dashboard/whatsapp/settings#connection", why: "Use a number no other ScalePods tool uses. Until then, one-to-one messages go from ScalePods' shared line." },
    {
        id: "payment",
        title: "Add a payment method in WhatsApp Manager",
        href: "/dashboard/whatsapp/settings#connection",
        why: "Meta bills the business directly for template messages. Skipped it while connecting? Add it any time from the Connection page, then press Check again.",
    },
    { id: "templates", title: "Get a template approved by Meta", href: "/dashboard/whatsapp/settings#templates", why: "WhatsApp only lets a business start a chat with an approved template. Approval usually takes minutes to a day." },
    { id: "leads", title: "Import leads with a phone number", href: "/dashboard/email?tab=leads", why: "Leads are shared by every channel. A file with only a phone column works; include the country code.", optional: true },
    { id: "knowledge", title: "Add what the AI may say", href: "/dashboard/whatsapp/settings#kb", why: "Documents, FAQs and a company brief keep AI replies accurate. Each reply uses only the parts that match the message.", optional: true },
    { id: "ai", title: "Set up AI replies", href: "/dashboard/whatsapp/settings#ai", why: "Choose the tone and triggers. Replies wait for your approval until you turn that off.", optional: true },
    { id: "alerts", title: "Choose reply alerts", href: "/dashboard/whatsapp/settings#alerts", why: "Get an e-mail when a lead sounds interested or uses a word you pick.", optional: true },
    { id: "campaign", title: "Create a WhatsApp campaign", href: "/dashboard/whatsapp/campaigns", why: "Send approved templates in order, inside the hours you choose. A reply stops the sequence for that lead.", optional: true },
    { id: "conversation", title: "Answer a reply in Conversations", href: "/dashboard/whatsapp/messages", why: "Reply freely for 24 hours after their last message, or take over to pause campaigns and AI replies.", optional: true },
];

export function WhatsAppGettingStarted() {
    const [d, setD] = useState<{ dismissed: boolean; steps: Record<string, boolean> } | null>(null);
    const [hidden, setHidden] = useState(false);
    const guide = useWhatsAppGuide();
    useEffect(() => {
        cachedFetchJson("/api/whatsapp/setup-status", { ttlMs: 3_000 })
            .then((j) => setD(j?.steps ? j : null))
            .catch(() => setD(null));
    }, []);
    if (!d || d.dismissed || hidden) return null;
    const done = STEPS.filter((s) => d.steps[s.id]).length;
    if (done === STEPS.length) return null;
    const dismiss = async () => {
        setHidden(true);
        await fetch("/api/workspace/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: "whatsapp.guide", value: { dismissed: true } }) }).catch(() => undefined);
    };
    return (
        <Card
            panel
            title={`Get WhatsApp outreach going · ${done} of ${STEPS.length} done`}
            description="Hover a step to see why it matters. To go live you need a number, a payment method, an approved template and a campaign with leads."
        >
            <ol className="grid gap-x-8 gap-y-1.5 md:grid-flow-col md:grid-rows-5">
                {STEPS.map((s) => {
                    const ok = d.steps[s.id];
                    return (
                        <li key={s.id} className="flex items-center gap-2.5 text-[13px]" title={s.why}>
                            {ok ? <CheckCircle2 size={16} className="text-success" /> : <Circle size={16} className="text-fg-3" />}
                            <Link href={s.href} className={ok ? "text-fg-3 line-through" : "text-fg hover:underline"}>
                                {s.title}
                            </Link>
                            {s.optional && !ok && <span className="text-[11px] text-fg-3">optional</span>}
                        </li>
                    );
                })}
            </ol>
            <div className="mt-3 flex flex-wrap justify-between gap-2">
                {guide ? (
                    <Button size="sm" variant="primary" icon={Compass} onClick={() => guide.openGuide()}>
                        Walk me through it
                    </Button>
                ) : (
                    <span />
                )}
                <Button size="sm" variant="ghost" icon={X} onClick={dismiss}>
                    Hide this guide
                </Button>
            </div>
        </Card>
    );
}
