"use client";

import { useEffect, useState } from "react";
import { SiN8N } from "react-icons/si";
import { ArrowDownToLine, ArrowUpFromLine, KeyRound, RefreshCw, Send, Webhook } from "lucide-react";
import { Badge, Button, Callout, Card, CopyField, Field, Input, SaveBar, SecretInput, Select, Toggle, cx, toast } from "./ui";
import { useDraft } from "@/lib/saas/store";
import { CHANNEL_EVENTS, defaultAutomation } from "@/lib/saas/channels";
import type { AutomationConfig, Channel } from "@/lib/saas/channels";

function randomSecret() {
    const a = new Uint8Array(24);
    crypto.getRandomValues(a);
    return "whsec_" + Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function AutomationPanel({ channel, accent }: { channel: Channel; accent: string }) {
    const { draft, set, save, reset, dirty } = useDraft<AutomationConfig>(`${channel}.automation`, defaultAutomation(channel));
    const [origin, setOrigin] = useState("https://app.scalepods.co");
    const [testing, setTesting] = useState<string | null>(null);

    useEffect(() => setOrigin(window.location.origin), []);

    const test = async (field: keyof AutomationConfig, label: string) => {
        const url = String(draft[field] || "");
        if (!url) {
            toast("Add a webhook URL first", { tone: "error" });
            return;
        }
        setTesting(field);
        try {
            const res = await fetch("/api/integrations/test-webhook", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ url, channel, event: `${channel}.test`, header: draft.authHeader, secret: draft.authValue }),
            });
            const data = await res.json();
            if (data.ok) toast(`${label} responded ${data.status}`, { description: `Round trip ${data.ms} ms` });
            else toast(`${label} failed`, { description: data.error ?? `HTTP ${data.status}`, tone: "error" });
        } catch {
            toast("Could not reach the webhook", { tone: "error" });
        } finally {
            setTesting(null);
        }
    };

    const outbound: { field: keyof AutomationConfig; label: string; hint: string }[] = [
        {
            field: "replyWebhook",
            label: channel === "voice" ? "Call events workflow" : "Reply trigger workflow",
            hint: channel === "voice" ? "Receives call.started / call.ended with the call payload." : "Receives each inbound reply plus the AI config, matched trigger and KB context.",
        },
        {
            field: "sentimentWebhook",
            label: channel === "voice" ? "Sentiment analysis workflow" : "Lead scoring workflow",
            hint: channel === "voice" ? "Receives the transcript and recording URL after every call." : "Optional — scores sentiment and updates lead stage.",
        },
        { field: "eventsWebhook", label: "Activity events workflow", hint: "Optional — any of the events selected below." },
    ];

    return (
        <div className="space-y-5">
            <Card
                title="n8n workflow connection"
                description="ScalePods sends channel events to your n8n workflows and receives AI replies back through the inbound endpoint."
                icon={SiN8N as any}
                accent="#EA4B71"
                actions={
                    <div className="flex items-center gap-2.5">
                        <Badge tone={draft.enabled ? "green" : "slate"} dot>
                            {draft.enabled ? "Active" : "Paused"}
                        </Badge>
                        <Toggle checked={draft.enabled} onChange={(v) => set({ enabled: v })} label="Enable automation" />
                    </div>
                }
            >
                <div className="grid gap-4 lg:grid-cols-2">
                    <div className="glass-inset rounded-xl p-4">
                        <div className="mb-3 flex items-center gap-2">
                            <ArrowDownToLine size={15} style={{ color: "#34D399" }} />
                            <p className="text-[13px] font-semibold text-white">Inbound — n8n → ScalePods</p>
                        </div>
                        <div className="space-y-3">
                            <CopyField label="Endpoint URL" value={`${origin}/api/webhooks/${channel}`} />
                            <Field label="Signing secret" hint="Send as the X-ScalePods-Secret header from your n8n HTTP Request node.">
                                <div className="flex gap-2">
                                    <div className="min-w-0 flex-1">
                                        <SecretInput value={draft.inboundSecret} onChange={(v) => set({ inboundSecret: v })} placeholder="Generate a secret" />
                                    </div>
                                    <Button variant="secondary" icon={RefreshCw} onClick={() => set({ inboundSecret: randomSecret() })} aria-label="Generate secret" />
                                </div>
                            </Field>
                        </div>
                    </div>
                    <div className="glass-inset rounded-xl p-4">
                        <div className="mb-3 flex items-center gap-2">
                            <KeyRound size={15} style={{ color: "#FCD34D" }} />
                            <p className="text-[13px] font-semibold text-white">Outbound authentication</p>
                        </div>
                        <div className="space-y-3">
                            <Field label="Header name">
                                <Input mono value={draft.authHeader} onChange={(e) => set({ authHeader: e.target.value })} />
                            </Field>
                            <Field label="Header value">
                                <SecretInput value={draft.authValue} onChange={(v) => set({ authValue: v })} placeholder="Matches your n8n Header Auth credential" />
                            </Field>
                        </div>
                    </div>
                </div>
            </Card>

            <Card title="Outbound workflows" description="Paste the Production URL from each n8n Webhook node." icon={ArrowUpFromLine} accent={accent}>
                <div className="space-y-4">
                    {outbound.map((o) => (
                        <Field key={o.field} label={o.label} hint={o.hint}>
                            <div className="flex gap-2">
                                <Input
                                    mono
                                    className="min-w-0 flex-1"
                                    value={String(draft[o.field] ?? "")}
                                    placeholder="https://your-n8n.app/webhook/…"
                                    onChange={(e) => set({ [o.field]: e.target.value } as Partial<AutomationConfig>)}
                                />
                                <Button variant="secondary" icon={Send} loading={testing === o.field} onClick={() => test(o.field, o.label)}>
                                    Test
                                </Button>
                            </div>
                        </Field>
                    ))}
                    <Field label="Retries on failure" className="max-w-[220px]">
                        <Select
                            value={String(draft.retries)}
                            onChange={(e) => set({ retries: Number(e.target.value) })}
                            options={[
                                { value: "0", label: "No retries" },
                                { value: "1", label: "1 retry" },
                                { value: "3", label: "3 retries (backoff)" },
                                { value: "5", label: "5 retries (backoff)" },
                            ]}
                        />
                    </Field>
                </div>
            </Card>

            <Card title="Events" description="Choose which events are sent to the activity workflow." icon={Webhook} accent="#818CF8">
                <div className="grid gap-2.5 sm:grid-cols-2">
                    {CHANNEL_EVENTS[channel].map((ev) => {
                        const on = !!draft.events[ev.value];
                        return (
                            <div key={ev.value} className={cx("glass-inset flex items-center justify-between gap-3 rounded-xl px-3.5 py-3")}>
                                <div className="min-w-0">
                                    <p className="text-[13px] font-medium text-white">{ev.label}</p>
                                    <p className="font-mono text-[11px]" style={{ color: "var(--text-3)" }}>{ev.value}</p>
                                </div>
                                <Toggle size="sm" checked={on} onChange={(v) => set({ events: { ...draft.events, [ev.value]: v } })} label={ev.label} />
                            </div>
                        );
                    })}
                </div>
            </Card>

            <Callout title="Payload format">
                Every outbound call is a JSON <code className="text-[#A5B4FC]">POST</code> with <code className="text-[#A5B4FC]">{"{ event, channel, workspaceId, timestamp, data }"}</code>. Reply-trigger payloads also include{" "}
                <code className="text-[#A5B4FC]">ai</code> (model, system prompt, matched trigger) and <code className="text-[#A5B4FC]">kb</code> (retrieved chunks).
            </Callout>

            <SaveBar
                onSave={() => {
                    save();
                    toast("Automation settings saved");
                }}
                onReset={dirty ? reset : undefined}
                note={dirty ? "You have unsaved changes." : undefined}
            />
        </div>
    );
}
