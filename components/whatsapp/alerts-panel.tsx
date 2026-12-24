"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing } from "lucide-react";
import { Card, Field, Input, SaveBar, ToggleRow, toast } from "@/components/saas/ui";
import { useDraft } from "@/lib/saas/store";
import { NotificationRecipientsCard } from "@/components/email/notifications/NotificationRecipientsCard";
import type { NotificationRecipientItem } from "@/components/email/notifications/types";

/**
 * Which WhatsApp replies send an e-mail alert, and the addresses they go to. The address list is the
 * workspace's notification list (also under Settings → Notifications), so one list covers every channel;
 * each new address confirms itself by e-mail before alerts reach it.
 */
type NotifySettings = {
    keywords: string;
    positive: boolean;
    all: boolean;
    callback: boolean;
    meeting: boolean;
    question: boolean;
};
const DEFAULTS: NotifySettings = {
    keywords: "",
    positive: true,
    all: false,
    callback: true,
    meeting: true,
    question: false,
};

export function WhatsAppAlertsPanel() {
    const { draft, set, save, reset, dirty } = useDraft<NotifySettings>("whatsapp.notify", DEFAULTS);
    return (
        <div className="space-y-5">
            <Card title="Reply alerts" description="An e-mail when a WhatsApp reply needs you. At most one per contact per hour." icon={BellRing} accent="#10B981">
                <div className="space-y-3">
                    <ToggleRow title="Interested replies" description="Replies that express interest or ask about pricing." checked={draft.positive} onChange={(v) => set({ positive: v })} />
                    <ToggleRow title="Callback requests" description="Replies asking you to call them back or ring them later." checked={draft.callback} onChange={(v) => set({ callback: v })} />
                    <ToggleRow title="Meeting or booking requests" description="Replies asking to schedule a meeting, demo, or calendar slot." checked={draft.meeting} onChange={(v) => set({ meeting: v })} />
                    <ToggleRow title="Questions" description="Replies containing a question about your product or service." checked={draft.question} onChange={(v) => set({ question: v })} />
                    <ToggleRow title="Every reply" description="Any message a lead sends you on WhatsApp." checked={draft.all} onChange={(v) => set({ all: v })} />
                    <Field label="Also alert me when a reply mentions" hint="Separate words with commas, e.g. budget, contract, urgent. Matching ignores capitals.">
                        <Input value={draft.keywords} maxLength={500} onChange={(e) => set({ keywords: e.target.value })} placeholder="budget, contract, urgent" />
                    </Field>
                    <p className="text-[12px] text-fg-3">
                        A reply the AI hands to a person, or a reply waiting for your approval, always sends an alert. Each alert links straight to that conversation.
                    </p>
                </div>
            </Card>
            <AlertRecipients />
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

/** The addresses that get alerts: add, confirm, choose categories, remove. */
function AlertRecipients() {
    const [recipients, setRecipients] = useState<NotificationRecipientItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [ready, setReady] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [owner, setOwner] = useState<string | null>(null);
    const [canEdit, setCanEdit] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch("/api/email/notifications/recipients?scope=workspace", { cache: "no-store" });
            const data = await res.json().catch(() => null);
            if (!res.ok || !data?.success) throw new Error(data?.error || "Couldn't load the alert addresses");
            setReady(data.table_ready !== false);
            setRecipients(Array.isArray(data.recipients) ? data.recipients : []);
            if (data.owner_email) setOwner(data.owner_email);
        } catch (e: any) {
            setError(e.message);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
        fetch("/api/email/workspace/context", { cache: "no-store" })
            .then((r) => r.json())
            .then((c) => setCanEdit(c?.workspace_role === "owner" || c?.workspace_role === "admin"))
            .catch(() => setCanEdit(false));
    }, [load]);

    return (
        <div>
            <p className="mb-2 text-[13px] font-semibold text-fg">Who gets alerts</p>
            <p className="mb-3 text-[12px] text-fg-3">
                Add the addresses that should get WhatsApp alerts. Each one confirms by e-mail before alerts reach it, and you can pick which kinds of alert it gets. The same list is under Settings → Notifications.
            </p>
            <NotificationRecipientsCard
                scope="workspace"
                recipients={recipients}
                isLoading={loading}
                tableReady={ready}
                errorMessage={error}
                canEdit={canEdit}
                ownerEmail={owner}
                onRecipientsMutated={setRecipients}
                onRefreshRequested={load}
            />
        </div>
    );
}
