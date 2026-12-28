"use client";

import { useCallback, useEffect, useState } from "react";
import { CampaignEditor } from "@/components/whatsapp/campaign-editor";
import { toDraft, type Campaign } from "@/components/whatsapp/campaigns";
import { Button, Callout } from "@/components/saas/ui";
import { call } from "./add-to-campaign";

type Template = Parameters<typeof CampaignEditor>[0]["templates"][number];

/** The WhatsApp campaign editor itself, on this outreach's WhatsApp campaign: flow canvas, templates, preview, focus view. */
export function WhatsAppEditor({ campaignId, onExit, onSaved, onAddLeads, onDirty }: { campaignId: string; onExit: () => void; onSaved: () => void; onAddLeads: () => void; onDirty: (dirty: boolean) => void }) {
    const [loaded, setLoaded] = useState<{ campaign: Campaign; templates: Template[] } | null>(null);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(() => {
        setError(null);
        Promise.all([
            call<{ campaigns: Campaign[] }>("/api/whatsapp/campaigns"),
            call<{ templates: Template[] }>("/api/integrations/whatsapp/templates").catch(() => ({ templates: [] })),
        ])
            .then(([c, t]) => {
                const campaign = c.campaigns.find((x) => x.id === campaignId);
                if (!campaign) return setError("This WhatsApp campaign couldn't be found.");
                setLoaded({ campaign, templates: t.templates ?? [] });
            })
            .catch((e: Error) => setError(e.message));
    }, [campaignId]);
    useEffect(load, [load]);

    if (error)
        return (
            <Callout tone="red" title="Couldn't open the WhatsApp editor">
                {error} <Button size="sm" onClick={load}>Try again</Button>
            </Callout>
        );
    if (!loaded) return <p className="py-24 text-center text-sm text-fg-3">Opening the WhatsApp editor…</p>;
    return (
        <div className="wa-editor-frame mx-auto w-full max-w-7xl">
            <CampaignEditor draft={toDraft(loaded.campaign)} templates={loaded.templates} onClose={onExit} onSaved={onSaved} embedded={{ onAddLeads, onDirty }} />
        </div>
    );
}
