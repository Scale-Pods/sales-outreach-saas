"use client";

import { useEffect, useState } from "react";
import { Button, Callout, Field, Input, Modal, toast } from "@/components/saas/ui";
import { call } from "@/components/outreach/add-to-campaign";
import type { LeadDetails } from "@/lib/leads/edit";

const FIELDS = [
    ["first_name", "First name"],
    ["last_name", "Last name"],
    ["email", "Email"],
    ["phone", "Phone (with country code)"],
    ["company", "Company"],
    ["job_title", "Job title"],
    ["website", "Website"],
] as const;

/** Change one lead's details. In an outreach, giving them an address also puts them on that channel. */
export function EditLead({ leadId, outreachId, onClose, onSaved }: { leadId: string | null; outreachId?: string; onClose: () => void; onSaved: () => void }) {
    const [before, setBefore] = useState<LeadDetails | null>(null);
    const [form, setForm] = useState<LeadDetails | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        setBefore(null);
        setForm(null);
        setError(null);
        if (!leadId) return;
        let current = true;
        call<LeadDetails>(`/api/outreach/leads/${leadId}`)
            .then((d) => {
                if (!current) return;
                setBefore(d);
                setForm(d);
            })
            .catch((e: Error) => current && setError(e.message));
        return () => {
            current = false;
        };
    }, [leadId]);

    const save = async () => {
        if (!form || !before || !leadId) return;
        const changes: Record<string, unknown> = {};
        for (const [key] of FIELDS) if (form[key].trim() !== before[key].trim()) changes[key] = form[key];
        const extra = Object.fromEntries(Object.entries(form.extra).filter(([key, value]) => value !== before.extra[key]));
        if (Object.keys(extra).length) changes.extra = extra;
        if (!Object.keys(changes).length) return onClose();
        setBusy(true);
        setError(null);
        try {
            const out = await call<{ joined: string[] }>(`/api/outreach/leads/${leadId}`, { method: "PATCH", body: JSON.stringify({ changes, outreach_id: outreachId }) });
            toast("Lead saved", { description: out.joined.length ? `Also added to ${out.joined.map((c) => (c === "email" ? "email" : "WhatsApp")).join(" and ")}.` : undefined });
            onSaved();
            onClose();
        } catch (e: any) {
            setError(e.message);
        } finally {
            setBusy(false);
        }
    };

    const extras = Object.keys(form?.extra ?? {});
    return (
        <Modal
            open={leadId !== null}
            onClose={onClose}
            width={640}
            title="Edit lead"
            description="Changes the lead everywhere, so messages still to be sent use the new details."
            footer={
                <>
                    <Button variant="ghost" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button variant="primary" loading={busy} disabled={!form} onClick={save}>
                        Save
                    </Button>
                </>
            }
        >
            <div className="max-h-[60vh] space-y-3 overflow-y-auto sp-scroll pr-1">
                {error && <Callout tone="red">{error}</Callout>}
                {!form ? (
                    !error && <p className="text-[13px] text-fg-3">Loading…</p>
                ) : (
                    <>
                        <div className="grid gap-3 sm:grid-cols-2">
                            {FIELDS.map(([key, label]) => (
                                <Field key={key} label={label}>
                                    <Input value={form[key]} inputMode={key === "phone" ? "tel" : key === "email" ? "email" : undefined} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
                                </Field>
                            ))}
                        </div>
                        {extras.length > 0 && (
                            <div className="space-y-2 border-t pt-3" style={{ borderColor: "var(--line)" }}>
                                <p className="text-[13px] font-semibold text-fg">Your uploaded columns</p>
                                <div className="grid gap-3 sm:grid-cols-2">
                                    {extras.map((key) => (
                                        <Field key={key} label={key}>
                                            <Input value={form.extra[key]} onChange={(e) => setForm({ ...form, extra: { ...form.extra, [key]: e.target.value } })} />
                                        </Field>
                                    ))}
                                </div>
                            </div>
                        )}
                        {outreachId && <p className="text-[12px] text-fg-3">If you add an email or number they didn&apos;t have, they join that channel of this outreach, and get its messages while it runs.</p>}
                    </>
                )}
            </div>
        </Modal>
    );
}
