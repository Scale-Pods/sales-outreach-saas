"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Plus, Trash2, Upload } from "lucide-react";
import { Button, Callout, Card, Checkbox, Field, Input, NumberStepper, Page, PageHeader, Select, Stepper, Textarea, TimeSelect, ToggleRow, toast } from "@/components/saas/ui";
import { LeadImportModal } from "@/components/email/LeadImportModal";
import { TimezonePicker } from "@/components/email/ui/TimezonePicker";
import { DayPicker } from "@/components/whatsapp/step-timing";
import { usePersistentState } from "@/lib/saas/store";
import { ALL_CHANNELS, CHANNELS_KEY } from "@/lib/outreach/channels";
import { rowSlots, type Slot } from "@/lib/whatsapp/meta-template";
import { encodeParamWithEmpty } from "@/lib/whatsapp/variables";
import { PICKED_KEY, call } from "./add-to-campaign";
import { OptInPrompt } from "./opt-in-prompt";

type Preview = { total: number; email: number; phone: number; both: number; blocked: number; replied: number; shared_numbers: number; no_consent: number };
type Inbox = { id: string; email: string; is_active: boolean; connection_status?: string | null; status?: string | null };
type Num = { id: string; status: string; is_default?: boolean; display_phone_number: string | null; verified_name: string | null };
type Template = { name: string; language: string; status: string; category: string | null; body_text: string | null; components: any; parameter_format: string | null; connection_id: string | null };
type EmailStep = { day: number; subject: string; body: string };
type WaStep = { day: number; template: string; values: string[]; fallbacks: string[] };
type Created = { outreach: { id: string }; added: { channel: "email" | "whatsapp"; added: number; message: string }[] };
type Started = { ok: boolean; warnings?: string[]; code?: string; count?: number; whatsapp_campaign_id?: string };

const STEPS = ["Leads", "Channels", "Messages", "Rules", "Review"];
const FIELDS = ["first_name", "last_name", "company"];
const templateId = (t: { name: string; language: string }) => `${t.name}|${t.language}`;

export function OutreachSetup() {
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
    const [templates, setTemplates] = useState<Template[]>([]);

    const [emailSteps, setEmailSteps] = useState<EmailStep[]>([{ day: 1, subject: "", body: "Hi {{first_name}},\n\n" }]);
    const [waSteps, setWaSteps] = useState<WaStep[]>([{ day: 3, template: "", values: [], fallbacks: [] }]);

    const [name, setName] = useState("");
    const [timezone, setTimezone] = useState("Asia/Kolkata");
    const [days, setDays] = useState<string[]>(["mon", "tue", "wed", "thu", "fri"]);
    const [start, setStart] = useState("10:00");
    const [end, setEnd] = useState("18:00");
    const [dailyLimit, setDailyLimit] = useState(1);
    const [unopened, setUnopened] = useState(false);

    const [busy, setBusy] = useState<"draft" | "start" | null>(null);
    const [created, setCreated] = useState<Created | null>(null);
    const [optIn, setOptIn] = useState<{ campaignId: string; count: number } | null>(null);

    const email = useEmail && channels.email;
    const whatsapp = useWa && channels.whatsapp;

    useEffect(() => {
        try {
            const picked = JSON.parse(sessionStorage.getItem(PICKED_KEY) || "[]");
            if (Array.isArray(picked) && picked.length) setLeadIds(picked.filter((x) => typeof x === "string"));
        } catch {
            /* the leads are picked here instead */
        }
        try {
            setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata");
        } catch {
            /* keeps the default */
        }
        setName(`Outreach ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`);
    }, []);

    useEffect(() => {
        if (!leadIds.length) return setPreview(null);
        let current = true;
        call<Preview>("/api/outreach/preview", { method: "POST", body: JSON.stringify({ lead_ids: leadIds.slice(0, 5000) }) })
            .then((p) => current && setPreview(p))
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
                    setAccountIds(list.filter(usableInbox).map((a) => a.id));
                })
                .catch(() => setInboxes([]));
        if (channels.whatsapp) {
            call<{ connections: Num[] }>("/api/integrations/whatsapp")
                .then((d) => {
                    const list = (d.connections ?? []).filter((c) => c.status === "active");
                    setNumbers(list);
                    setConnectionId(list.find((n) => n.is_default)?.id ?? list[0]?.id ?? "");
                })
                .catch(() => setNumbers([]));
            call<{ templates: Template[] }>("/api/integrations/whatsapp/templates")
                .then((d) => setTemplates(d.templates ?? []))
                .catch(() => setTemplates([]));
        }
    }, [channels.email, channels.whatsapp]);

    const usable = useMemo(
        () => templates.filter((t) => t.status === "APPROVED" && String(t.category || "").toUpperCase() !== "AUTHENTICATION" && (!t.connection_id || !connectionId || t.connection_id === connectionId)),
        [templates, connectionId],
    );
    const templateOf = useCallback((id: string) => usable.find((t) => templateId(t) === id) ?? null, [usable]);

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
            if (email && !accountIds.length) return "Pick at least one inbox to send from.";
            if (whatsapp && numbers && !numbers.length) return "Connect a WhatsApp number first.";
            return null;
        }
        if (i === 2) {
            const list = [...(email ? [emailSteps] : []), ...(whatsapp ? [waSteps] : [])];
            if (list.some((l) => l.some((s, k) => k > 0 && s.day <= l[k - 1].day))) return "Each follow-up needs a later day than the message before it.";
            if (email && !emailSteps[0].subject.trim()) return "The first email needs a subject.";
            if (email && emailSteps.some((s) => !s.body.trim())) return "Every email needs some text.";
            if (whatsapp) {
                for (const s of waSteps) {
                    const t = templateOf(s.template);
                    if (!t) return "Choose an approved template for every WhatsApp message.";
                    if (rowSlots(t).some((slot, k) => !slot.optional && !s.values[k]?.trim())) return `Fill in every blank of the template "${t.name}".`;
                }
            }
            return null;
        }
        if (i === 3) {
            if (!name.trim()) return "Give the outreach a name.";
            if (!days.length) return "Pick at least one sending day.";
            if (start === end) return "The sending hours need two different times.";
            return null;
        }
        return null;
    };

    const next = () => {
        const why = problem(step);
        if (why) return toast(why, { tone: "error" });
        setStep((s) => Math.min(STEPS.length - 1, s + 1));
    };

    const body = () => ({
        name: name.trim(),
        lead_ids: leadIds.slice(0, 5000),
        timezone,
        send_days: days,
        send_window_start: start,
        send_window_end: end,
        ...(email ? { email: { account_ids: accountIds, steps: emailSteps } } : {}),
        ...(whatsapp
            ? {
                  whatsapp: {
                      connection_id: connectionId || null,
                      steps: waSteps.map((s) => {
                          const t = templateOf(s.template)!;
                          return {
                              day: s.day,
                              template: t.name,
                              language: t.language,
                              params: rowSlots(t).map((_, k) => (s.fallbacks[k]?.trim() ? encodeParamWithEmpty(s.values[k] ?? "", { mode: "default", value: s.fallbacks[k] }) : (s.values[k] ?? "").trim())),
                          };
                      }),
                  },
              }
            : {}),
        rules: { daily_limit: dailyLimit, whatsapp_if_email_unopened: email && whatsapp && unopened },
    });

    const open = (id: string) => {
        try {
            sessionStorage.removeItem(PICKED_KEY);
        } catch {
            /* nothing to clear */
        }
        router.push(`/dashboard/outreach/${id}`);
    };

    const startIt = async (id: string) => {
        const out = await call<Started>(`/api/outreach/${id}`, { method: "PATCH", body: JSON.stringify({ action: "start" }) });
        if (!out.ok && out.code === "needs_opt_in") {
            setOptIn({ campaignId: out.whatsapp_campaign_id!, count: out.count ?? 0 });
            return;
        }
        toast("Outreach started", { description: out.warnings?.join(" ") || "Messages go out in the sending hours." });
        open(id);
    };

    const save = async (andStart: boolean) => {
        for (let i = 0; i < STEPS.length - 1; i++) {
            const why = problem(i);
            if (why) {
                setStep(i);
                return toast(why, { tone: "error" });
            }
        }
        setBusy(andStart ? "start" : "draft");
        let made = created;
        try {
            if (!made) {
                made = await call<Created>("/api/outreach", { method: "POST", body: JSON.stringify(body()) });
                setCreated(made);
            }
            if (andStart) await startIt(made.outreach.id);
            else open(made.outreach.id);
        } catch (e: any) {
            // the draft exists once created, so trying again starts it rather than making another
            toast(made ? "Saved as a draft, but it couldn't start" : "Couldn't save it", { description: e.message, tone: "error" });
            if (made) open(made.outreach.id);
        } finally {
            setBusy(null);
        }
    };

    const setEmailStep = (i: number, patch: Partial<EmailStep>) => setEmailSteps((l) => l.map((s, k) => (k === i ? { ...s, ...patch } : s)));
    const setWaStep = (i: number, patch: Partial<WaStep>) => setWaSteps((l) => l.map((s, k) => (k === i ? { ...s, ...patch } : s)));
    const setAt = (list: string[], i: number, v: string) => Array.from({ length: Math.max(list.length, i + 1) }, (_, k) => (k === i ? v : (list[k] ?? "")));

    return (
        <Page width="max-w-4xl">
            <PageHeader title="New outreach" description="One list of leads, followed up on email, WhatsApp or both. A reply or an opt-out on either stops the rest." actions={<Button variant="ghost" icon={ArrowLeft} href="/dashboard/outreach">All outreaches</Button>} />
            <Stepper steps={STEPS} current={step} onStep={created ? undefined : (i) => i < step && setStep(i)} />

            {step === 0 && (
                <Card title="Who is this for?" description="Upload a list, take leads you already have, or pick them on the Leads page.">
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
                            <div className="glass-inset rounded-xl px-4 py-3 text-[13px] text-fg-2">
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
                <Card title="Which channels?" description="Each channel gets its own campaign, which you can also open in its own editor.">
                    <div className="space-y-5">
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
                                <Checkbox checked={useWa} onChange={setUseWa} label="WhatsApp" description={preview ? `${preview.phone.toLocaleString()} of your leads have a phone number${preview.no_consent ? `, ${preview.no_consent.toLocaleString()} with no record that they agreed to WhatsApp messages` : ""}` : undefined} />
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
                        <p className="text-[12.5px] text-fg-3">Voice joins here once its developer connects it.</p>
                    </div>
                </Card>
            )}

            {step === 2 && (
                <>
                    {email && (
                        <Card title="Emails" description="Day 1 is the day you start. You can use {{first_name}}, {{company}} and your own columns. An unsubscribe link is added for you.">
                            <div className="space-y-4">
                                {emailSteps.map((s, i) => (
                                    <div key={i} className="glass-inset space-y-3 rounded-xl p-3">
                                        <StepHead label={`Email ${i + 1}`} day={s.day} onDay={(day) => setEmailStep(i, { day })} onRemove={i > 0 ? () => setEmailSteps((l) => l.filter((_, k) => k !== i)) : undefined} />
                                        <Input aria-label="Subject" placeholder={i > 0 ? "Leave empty to reply in the same thread" : "Subject"} value={s.subject} onChange={(e) => setEmailStep(i, { subject: e.target.value })} />
                                        <Textarea aria-label="Message" rows={6} value={s.body} onChange={(e) => setEmailStep(i, { body: e.target.value })} />
                                    </div>
                                ))}
                                {emailSteps.length < 10 && (
                                    <Button size="sm" icon={Plus} onClick={() => setEmailSteps((l) => [...l, { day: l[l.length - 1].day + 3, subject: "", body: "" }])}>
                                        Add a follow-up
                                    </Button>
                                )}
                            </div>
                        </Card>
                    )}
                    {whatsapp && (
                        <Card title="WhatsApp messages" description="WhatsApp only lets you start a conversation with a template Meta has approved.">
                            <div className="space-y-4">
                                {usable.length === 0 && (
                                    <Callout tone="amber">
                                        No approved template on this number yet. <Link className="underline" href="/dashboard/whatsapp/settings">Make one in Settings, Templates</Link>, then come back.
                                    </Callout>
                                )}
                                {waSteps.map((s, i) => {
                                    const t = templateOf(s.template);
                                    return (
                                        <div key={i} className="glass-inset space-y-3 rounded-xl p-3">
                                            <StepHead label={`Message ${i + 1}`} day={s.day} onDay={(day) => setWaStep(i, { day })} onRemove={i > 0 ? () => setWaSteps((l) => l.filter((_, k) => k !== i)) : undefined} />
                                            <Select value={s.template} placeholder="Choose a template" onChange={(e) => setWaStep(i, { template: e.target.value, values: [], fallbacks: [] })} options={usable.map((x) => ({ value: templateId(x), label: `${x.name} (${x.language})` }))} />
                                            {t?.body_text && <p className="whitespace-pre-wrap rounded-lg border border-tint/10 px-3 py-2 text-[12.5px] leading-relaxed text-fg-2">{t.body_text}</p>}
                                            {t &&
                                                rowSlots(t).map((slot: Slot, k: number) => (
                                                    <div key={slot.key} className="grid gap-2 sm:grid-cols-[1fr_200px]">
                                                        <Field label={`${slot.label}${slot.optional ? " (optional)" : ""}`} aside={<FieldPicks onPick={(f) => setWaStep(i, { values: setAt(s.values, k, `{{${f}}}`) })} />}>
                                                            <Input value={s.values[k] ?? ""} placeholder="Text, or a field like {{first_name}}" onChange={(e) => setWaStep(i, { values: setAt(s.values, k, e.target.value) })} />
                                                        </Field>
                                                        <Field label="If a lead has none">
                                                            <Input value={s.fallbacks[k] ?? ""} placeholder="e.g. there" onChange={(e) => setWaStep(i, { fallbacks: setAt(s.fallbacks, k, e.target.value) })} />
                                                        </Field>
                                                    </div>
                                                ))}
                                        </div>
                                    );
                                })}
                                {waSteps.length < 10 && (
                                    <Button size="sm" icon={Plus} onClick={() => setWaSteps((l) => [...l, { day: l[l.length - 1].day + 3, template: "", values: [], fallbacks: [] }])}>
                                        Add a follow-up
                                    </Button>
                                )}
                            </div>
                        </Card>
                    )}
                </>
            )}

            {step === 3 && (
                <>
                    <Card title="When to send">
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
                    <Card title="Limits and conditions">
                        <div className="space-y-4">
                            <Callout>Always on: a reply or an opt-out on any channel stops that person&apos;s follow-ups, and so does a teammate taking over the conversation.</Callout>
                            <Field label="Most messages one person gets from this outreach in a day" hint="Counts email and WhatsApp together. 0 means no limit.">
                                <NumberStepper value={dailyLimit} min={0} max={5} onChange={setDailyLimit} aria-label="Messages per person per day" />
                            </Field>
                            {email && whatsapp && (
                                <ToggleRow title="Send WhatsApp only while the email is unopened" description="Turns on open tracking for the emails. Some mail apps hide or fake opens, so treat this as a guide." checked={unopened} onChange={setUnopened} />
                            )}
                        </div>
                    </Card>
                    <Card title="When someone replies" description="The AI agent and the alerts are set per channel, and this outreach uses what you already have.">
                        <div className="flex flex-wrap gap-2">
                            {email && <Button size="sm" href="/dashboard/email?tab=agents">Email AI agents</Button>}
                            {email && <Button size="sm" variant="ghost" href="/dashboard/email?tab=settings">Email alerts</Button>}
                            {whatsapp && <Button size="sm" href="/dashboard/whatsapp/settings">WhatsApp AI replies and alerts</Button>}
                        </div>
                    </Card>
                </>
            )}

            {step === 4 && (
                <Card title={name} description="Check it, then start. Nothing is sent until you do.">
                    <div className="space-y-4 text-[13px] text-fg-2">
                        <p>
                            <span className="font-semibold text-fg">{leadIds.length.toLocaleString()} leads</span>
                            {preview ? `, ${preview.blocked} of them opted out and left out.` : "."}
                        </p>
                        <ul className="space-y-1">
                            {[
                                ...(email ? emailSteps.map((s, i) => ({ day: s.day, text: `Email: ${s.subject.trim() || (i > 0 ? "reply in the same thread" : "")}` })) : []),
                                ...(whatsapp ? waSteps.map((s) => ({ day: s.day, text: `WhatsApp: ${templateOf(s.template)?.name ?? ""}` })) : []),
                            ]
                                .sort((a, b) => a.day - b.day)
                                .map((x, i) => (
                                    <li key={i} className="flex gap-3">
                                        <span className="w-14 shrink-0 font-semibold text-fg">Day {x.day}</span>
                                        <span>{x.text}</span>
                                    </li>
                                ))}
                        </ul>
                        <p>
                            {days.map((d) => d[0].toUpperCase() + d.slice(1)).join(", ")}, {start} to {end} ({timezone}). {dailyLimit ? `At most ${dailyLimit} a day per person.` : "No daily limit."}
                            {email && whatsapp && unopened ? " WhatsApp only while the email is unopened." : ""}
                        </p>
                        {whatsapp && preview && preview.no_consent > 0 && <Callout tone="amber">{preview.no_consent} have no record that they agreed to WhatsApp messages. You&apos;ll be asked about them when you start.</Callout>}
                    </div>
                </Card>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
                <Button variant="ghost" icon={ArrowLeft} disabled={step === 0 || Boolean(created)} onClick={() => setStep((s) => s - 1)}>
                    Back
                </Button>
                {step < STEPS.length - 1 ? (
                    <Button variant="primary" iconRight={ArrowRight} onClick={next}>
                        Next
                    </Button>
                ) : (
                    <div className="flex flex-wrap gap-2">
                        <Button loading={busy === "draft"} disabled={busy !== null} onClick={() => save(false)}>
                            Save as draft
                        </Button>
                        <Button variant="primary" loading={busy === "start"} disabled={busy !== null} onClick={() => save(true)}>
                            Start outreach
                        </Button>
                    </div>
                )}
            </div>

            <OptInPrompt
                open={optIn}
                onClose={() => created && open(created.outreach.id)}
                onDone={async () => {
                    setOptIn(null);
                    if (!created) return;
                    try {
                        await startIt(created.outreach.id);
                    } catch (e: any) {
                        toast("It couldn't start", { description: e.message, tone: "error" });
                        open(created.outreach.id);
                    }
                }}
            />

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

function StepHead({ label, day, onDay, onRemove }: { label: string; day: number; onDay: (d: number) => void; onRemove?: () => void }) {
    return (
        <div className="flex items-center gap-3">
            <span className="text-[13px] font-semibold text-fg">{label}</span>
            <span className="flex-1" />
            <span className="text-[12px] text-fg-3">Day</span>
            <NumberStepper value={day} min={1} max={90} onChange={onDay} aria-label={`${label}: day`} />
            {onRemove && <Button size="sm" variant="ghost" icon={Trash2} aria-label={`Remove ${label}`} onClick={onRemove} />}
        </div>
    );
}

function FieldPicks({ onPick }: { onPick: (field: string) => void }) {
    return (
        <span className="flex gap-2">
            {FIELDS.map((f) => (
                <button key={f} type="button" className="text-[11.5px] text-fg-3 underline hover:text-fg" onClick={() => onPick(f)}>
                    {f.replace("_", " ")}
                </button>
            ))}
        </span>
    );
}
