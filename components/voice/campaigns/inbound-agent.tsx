"use client";

import { useEffect, useState } from "react";
import { PhoneIncoming } from "lucide-react";
import { Button, Callout, Card, Checkbox, Field, Select, Textarea, TimeSelect, toast } from "@/components/saas/ui";
import { defaultInboundHours, type InboundHours } from "@/lib/voice/campaigns/inbound-hours";
import { useVoiceProfile } from "@/lib/voice/use-profile";

export type InboundChoice = { assistantId: string; hours: InboundHours };

const DAYS = [["mon", "Mon"], ["tue", "Tue"], ["wed", "Wed"], ["thu", "Thu"], ["fri", "Fri"], ["sat", "Sat"], ["sun", "Sun"]];
const ZONES: string[] = (Intl as any).supportedValuesOf?.("timeZone") ?? ["UTC", "Asia/Kolkata", "Asia/Dubai", "Europe/London", "America/New_York"];

export const newInboundChoice = (): InboundChoice => ({ assistantId: "", hours: defaultInboundHours(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC") });

export async function saveInbound(campaignId: string, value: InboundChoice) {
    const r = await fetch(`/api/voice/campaigns/${campaignId}/inbound`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assistantId: value.assistantId || null, hours: value.hours }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Failed (${r.status})`);
}

/** Which agent answers calls to the campaign's number, and its own hours (independent of the calling schedule). */
export function InboundFields({ value, onChange, agents, fixed }: { value: InboundChoice; onChange: (v: InboundChoice) => void; agents: { id: string; name: string }[]; fixed?: boolean }) {
    const { stack } = useVoiceProfile();
    const h = value.hours;
    const set = (p: Partial<InboundHours>) => onChange({ ...value, hours: { ...h, ...p } });
    const zones = ZONES.includes(h.timezone) ? ZONES : [h.timezone, ...ZONES];

    return (
        <div className="space-y-4">
            {fixed ? (
                <Field label="Incoming calls agent" hint="Set in Agent studio (direction Inbound or Both) and put on the number when you deploy the agent.">
                    {value.assistantId ? (
                        <p className="glass-inset rounded-lg px-3 py-2 text-[13px] text-fg">{agents.find((a) => a.id === value.assistantId)?.name ?? "Incoming agent"}</p>
                    ) : (
                        <Callout tone="slate">This agent only makes calls. To answer incoming calls on this number too, set its direction to Both in Agent studio and deploy it again.</Callout>
                    )}
                </Field>
            ) : (
                <>
            <Field label="Incoming calls agent" hint="Optional. Answers when someone calls this number. Build it with direction Inbound or Both.">
                <Select
                    value={value.assistantId}
                    onChange={(e) => onChange({ ...value, assistantId: e.target.value })}
                    options={[{ value: "", label: "Not set (the number keeps its current agent)" }, ...agents.map((a) => ({ value: a.id, label: a.name }))]}
                />
            </Field>
            {!fixed && !agents.length && <Callout tone="slate">No incoming agent is deployed yet. Create one in Agent studio with direction Inbound or Both.</Callout>}
                </>
            )}
            {value.assistantId && (
                <>
                    <Field label="When it answers" hint={stack === "dialnexa" && h.mode === "hours" ? "Outside these hours the agent is taken off the number, so no message is played." : undefined}>
                        <Select value={h.mode} onChange={(e) => set({ mode: e.target.value as InboundHours["mode"] })} options={[{ value: "always", label: "24 hours a day, every day" }, { value: "hours", label: "Only during set hours" }]} />
                    </Field>
                    {h.mode === "hours" && (
                        <>
                            <div className="flex flex-wrap gap-x-4 gap-y-2">
                                {DAYS.map(([d, label]) => (
                                    <Checkbox key={d} label={label} checked={h.days.includes(d)} onChange={(on) => set({ days: on ? [...h.days, d] : h.days.filter((x) => x !== d) })} />
                                ))}
                            </div>
                            <div className="grid gap-4 sm:grid-cols-3">
                                <Field label="Opens">
                                    <TimeSelect value={h.start} onChange={(v) => set({ start: v })} />
                                </Field>
                                <Field label="Closes" hint={h.end < h.start ? "Next morning" : undefined}>
                                    <TimeSelect value={h.end} onChange={(v) => set({ end: v })} />
                                </Field>
                                <Field label="Timezone">
                                    <Select value={h.timezone} onChange={(e) => set({ timezone: e.target.value })} options={zones.map((z) => ({ value: z, label: z.replace(/_/g, " ") }))} />
                                </Field>
                            </div>
                            {stack !== "dialnexa" && (
                                <Field label="Said outside these hours" hint="Then the call ends.">
                                    <Textarea rows={2} value={h.closedMessage} onChange={(e) => set({ closedMessage: e.target.value })} />
                                </Field>
                            )}
                        </>
                    )}
                </>
            )}
        </div>
    );
}

export function InboundCard({ campaignId, saved, agents, onSaved }: { campaignId: string; saved: InboundChoice | null; agents: { id: string; name: string }[]; onSaved: () => void }) {
    const [value, setValue] = useState<InboundChoice>(() => saved ?? newInboundChoice());
    const [saving, setSaving] = useState(false);
    const key = JSON.stringify(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => setValue(saved ?? newInboundChoice()), [key]);

    const save = async () => {
        setSaving(true);
        try {
            await saveInbound(campaignId, value);
            toast("Incoming calls saved");
            onSaved();
        } catch (e) {
            toast("Not saved", { description: (e as Error).message, tone: "error" });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Card
            title="Incoming calls"
            description="Has its own hours, separate from the outbound calling schedule. Works whether the campaign is launched or paused."
            icon={PhoneIncoming}
            accent="#8B5CF6"
            footer={<Button variant="primary" loading={saving} disabled={!value.assistantId && !saved} onClick={save}>Save incoming calls</Button>}
        >
            <InboundFields value={value} onChange={setValue} agents={agents} />
        </Card>
    );
}
