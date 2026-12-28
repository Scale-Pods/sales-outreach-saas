"use client";

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Tabs } from "@/components/saas/ui";
import { AllLeads } from "@/components/outreach/all-leads";
import { usePersistentState } from "@/lib/saas/store";
import { ALL_CHANNELS, CHANNELS_KEY } from "@/lib/outreach/channels";
import VoiceLeads from "./voice-leads";

/** One Leads page for every channel. Call results stay on their own tab, as they were. */
export default function LeadsPage() {
    return (
        <Suspense fallback={null}>
            <Leads />
        </Suspense>
    );
}

function Leads() {
    const router = useRouter();
    const wanted = useSearchParams().get("tab");
    const [channels] = usePersistentState(CHANNELS_KEY, ALL_CHANNELS);
    const messaging = channels.email || channels.whatsapp;
    // a workspace that only calls sees the page it had
    const tab = !messaging && channels.voice ? "voice" : wanted === "voice" && channels.voice ? "voice" : "all";

    return (
        <div className="space-y-4">
            {channels.voice && messaging && (
                <div className="mx-auto w-full max-w-7xl">
                    <Tabs
                        value={tab}
                        onChange={(t) => router.replace(t === "voice" ? "/dashboard/leads?tab=voice" : "/dashboard/leads")}
                        tabs={[
                            { value: "all", label: "All leads" },
                            { value: "voice", label: "Call results" },
                        ]}
                    />
                </div>
            )}
            {tab === "voice" ? <VoiceLeads /> : <AllLeads />}
        </div>
    );
}
