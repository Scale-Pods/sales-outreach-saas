"use client";

import { useEffect, useState } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { BellRing, BookOpen, Bot, MessageSquareText, Plug } from "lucide-react";
import { Page, PageHeader, Tabs } from "@/components/saas/ui";
import { WhatsAppKnowledge } from "@/components/whatsapp/knowledge";
import { AiPrompts } from "@/components/saas/ai-prompts";
import { WhatsAppConnectionPanel, WhatsAppTemplatesPanel } from "@/components/whatsapp/connection-panel";
import { WhatsAppAlertsPanel } from "@/components/whatsapp/alerts-panel";
import { SendingRulesCard } from "@/components/whatsapp/sending-rules";
import { useWaGuideShow } from "@/lib/whatsapp/guide/bus";

const ACCENT = "#10B981";
type TabKey = "connection" | "templates" | "kb" | "ai" | "alerts";

export default function WhatsAppSettingsPage() {
    const [tab, setTab] = useState<TabKey>("connection");
    useEffect(() => {
        const h = window.location.hash.replace("#", "") as TabKey;
        if (["connection", "templates", "kb", "ai", "alerts"].includes(h)) setTab(h);
    }, []);
    // the setup guide changes tabs while this page is already open
    useWaGuideShow(({ tab: wanted }) => {
        if (wanted && ["connection", "templates", "kb", "ai", "alerts"].includes(wanted)) setTab(wanted as TabKey);
    });
    const go = (t: TabKey) => {
        setTab(t);
        history.replaceState(null, "", `#${t}`);
    };

    return (
        <Page>
            <PageHeader
                icon={FaWhatsapp}
                accent={ACCENT}
                eyebrow="WhatsApp · Settings"
                title="WhatsApp settings"
                description="Connect your number, create the messages WhatsApp has to approve, and choose how the AI replies."
            />
            <Tabs
                variant="line"
                value={tab}
                onChange={go}
                tabs={[
                    { value: "connection", label: "Connection", icon: Plug },
                    { value: "templates", label: "Templates", icon: MessageSquareText },
                    { value: "kb", label: "What the AI knows", icon: BookOpen },
                    { value: "ai", label: "AI replies", icon: Bot },
                    { value: "alerts", label: "Alerts", icon: BellRing },
                ]}
            />
            {tab === "connection" && (
                <>
                    <WhatsAppConnectionPanel />
                    <SendingRulesCard />
                </>
            )}
            {tab === "templates" && <WhatsAppTemplatesPanel />}
            {tab === "kb" && <WhatsAppKnowledge accent={ACCENT} />}
            {tab === "ai" && (
                <div data-guide="wa-ai-settings">
                    <AiPrompts />
                </div>
            )}
            {tab === "alerts" && (
                <div data-guide="wa-alerts">
                    <WhatsAppAlertsPanel />
                </div>
            )}
        </Page>
    );
}

