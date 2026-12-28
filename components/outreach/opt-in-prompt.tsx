"use client";

import { useState } from "react";
import { Button, Field, Input, Modal, Select, toast } from "@/components/saas/ui";
import { OPT_IN_SOURCES } from "@/lib/whatsapp/opt-in-sources";
import { call } from "./add-to-campaign";

/** WhatsApp won't start while people have no record of agreeing: say how they did, or leave them out. */
export function OptInPrompt({ open, onClose, onDone }: { open: { campaignId: string; count: number } | null; onClose: () => void; onDone: () => void }) {
    const [source, setSource] = useState("");
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState<"record" | "skip" | null>(null);

    const send = async (action: "record" | "skip") => {
        if (!open) return;
        setBusy(action);
        try {
            await call(`/api/whatsapp/campaigns/${open.campaignId}/consent`, { method: "POST", body: JSON.stringify(action === "record" ? { action, source, note: note.trim() || undefined } : { action }) });
            onDone();
        } catch (e: any) {
            toast("Couldn't save that", { description: e.message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };

    return (
        <Modal
            open={open !== null}
            onClose={onClose}
            title={`${open?.count.toLocaleString() ?? 0} have no record of agreeing to WhatsApp`}
            description="WhatsApp can restrict a number that messages people who didn't agree. Say how they agreed, only if they did, or leave them out of the WhatsApp messages."
            footer={
                <>
                    <Button loading={busy === "skip"} disabled={busy !== null} onClick={() => send("skip")}>
                        Leave them out
                    </Button>
                    <Button variant="primary" loading={busy === "record"} disabled={!source || busy !== null} onClick={() => send("record")}>
                        Save and start
                    </Button>
                </>
            }
        >
            <div className="space-y-3">
                <Field label="How did they agree?">
                    <Select value={source} placeholder="Choose one" onChange={(e) => setSource(e.target.value)} options={Object.entries(OPT_IN_SOURCES).map(([value, label]) => ({ value, label }))} />
                </Field>
                <Field label="Note (optional)">
                    <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
                </Field>
            </div>
        </Modal>
    );
}
