"use client";

import { useEffect, useState } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { Building2, Mail } from "lucide-react";
import SupabaseAiSettingsView from "@/components/email/SupabaseAiSettingsView";
import { AiPrompts } from "@/components/saas/ai-prompts";
import { PageHeader, Tabs } from "@/components/saas/ui";

/**
 * AI copilot settings for the whole app: one business profile, then each channel's own reply settings.
 * The channel tabs are the same settings the channels always had, saved in the same places.
 */
export type CopilotTab = "business" | "email" | "whatsapp";
const TABS: CopilotTab[] = ["business", "email", "whatsapp"];

export function CopilotPage() {
    const [tab, setTab] = useState<CopilotTab>("business");
    useEffect(() => {
        const read = () => {
            const h = window.location.hash.replace("#", "") as CopilotTab;
            if (TABS.includes(h)) setTab(h);
        };
        read();
        window.addEventListener("hashchange", read);
        return () => window.removeEventListener("hashchange", read);
    }, []);
    const go = (t: CopilotTab) => {
        setTab(t);
        history.replaceState(history.state, "", `#${t}`);
    };

    return (
        <div className="mx-auto w-full max-w-6xl space-y-5 pb-12">
            <PageHeader title="AI copilot" description="Tell the AI about your business once, then choose how it answers on each channel." />
            <Tabs
                value={tab}
                onChange={go}
                tabs={[
                    { value: "business", label: "Your business", icon: Building2 },
                    { value: "email", label: "Email replies", icon: Mail },
                    { value: "whatsapp", label: "WhatsApp replies", icon: FaWhatsapp },
                ]}
            />
            {/* the same styles these settings had inside the Email pages; kept mounted so edits survive a tab change */}
            <div className="email-app text-fg" style={{ background: "transparent" }} hidden={tab === "whatsapp"}>
                <SupabaseAiSettingsView part={tab === "whatsapp" ? null : tab} />
            </div>
            {tab === "whatsapp" && <AiPrompts floatingSave={false} />}
        </div>
    );
}
