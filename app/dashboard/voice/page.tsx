"use client";

import { LayoutDashboard, ListChecks, Rocket, Wand2 } from "lucide-react";
import { Button, Page, PageHeader } from "@/components/saas/ui";
import { VoiceStats } from "@/components/voice-campaigns/voice-stats";

/** Voice overview — live numbers from this workspace's campaign and test calls (Supabase). */
export default function VoiceOverviewPage() {
    return (
        <Page>
            <PageHeader
                icon={LayoutDashboard}
                accent="#A78BFA"
                eyebrow="Voice · Overview"
                title="Voice overview"
                description="Calls placed by your AI agents, how many connected, real conversations and AI sentiment — updated every 15 seconds."
                actions={
                    <>
                        <Button variant="secondary" icon={Wand2} href="/dashboard/voice/setup#agents">Agent studio</Button>
                        <Button variant="secondary" icon={ListChecks} href="/dashboard/voice/logs">Call logs</Button>
                        <Button variant="primary" icon={Rocket} href="/dashboard/voice/campaigns">Campaigns</Button>
                    </>
                }
            />
            <VoiceStats />
        </Page>
    );
}
