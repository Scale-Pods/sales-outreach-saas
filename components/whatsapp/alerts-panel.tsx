"use client";

import { BellRing } from "lucide-react";
import { Card, Field, Input, SaveBar, ToggleRow, toast } from "@/components/saas/ui";
import { useDraft } from "@/lib/saas/store";

/**
 * Which WhatsApp replies send an e-mail alert. Who gets them is shared with email reply alerts
 * (Settings → Notifications), so one list of people covers every channel.
 */
type NotifySettings = { keywords: string; positive: boolean; all: boolean };
const DEFAULTS: NotifySettings = { keywords: "", positive: true, all: false };

export function WhatsAppAlertsPanel() {
    const { draft, set, save, reset, dirty } = useDraft<NotifySettings>("whatsapp.notify", DEFAULTS);
    return (
        <div className="space-y-5">
            <Card title="Reply alerts" description="An e-mail when a WhatsApp reply needs you. At most one per contact per hour." icon={BellRing} accent="#10B981">
                <div className="space-y-3">
                    <ToggleRow title="Interested replies" description="Replies that ask about a call, a demo or pricing, or say they're interested." checked={draft.positive} onChange={(v) => set({ positive: v })} />
                    <ToggleRow title="Every reply" description="Any message a lead sends you on WhatsApp." checked={draft.all} onChange={(v) => set({ all: v })} />
                    <Field label="Also alert me when a reply mentions" hint="Separate words with commas, e.g. budget, contract, urgent. Matching ignores capitals.">
                        <Input value={draft.keywords} maxLength={500} onChange={(e) => set({ keywords: e.target.value })} placeholder="budget, contract, urgent" />
                    </Field>
                    <p className="text-[12px] text-fg-3">
                        Alerts go to the people listed under Settings → Notifications (the workspace owner by default), for the categories they chose there.
                    </p>
                </div>
            </Card>
            <SaveBar
                onSave={() => {
                    save();
                    toast("Reply alerts saved");
                }}
                onReset={dirty ? reset : undefined}
                note={dirty ? "You have unsaved changes." : undefined}
            />
        </div>
    );
}
