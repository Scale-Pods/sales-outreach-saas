"use client";

import { useEffect, useState } from "react";
import { Button, Checkbox, Field, Input, Select, ToggleRow } from "@/components/saas/ui";
import type { AiSources, CampaignAi } from "@/lib/whatsapp/campaign-ai";
import { CountryHours, type CountryCount } from "@/components/whatsapp/country-hours";
import { DAYS, api, type EditorDraft, type NumberRow } from "@/components/whatsapp/campaign-editor";

/** The panel for the flow's sending node: hours, days, number, stopping on a reply, and what AI lines know. */
export function CampaignRules({ d, numbers, countries, locked, onChange }: { d: EditorDraft; numbers: NumberRow[]; countries: CountryCount[]; locked: boolean; onChange: (p: Partial<EditorDraft>) => void }) {
    // a number that was disconnected since still shows, or there would be no way to pick another
    const gone = Boolean(numbers.length && d.connection_id && !numbers.some((n) => n.id === d.connection_id));
    return (
        <fieldset disabled={locked} className="min-w-0 space-y-5">
            <div>
                <p className="text-[12px] font-medium text-fg-3">Campaign</p>
                <p className="text-[15px] font-semibold text-fg">When it may send</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
                <Field label="From">
                    <Input type="time" value={d.send_window_start} onChange={(e) => onChange({ send_window_start: e.target.value })} />
                </Field>
                <Field label="Until">
                    <Input type="time" value={d.send_window_end} onChange={(e) => onChange({ send_window_end: e.target.value })} />
                </Field>
            </div>
            <Field label="Days">
                <div className="flex flex-wrap gap-1.5">
                    {DAYS.map((day) => {
                        const on = d.send_days.includes(day);
                        return (
                            <Button key={day} size="sm" variant={on ? "primary" : "ghost"} aria-pressed={on} onClick={() => onChange({ send_days: on ? d.send_days.filter((x) => x !== day) : DAYS.filter((x) => x === day || d.send_days.includes(x)) })}>
                                {day[0].toUpperCase() + day.slice(1)}
                            </Button>
                        );
                    })}
                </div>
            </Field>
            <CountryHours schedule={d.schedule} campaign={d} countries={countries} locked={locked} onChange={(schedule) => onChange({ schedule })} />
            <Field label={d.schedule.lead_time ? "Time zone when a lead's isn't known" : "Time zone"}>
                <Input value={d.timezone} onChange={(e) => onChange({ timezone: e.target.value })} />
            </Field>
            {(numbers.length > 1 || gone) && (
                <Field label="Number" hint="Templates belong to one number, so the list shows this number's templates.">
                    <Select
                        value={d.connection_id ?? ""}
                        disabled={locked}
                        onChange={(e) => onChange({ connection_id: e.target.value || null })}
                        options={[
                            { value: "", label: `Default number (${numbers.find((n) => n.is_default)?.display_phone_number ?? "first live number"})` },
                            ...(gone ? [{ value: d.connection_id!, label: "The number chosen before", hint: "Not connected any more" }] : []),
                            ...numbers.map((n) => ({ value: n.id, label: n.display_phone_number || n.phone_number_id })),
                        ]}
                    />
                </Field>
            )}
            <ToggleRow title="Stop when they reply" description="A reply ends the flow for that lead, so the chat goes on by hand or with AI replies." checked={d.stop_on_reply} onChange={(v) => !locked && onChange({ stop_on_reply: v })} />
            <AiKnowledge ai={d.ai} locked={locked} onChange={(ai) => onChange({ ai })} />
        </fieldset>
    );
}

/** The knowledge AI-written variables use in this campaign: the WhatsApp one, an agent's, or none. */
function AiKnowledge({ ai, locked, onChange }: { ai: CampaignAi; locked: boolean; onChange: (ai: CampaignAi) => void }) {
    const [sources, setSources] = useState<AiSources | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        api<AiSources>("/api/whatsapp/campaigns/ai-sources")
            .then(setSources)
            .catch(() => setFailed(true));
    }, []);
    const value = ai.source === "agent" && ai.agent_id ? `agent:${ai.agent_id}` : ai.source === "agent" ? "whatsapp" : ai.source;
    const agent = sources?.agents.find((a) => a.id === ai.agent_id);
    const files = ai.source === "none" ? [] : ai.source === "agent" ? (agent?.files ?? []) : (sources?.whatsapp.files ?? []);
    const chosen = (id: string) => !ai.file_ids || ai.file_ids.includes(id);
    const toggle = (id: string, on: boolean) => {
        const next = files.map((f) => f.id).filter((x) => (x === id ? on : chosen(x)));
        onChange({ ...ai, file_ids: next.length === files.length ? null : next });
    };
    const about = sources?.whatsapp;
    const nothing = Boolean(about && value === "whatsapp" && !about.brief && !about.faqs && !about.files.length);
    return (
        <div id="ai-knowledge" className="space-y-3 border-t pt-4" style={{ borderColor: "var(--line)" }}>
            <div>
                <p className="text-[13px] font-semibold text-fg">What the AI knows</p>
                <p className="text-[12px] text-fg-3">For the variables you leave to the AI. It always reads the lead&apos;s own data.</p>
            </div>
            <Select
                value={value}
                disabled={locked}
                onChange={(e) => {
                    const v: string = e.target.value;
                    onChange({ ...ai, file_ids: null, ...(v.startsWith("agent:") ? { source: "agent" as const, agent_id: v.slice(6) } : { source: v as "whatsapp" | "none", agent_id: null }) });
                }}
                options={[
                    { value: "whatsapp", label: "WhatsApp knowledge base", hint: about ? [about.brief ? "company overview" : "", about.faqs ? `${about.faqs} FAQs` : "", about.files.length ? `${about.files.length} documents` : ""].filter(Boolean).join(", ") || "Empty for now" : undefined },
                    ...(sources?.agents ?? []).map((a) => ({ value: `agent:${a.id}`, label: `Agent: ${a.name}`, hint: `Its writing rules${a.files.length ? ` and ${a.files.length} document${a.files.length === 1 ? "" : "s"}` : ""}` })),
                    ...(ai.source === "agent" && ai.agent_id && sources && !agent ? [{ value, label: "An agent that was deleted", hint: "The WhatsApp knowledge base is used instead" }] : []),
                    { value: "none", label: "Only the lead's data" },
                ]}
                aria-label="Knowledge for AI lines"
            />
            {failed && <p className="text-[12px] text-warning">The list of agents and documents couldn&apos;t be loaded.</p>}
            {nothing && <p className="text-[12px] text-warning">This knowledge base is empty, so the AI only has the lead&apos;s data and your example. Add your company details in WhatsApp settings.</p>}
            {files.length > 0 && (
                <div className="space-y-2">
                    {files.map((f) => (
                        <Checkbox key={f.id} checked={chosen(f.id)} disabled={locked} onChange={(on) => toggle(f.id, on)} label={f.name} />
                    ))}
                </div>
            )}
            <Field label="Tone">
                <Input value={ai.tone} maxLength={120} placeholder="Like warm and direct. Empty uses your usual tone" onChange={(e) => onChange({ ...ai, tone: e.target.value })} />
            </Field>
        </div>
    );
}
