"use client";

import dynamic from "next/dynamic";
import { Inter, JetBrains_Mono } from "next/font/google";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const jetbrainsMono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

const Campaigns = dynamic(() => import("@/components/email/SupabaseCampaignsView").then((m) => m.SupabaseCampaignsView), {
    ssr: false,
    loading: () => <p className="py-24 text-center text-sm text-fg-3">Opening the email editor…</p>,
});

/** The email campaign editor itself, on this outreach's email campaign: sequence flow, preview, test send, focus view. */
export function EmailEditor({ campaignId, onExit, onAddLeads }: { campaignId: string; onExit: () => void; onAddLeads: () => void }) {
    return (
        <div className={`email-app ${inter.variable} ${jetbrainsMono.variable} rounded-2xl bg-canvas text-fg`}>
            <Campaigns embedded={{ campaignId, onExit, onAddLeads }} />
        </div>
    );
}
