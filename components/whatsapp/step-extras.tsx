"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, FlaskConical, Send } from "lucide-react";
import { Button, Field, Input, Select, cx, toast } from "@/components/saas/ui";
import { SEND_IF, type SendIf } from "@/lib/whatsapp/step-options";
import type { CampaignAi } from "@/lib/whatsapp/campaign-ai";

/** Below and above the step panel: comparing two messages, who gets a follow-up, and a test to your own phone. */

export function VersionBar({ step, version, locked, onVersion, onStart, onStop }: { step: { template: string; variant_b?: unknown }; version: "a" | "b"; locked: boolean; onVersion: (v: "a" | "b") => void; onStart: () => void; onStop: () => void }) {
    if (!step.variant_b)
        return step.template && !locked ? (
            <button type="button" onClick={onStart} className="flex w-full items-center gap-2 rounded-xl border border-dashed px-3 py-2 text-left text-[12.5px] text-fg-2 transition-colors hover:text-fg" style={{ borderColor: "var(--line-strong)" }}>
                <FlaskConical size={14} className="shrink-0" /> Test a second message against this one (A/B)
            </button>
        ) : null;
    return (
        <div className="glass-inset space-y-2 rounded-xl p-2.5">
            <div className="flex items-center gap-2">
                <div className="sp-tabs">
                    {(["a", "b"] as const).map((v) => (
                        <button key={v} type="button" className="sp-tab" data-active={version === v} onClick={() => onVersion(v)}>
                            Message {v.toUpperCase()}
                        </button>
                    ))}
                </div>
                {!locked && (
                    <button type="button" className="ml-auto text-[12px] text-fg-3 underline hover:text-fg" onClick={onStop}>
                        Remove B
                    </button>
                )}
            </div>
            <p className="text-[11.5px] text-fg-3">About half your leads get each. Open the campaign&apos;s View to compare reads and replies, then keep the better one.</p>
        </div>
    );
}

export function FollowUpRule({ value, locked, tracked, onChange }: { value: SendIf; locked: boolean; /** an earlier message has a button that counts clicks */ tracked: boolean; onChange: (v: SendIf) => void }) {
    const clicks = value === "clicked" || value === "not_clicked";
    return (
        <Field
            label="Who gets this follow-up"
            hint={
                clicks && !tracked
                    ? "No earlier message counts clicks yet. Pick a template with “Count who clicks” on its website button."
                    : value === "read" || value === "not_read"
                      ? "People who turned read receipts off look as if they haven't read it."
                      : undefined
            }
        >
            <Select
                value={value}
                disabled={locked}
                aria-label="Who gets this follow-up"
                className={cx(clicks && !tracked && "!border-amber-500/50")}
                onChange={(e) => onChange(e.target.value as SendIf)}
                options={Object.entries(SEND_IF).map(([v, label]) => ({ value: v, label }))}
            />
        </Field>
    );
}

const NUMBER_KEY = "sp.whatsapp.testNumber";

export function TestSend({ template, language, params, leadId, connectionId, campaignId, ai }: { template: string; language: string; params: string[]; leadId?: string; connectionId: string | null; campaignId?: string; ai: CampaignAi }) {
    const [to, setTo] = useState("");
    const [busy, setBusy] = useState(false);
    // said beside the button, where the person is looking: a pop-up at the foot of the screen is easy to miss
    const [result, setResult] = useState<{ ok: boolean; text: string; key: string } | null>(null);
    const [justSent, setJustSent] = useState(false);
    useEffect(() => setTo(window.localStorage.getItem(NUMBER_KEY) ?? ""), []);
    // what was last reported belongs to the message and number it was about
    const key = [to.trim(), template, language, params.join("\u0001"), leadId ?? ""].join("\u0002");
    useEffect(() => {
        if (!justSent) return;
        // a few seconds of "Sent", so a second press doesn't send the same test again by accident
        const timer = setTimeout(() => setJustSent(false), 15_000);
        return () => clearTimeout(timer);
    }, [justSent]);
    useEffect(() => setJustSent(false), [key]);
    const shown = result?.key === key ? result : null;
    const send = async () => {
        setBusy(true);
        setResult(null);
        try {
            const res = await fetch("/api/whatsapp/campaigns/test", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ to: to.trim(), template, language, params, ai, ...(leadId ? { lead_id: leadId } : {}), ...(connectionId ? { connection_id: connectionId } : {}), ...(campaignId ? { campaign_id: campaignId } : {}) }),
            });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
            window.localStorage.setItem(NUMBER_KEY, to.trim());
            const at = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
            setResult({ ok: true, key, text: `Test sent to ${to.trim()} at ${at}. It usually arrives within a minute.` });
            setJustSent(true);
            toast("Test sent", { description: "Check WhatsApp on that phone." });
        } catch (e: any) {
            setResult({ ok: false, key, text: `Not sent. ${e.message}` });
            toast("Test not sent", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="space-y-2 border-t pt-4" style={{ borderColor: "var(--line)" }}>
            <p className="text-[13px] font-semibold text-fg">Send a test to your phone</p>
            <div className="flex items-center gap-2">
                <Input className="min-w-0 flex-1" inputMode="tel" value={to} placeholder="+91 98765 43210" aria-label="Your WhatsApp number" onChange={(e) => setTo(e.target.value)} />
                <Button size="sm" variant="secondary" icon={justSent ? Check : Send} loading={busy} disabled={busy || justSent || to.replace(/\D/g, "").length < 8} onClick={send}>
                    {busy ? "Sending…" : justSent ? "Sent" : shown?.ok ? "Send again" : "Send test"}
                </Button>
            </div>
            {shown && (
                <p role={shown.ok ? "status" : "alert"} className="flex items-start gap-1.5 rounded-lg border px-2.5 py-2 text-[12px] leading-relaxed text-fg" style={{ borderColor: shown.ok ? "#10B981" : "#EF4444" }}>
                    {shown.ok ? <Check size={14} className="mt-0.5 shrink-0" style={{ color: "#10B981" }} /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" style={{ color: "#EF4444" }} />}
                    <span className="min-w-0 break-words">{shown.text}</span>
                </p>
            )}
            <p className="text-[11.5px] text-fg-3">Filled in as the previewed lead would get it. Meta charges it like any other message.</p>
        </div>
    );
}
