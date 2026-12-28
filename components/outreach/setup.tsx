"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, PenLine, RotateCcw, Upload } from "lucide-react";
import { Button, Callout, Card, Checkbox, Field, Input, Page, PageHeader, Select, Stepper, StepperRow, TimeSelect, ToggleRow, toast, WIDE } from "@/components/saas/ui";
import { LeadImportModal } from "@/components/email/LeadImportModal";
import { TimezonePicker } from "@/components/email/ui/TimezonePicker";
import { DayPicker } from "@/components/whatsapp/step-timing";
import { usePersistentState } from "@/lib/saas/store";
import { ALL_CHANNELS, CHANNELS_KEY } from "@/lib/outreach/channels";
import { PICKED_KEY, call } from "./add-to-campaign";
import { WhatsAppGoodPractice } from "@/components/whatsapp/good-practice";

type Preview = { total: number; email: number; phone: number; both: number; blocked: number; replied: number; shared_numbers: number };
type Inbox = { id: string; email: string; is_active: boolean; connection_status?: string | null; status?: string | null };
type Num = { id: string; status: string; is_default?: boolean; display_phone_number: string | null; verified_name: string | null };
type Created = { outreach: { id: string }; added: { channel: "email" | "whatsapp"; added: number; message: string }[] };

const STEPS = ["Leads", "Channels", "Timing"];

/** The half-finished setup, kept for this browser tab so a look at another page doesn't lose it. */
const DRAFT_KEY = "outreach.setup";
type Draft = {
    /** what the Leads page had handed over when this was saved; a different one is a new choice */
    picked: string | null;
    step: number;
    leadIds: string[];
    useEmail: boolean;
    useWa: boolean;
    accountIds: string[];
    connectionId: string;
    waDay: number;
    name: string;
    timezone: string;
    days: string[];
    start: string;
    end: string;
    dailyLimit: number;
    unopened: boolean;
};

const stored = (key: string) => {
    try {
        return sessionStorage.getItem(key);
    } catch {
        return null;
    }
};
const forget = (...keys: string[]) => {
    try {
        for (const key of keys) sessionStorage.removeItem(key);
    } catch {
        /* nothing to clear */
    }
};
function readDraft(): Draft | null {
    try {
        const d = JSON.parse(stored(DRAFT_KEY) || "null");
        return d && Array.isArray(d.leadIds) && Array.isArray(d.days) && Array.isArray(d.accountIds) ? (d as Draft) : null;
    } catch {
        return null;
    }
}

export function OutreachSetup() {
    const [round, setRound] = useState(0);
    return (
        <SetupForm
            key={round}
            onStartOver={() => {
                forget(DRAFT_KEY, PICKED_KEY);
                setRound((n) => n + 1);
            }}
        />
    );
}

function SetupForm({ onStartOver }: { onStartOver: () => void }) {
    const router = useRouter();
    const [channels] = usePersistentState(CHANNELS_KEY, ALL_CHANNELS);
    const [step, setStep] = useState(0);
    const [leadIds, setLeadIds] = useState<string[]>([]);
    const [preview, setPreview] = useState<Preview | null>(null);
    const [importing, setImporting] = useState(false);

    const [useEmail, setUseEmail] = useState(true);
    const [useWa, setUseWa] = useState(true);
    const [inboxes, setInboxes] = useState<Inbox[] | null>(null);
    const [accountIds, setAccountIds] = useState<string[]>([]);
    const [numbers, setNumbers] = useState<Num[] | null>(null);
    const [connectionId, setConnectionId] = useState("");
    const [waDay, setWaDay] = useState(3);

    const [name, setName] = useState("");
    const [timezone, setTimezone] = useState("Asia/Kolkata");
    const [days, setDays] = useState<string[]>(["mon", "tue", "wed", "thu", "fri"]);
    const [start, setStart] = useState("10:00");
    const [end, setEnd] = useState("18:00");
    const [dailyLimit, setDailyLimit] = useState(1);
    const [unopened, setUnopened] = useState(false);

    const [busy, setBusy] = useState(false);
    const [ready, setReady] = useState(false);
    /** The leads that came back with a kept setup: their channel ticks are the person's, not the count's. */
    const keptLeads = useRef<string[] | null>(null);

    const email = useEmail && channels.email;
    const whatsapp = useWa && channels.whatsapp;

    useEffect(() => {
        const draft = readDraft();
        const raw = stored(PICKED_KEY);
        let picked: string[] = [];
        try {
            const list = JSON.parse(raw || "[]");
            if (Array.isArray(list)) picked = list.filter((x) => typeof x === "string");
        } catch {
            /* the leads are picked here instead */
        }
        const newChoice = picked.length > 0 && raw !== draft?.picked;
        if (draft) {
            if (!newChoice) {
                keptLeads.current = draft.leadIds;
                setLeadIds(draft.leadIds);
                setStep(draft.leadIds.length ? Math.min(STEPS.length - 1, Math.max(0, draft.step)) : 0);
            }
            setUseEmail(draft.useEmail);
            setUseWa(draft.useWa);
            setAccountIds(draft.accountIds);
            setConnectionId(draft.connectionId);
            setWaDay(draft.waDay);
            setName(draft.name);
            setTimezone(draft.timezone);
            setDays(draft.days);
            setStart(draft.start);
            setEnd(draft.end);
            setDailyLimit(draft.dailyLimit);
            setUnopened(draft.unopened);
        } else {
            try {
                setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata");
            } catch {
                /* keeps the default */
            }
            setName(`Outreach ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`);
        }
        if (newChoice) setLeadIds(picked);
        setReady(true);
    }, []);

    useEffect(() => {
        if (!ready) return;
        const draft: Draft = { picked: stored(PICKED_KEY), step, leadIds: leadIds.slice(0, 5000), useEmail, useWa, accountIds, connectionId, waDay, name, timezone, days, start, end, dailyLimit, unopened };
        try {
            sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
        } catch {
            /* too big to keep: the setup still works, it just isn't remembered */
        }
    }, [ready, step, leadIds, useEmail, useWa, accountIds, connectionId, waDay, name, timezone, days, start, end, dailyLimit, unopened]);

    useEffect(() => {
        if (!leadIds.length) return setPreview(null);
        let current = true;
        call<Preview>("/api/outreach/preview", { method: "POST", body: JSON.stringify({ lead_ids: leadIds.slice(0, 5000) }) })
            .then((p) => {
                if (!current) return;
                setPreview(p);
                // a channel that reaches none of them starts unticked
                if (leadIds === keptLeads.current) return;
                setUseEmail(p.email > 0);
                setUseWa(p.phone > 0);
            })
            .catch((e: Error) => current && toast("Couldn't check the leads", { description: e.message, tone: "error" }));
        return () => {
            current = false;
        };
    }, [leadIds]);

    useEffect(() => {
        if (channels.email)
            call<{ accounts: Inbox[] }>("/api/email/email-accounts")
                .then((d) => {
                    const list = d.accounts ?? [];
                    setInboxes(list);
                    const usable = list.filter(usableInbox).map((a) => a.id);
                    setAccountIds((chosen) => {
                        const kept = chosen.filter((id) => usable.includes(id));
                        return kept.length ? kept : usable;
                    });
                })
                .catch(() => setInboxes([]));
        if (channels.whatsapp) {
            call<{ connections: Num[] }>("/api/integrations/whatsapp")
                .then((d) => {
                    const list = (d.connections ?? []).filter((c) => c.status === "active");
                    setNumbers(list);
                    setConnectionId((chosen) => (list.some((n) => n.id === chosen) ? chosen : (list.find((n) => n.is_default)?.id ?? list[0]?.id ?? "")));
                })
                .catch(() => setNumbers([]));
        }
    }, [channels.email, channels.whatsapp]);

    const loadAll = async (has: string) => {
        try {
            const d = await call<{ ids: string[] }>(`/api/outreach/leads?ids=1${has ? `&has=${has}` : ""}`);
            if (!d.ids.length) return toast("No leads match", { tone: "error" });
            setLeadIds(d.ids);
        } catch (e: any) {
            toast("Couldn't load the leads", { description: e.message, tone: "error" });
        }
    };

    /** What still stops the person moving past a step; null when nothing does. */
    const problem = (i: number): string | null => {
        if (i === 0) return leadIds.length ? null : "Upload or pick some leads first.";
        if (i === 1) {
            if (!email && !whatsapp) return "Tick email, WhatsApp or both.";
            if (email && preview && !preview.email) return "None of these leads has an email address. Untick email, or upload leads that have one.";
            if (whatsapp && preview && !preview.phone) return "None of these leads has a phone number. Untick WhatsApp, or upload leads that have one.";
            if (email && !accountIds.length) return "Pick at least one inbox to send from.";
            if (whatsapp && numbers && !numbers.length) return "Connect a WhatsApp number first.";
            return null;
        }
        if (i === 2) {
            if (!name.trim()) return "Give the outreach a name.";
            if (!days.length) return "Pick at least one sending day.";
            if (start === end) return "The sending hours need two different times.";
        }
        return null;
    };

    const next = () => {
        const why = problem(step);
        if (why) return toast(why, { tone: "error" });
        setStep((s) => Math.min(STEPS.length - 1, s + 1));
    };

    /** The messages are written next, in the email and WhatsApp editors, so none are sent from here. */
    const create = async () => {
        for (let i = 0; i < STEPS.length; i++) {
            const why = problem(i);
            if (why) {
                setStep(i);
                return toast(why, { tone: "error" });
            }
        }
        setBusy(true);
        try {
            const made = await call<Created>("/api/outreach", {
                method: "POST",
                body: JSON.stringify({
                    name: name.trim(),
                    lead_ids: leadIds.slice(0, 5000),
                    timezone,
                    send_days: days,
                    send_window_start: start,
                    send_window_end: end,
                    ...(email ? { email: { account_ids: accountIds } } : {}),
                    ...(whatsapp ? { whatsapp: { connection_id: connectionId || null, start_day: waDay } } : {}),
                    rules: { daily_limit: dailyLimit, whatsapp_if_email_unopened: email && whatsapp && unopened },
                }),
            });
            forget(DRAFT_KEY, PICKED_KEY);
            toast("Saved as a draft", { description: made.added.map((a) => a.message).filter(Boolean).join(" ") || "Now write the messages. Nothing is sent until you press Start." });
            router.push(`/dashboard/outreach/${made.outreach.id}?tab=${email ? "email" : "whatsapp"}`);
        } catch (e: any) {
            toast("Couldn't save it", { description: e.message, tone: "error" });
            setBusy(false);
        }
    };

    return (
        <Page width={WIDE}>
            <PageHeader title="New outreach" description="One list of leads, followed up on email, WhatsApp or both. A reply or an opt-out on either stops the rest." actions={
                <div className="flex gap-2">
                    {(leadIds.length > 0 || step > 0) && <Button variant="ghost" icon={RotateCcw} disabled={busy} onClick={onStartOver}>Start over</Button>}
                    <Button variant="ghost" icon={ArrowLeft} href="/dashboard/outreach">All outreaches</Button>
                </div>
            } />
            <Stepper steps={STEPS} current={step} onStep={(i) => i < step && setStep(i)} />

            {step === 0 && (
                <Card flat title="Who is this for?" description="Upload a list, take leads you already have, or pick them on the Leads page.">
                    <div className="space-y-4">
                        <div className="flex flex-wrap gap-2">
                            <Button icon={Upload} variant="primary" onClick={() => setImporting(true)}>
                                Upload a list
                            </Button>
                            <Button onClick={() => loadAll("")}>Use all my leads</Button>
                            <Button onClick={() => loadAll("both")}>All with email and phone</Button>
                            <Button variant="ghost" href="/dashboard/leads">
                                Pick on the Leads page
                            </Button>
                        </div>
                        {leadIds.length > 0 && (
                            <div className="border-t border-tint/[0.08] pt-3 text-[13px] text-fg-2">
                                <p className="font-semibold text-fg">{leadIds.length.toLocaleString()} leads chosen</p>
                                {preview && (
                                    <p className="mt-1">
                                        {preview.email.toLocaleString()} have an email, {preview.phone.toLocaleString()} have a phone number, {preview.both.toLocaleString()} have both.
                                    </p>
                                )}
                                <button type="button" className="mt-1 text-[12px] text-fg-3 underline" onClick={() => setLeadIds([])}>
                                    Choose again
                                </button>
                            </div>
                        )}
                        {preview && preview.blocked > 0 && <Callout tone="amber">{preview.blocked} opted out or are blocklisted. They won&apos;t be messaged.</Callout>}
                        {preview && preview.replied > 0 && <Callout tone="blue">{preview.replied} have replied to you before. Remove them if this shouldn&apos;t reach people you already talk to.</Callout>}
                        {preview && preview.shared_numbers > 0 && <Callout tone="amber">{preview.shared_numbers} share a phone number with another lead. A reply from a shared number stops everyone on it.</Callout>}
                    </div>
                </Card>
            )}

            {step === 1 && (
                <Card flat title="Which channels?" description="Each channel gets its own campaign, which you can also open in its own editor.">
                    <div className="grid items-start gap-5 lg:grid-cols-2">
                        {channels.email && (
                            <div className="space-y-2">
                                <Checkbox checked={useEmail} onChange={setUseEmail} label="Email" description={preview ? `${preview.email.toLocaleString()} of your leads have an email address` : undefined} />
                                {useEmail && (
                                    <div className="ml-7 space-y-2">
                                        {inboxes === null && <p className="text-[12.5px] text-fg-3">Loading inboxes…</p>}
                                        {inboxes?.length === 0 && (
                                            <p className="text-[12.5px] text-fg-3">
                                                No inbox is connected yet. <Link className="underline" href="/dashboard/email">Connect one</Link>.
                                            </p>
                                        )}
                                        {(inboxes ?? []).map((a) => (
                                            <Checkbox
                                                key={a.id}
                                                disabled={!usableInbox(a)}
                                                checked={accountIds.includes(a.id)}
                                                onChange={(on) => setAccountIds((l) => (on ? [...l, a.id] : l.filter((x) => x !== a.id)))}
                                                label={a.email}
                                                description={usableInbox(a) ? undefined : "Off or needs reconnecting"}
                                            />
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                        {channels.whatsapp && (
                            <div className="space-y-2">
                                <Checkbox checked={useWa} onChange={setUseWa} label="WhatsApp" description={preview ? `${preview.phone.toLocaleString()} of your leads have a phone number` : undefined} />
                                {useWa && (
                                    <div className="ml-7 max-w-sm">
                                        {numbers === null ? (
                                            <p className="text-[12.5px] text-fg-3">Loading numbers…</p>
                                        ) : numbers.length === 0 ? (
                                            <p className="text-[12.5px] text-fg-3">
                                                No WhatsApp number is connected yet. <Link className="underline" href="/dashboard/whatsapp/settings">Connect one</Link>.
                                            </p>
                                        ) : (
                                            <Field label="Send from">
                                                <Select value={connectionId} onChange={(e) => setConnectionId(e.target.value)} options={numbers.map((n) => ({ value: n.id, label: n.verified_name || n.display_phone_number || "WhatsApp number", hint: n.display_phone_number ?? undefined }))} />
                                            </Field>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                        <p className="text-[12.5px] text-fg-3 lg:col-span-2">Voice joins here once its developer connects it.</p>
                    </div>
                </Card>
            )}

            {step === 2 && (
                <div className="grid items-start gap-6 xl:grid-cols-2">
                    <Card flat title="When to send">
                        <div className="space-y-4">
                            <Field label="Name">
                                <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
                            </Field>
                            <Field label="Days">
                                <DayPicker days={days} label="Sending days" onChange={setDays} />
                            </Field>
                            <div className="grid gap-3 sm:grid-cols-3">
                                <Field label="From">
                                    <TimeSelect value={start} onChange={setStart} />
                                </Field>
                                <Field label="Until">
                                    <TimeSelect value={end} onChange={setEnd} />
                                </Field>
                                <Field label="Time zone">
                                    <TimezonePicker value={timezone} onValueChange={setTimezone} ariaLabel="Time zone" className="h-10 !text-[13px]" />
                                </Field>
                            </div>
                        </div>
                    </Card>
                    <div className="space-y-6">
                    <Card flat className="sp-rule" title="Limits and conditions">
                        <Callout>Always on: a reply or an opt-out on any channel stops that person&apos;s follow-ups, and so does a teammate taking over the conversation.</Callout>
                        <div className="mt-1 divide-y divide-line">
                            <StepperRow title="Most messages one person gets from this outreach in a day" description="Counts email and WhatsApp together. 0 means no limit." value={dailyLimit} min={0} max={5} onChange={setDailyLimit} />
                            {whatsapp && <StepperRow title="WhatsApp starts on day" description="Day 1 is the day you press Start. Email starts on day 1; you can change its wait in the editor." value={waDay} min={1} max={90} onChange={setWaDay} />}
                            {email && whatsapp && (
                                <ToggleRow title="Send WhatsApp only while the email is unopened" description="Turns on open tracking for the emails. Some mail apps hide or fake opens, so treat this as a guide." checked={unopened} onChange={setUnopened} />
                            )}
                        </div>
                    </Card>
                    <Card flat title="When someone replies" description="The AI agent and the alerts are set per channel, and this outreach uses what you already have. What you filled in here is kept while you look: come back with your browser's Back button or New outreach.">
                        <div className="flex flex-wrap gap-2">
                            {email && <Button size="sm" href="/dashboard/email?tab=agents">Email AI agents</Button>}
                            {email && <Button size="sm" variant="ghost" href="/dashboard/email?tab=settings">Email alerts</Button>}
                            {whatsapp && <Button size="sm" href="/dashboard/whatsapp/settings">WhatsApp AI replies and alerts</Button>}
                        </div>
                    </Card>
                    {whatsapp && <WhatsAppGoodPractice />}
                    </div>
                </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
                <Button variant="ghost" icon={ArrowLeft} disabled={step === 0 || busy} onClick={() => setStep((s) => s - 1)}>
                    Back
                </Button>
                {step < STEPS.length - 1 ? (
                    <Button variant="primary" iconRight={ArrowRight} onClick={next}>
                        Next
                    </Button>
                ) : (
                    <Button variant="primary" icon={PenLine} loading={busy} onClick={create}>
                        Write the messages
                    </Button>
                )}
            </div>

            <LeadImportModal
                open={importing}
                onOpenChange={setImporting}
                mode="workspace"
                onToast={(type, message) => toast(message, { tone: type })}
                onImported={(result) => {
                    if (result.leadIds?.length) setLeadIds((l) => [...new Set([...l, ...result.leadIds!])]);
                }}
            />
        </Page>
    );
}

const usableInbox = (a: Inbox) => a.is_active && a.connection_status !== "needs_reconnect" && a.status !== "needs_reconnect";
