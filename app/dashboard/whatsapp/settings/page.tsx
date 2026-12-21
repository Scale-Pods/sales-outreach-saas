"use client";

import { useEffect, useState } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { BookOpen, Bot, MessageSquareText, Plug } from "lucide-react";
import { Page, PageHeader, Tabs } from "@/components/saas/ui";
import { KnowledgeBase } from "@/components/saas/knowledge-base";
import { AiPrompts } from "@/components/saas/ai-prompts";
import { WhatsAppConnectionPanel, WhatsAppTemplatesPanel } from "@/components/whatsapp/connection-panel";

const ACCENT = "#10B981";
type TabKey = "connection" | "templates" | "kb" | "ai";

export default function WhatsAppSettingsPage() {
    const [tab, setTab] = useState<TabKey>("connection");
    useEffect(() => {
        const h = window.location.hash.replace("#", "") as TabKey;
        if (["connection", "templates", "kb", "ai"].includes(h)) setTab(h);
    }, []);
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
                title="WhatsApp channel setup"
                description="Connect the WhatsApp Business API, manage message templates and configure how the AI replies to customers."
            />
            <Tabs
                value={tab}
                onChange={go}
                tabs={[
                    { value: "connection", label: "Connection", icon: Plug },
                    { value: "templates", label: "Templates", icon: MessageSquareText },
                    { value: "kb", label: "Knowledge base", icon: BookOpen },
                    { value: "ai", label: "AI replies", icon: Bot },
                ]}
            />
            {tab === "connection" && <WhatsAppConnectionPanel />}
            {tab === "templates" && <WhatsAppTemplatesPanel />}
            {tab === "kb" && <KnowledgeBase channel="whatsapp" accent={ACCENT} />}
            {tab === "ai" && <AiPrompts channel="whatsapp" accent={ACCENT} />}
        </Page>
    );
}

