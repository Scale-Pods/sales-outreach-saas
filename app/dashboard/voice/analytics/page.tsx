"use client";

import { BarChart3 } from "lucide-react";
import { Page, PageHeader } from "@/components/saas/ui";
import { VoiceStats } from "@/components/voice/campaigns/voice-stats";

/** Voice analytics — per day, sentiment, per campaign and per agent (real calls only). */
export default function VoiceAnalyticsPage() {
    return (
        <Page>
            <PageHeader icon={BarChart3} accent="#A78BFA" eyebrow="Voice · Analytics" title="Voice analytics" description="Connection rate, sentiment and real conversations per campaign and per agent." />
            <VoiceStats detailed />
        </Page>
    );
}
