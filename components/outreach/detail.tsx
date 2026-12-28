"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, ChevronLeft, ChevronRight, ExternalLink, Pause, Play, Plus, Trash2, Upload } from "lucide-react";
import { Badge, Button, Card, EmptyState, Modal, Page, PageHeader, StatRow, fmtDate, toast } from "@/components/saas/ui";
import { confirmDialog } from "@/components/platform/dialogs";
import { LeadImportModal } from "@/components/email/LeadImportModal";
import { PICKED_KEY, call } from "./add-to-campaign";
import { CHANNEL_LABEL, STATUS, type OutreachRow } from "./list";

type Channel = "email" | "whatsapp";
type Enrolment = { status: string; step: number; next_send_at: string | null; note: string | null } | null;
type Lead = { id: string; name: string; company: string | null; paused: boolean; has_email: boolean; has_phone: boolean; channels: Partial<Record<Channel, Enrolment>> };
type Campaign = { id: string; channel: Channel; status: string; total: number; waiting: number; replied: number; unsubscribed: number; failed: number; no_address: number };
type Detail = { outreach: OutreachRow & { rules: { daily_limit?: number; whatsapp_if_email_unopened?: boolean } }; campaigns: Campaign[]; total: number; page: number; page_size: number; leads: Lead[] };
type Item = { at: string; channel: Channel; direction: "outbound" | "inbound"; title: string | null; text: string; status: string | null };
type Timeline = { name: string; email: string | null; phone: string | null; paused: boolean; items: Item[] };

type Tone = "blue" | "green" | "amber" | "red" | "slate";
/** What the table says about one person on one channel. */
function state(e: Enrolment, hasAddress: boolean, channel: Channel): { tone: Tone; label: string; detail: string | null } {
    if (!e) return hasAddress ? { tone: "slate", label: "Left out", detail: "Opted out, or already in under another lead" } : { tone: "slate", label: channel === "email" ? "No email address" : "No phone number", detail: null };
    const step = `message ${e.step}`;
    switch (e.status) {
        case "replied":
            return { tone: "green", label: "Replied", detail: e.note };
        case "unsubscribed":
            return { tone: "red", label: "Opted out", detail: e.note };
        case "bounced":
            return { tone: "red", label: "Bounced", detail: e.note };
        case "failed":
            return { tone: "red", label: "Stopped", detail: e.note };
        case "auto_replied":
            return { tone: "amber", label: "Auto reply", detail: e.note };
        case "pending":
        case "queued":
        case "sent":
            return e.next_send_at
                ? { tone: "blue", label: `Waiting for ${step}`, detail: e.note }
                : e.status === "sent"
                  ? { tone: "slate", label: "All sent", detail: null }
                  : { tone: "slate", label: "Waiting", detail: e.note };
        default:
            return { tone: "slate", label: e.status, detail: e.note };
    }
}

export function OutreachDetail() {
    const { id } = useParams<{ id: string }>();
    const router = useRouter();
    const [data, setData] = useState<Detail | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [page, setPage] = useState(0);
    const [busy, setBusy] = useState(false);
    const [openLead, setOpenLead] = useState<string | null>(null);
    const [timeline, setTimeline] = useState<Timeline | null>(null);
    const [importing, setImporting] = useState(false);

    const load = useCallback(() => {
        call<Detail>(`/api/outreach/${id}?page=${page}`)
            .then((d) => {
                setData(d);
                setError(null);
            })
            .catch((e: Error) => setError(e.message));
    }, [id, page]);
    useEffect(load, [load]);

    useEffect(() => {
        setTimeline(null);
        if (!openLead) return;
        let current = true;
        call<Timeline>(`/api/outreach/${id}/leads/${openLead}`)
            .then((t) => current && setTimeline(t))
            .catch((e: Error) => {
                toast("Couldn't load their messages", { description: e.message, tone: "error" });
                setOpenLead(null);
            });
        return () => {
            current = false;
        };
    }, [id, openLead]);

    const act = async (what: () => Promise<void>, failed: string) => {
        setBusy(true);
        try {
            await what();
        } catch (e: any) {
            toast(failed, { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
            load();
        }
    };

    const start = (channel?: Channel) =>
        act(async () => {
            const out = await call<{ ok: boolean; warnings?: string[] }>(`/api/outreach/${id}`, { method: "PATCH", body: JSON.stringify({ action: "start", channel }) });
            toast("Outreach running", { description: out.warnings?.join(" ") || "Messages go out in the sending hours." });
        }, "It couldn't start");

    const pause = (channel?: Channel) =>
        act(async () => {
            await call(`/api/outreach/${id}`, { method: "PATCH", body: JSON.stringify({ action: "pause", channel }) });
            toast(channel ? `${CHANNEL_LABEL[channel]} paused.` : "Paused. Nothing more goes out until you resume.");
        }, "Couldn't pause it");

    const remove = async () => {
        if (!(await confirmDialog({ title: `Delete "${data?.outreach.name}"?`, description: "Its campaigns go with it. Your leads stay.", confirmLabel: "Delete", danger: true }))) return;
        setBusy(true);
        try {
            await call(`/api/outreach/${id}`, { method: "DELETE" });
            router.push("/dashboard/outreach");
        } catch (e: any) {
            toast("Couldn't delete it", { description: e.message, tone: "error" });
            setBusy(false);
        }
    };

    const addLeads = (leadIds: string[]) =>
        act(async () => {
            const out = await call<{ added: { channel: Channel; added: number; message: string }[] }>(`/api/outreach/${id}/leads`, { method: "POST", body: JSON.stringify({ lead_ids: leadIds.slice(0, 5000) }) });
            toast("Leads added", { description: out.added.map((a) => `${CHANNEL_LABEL[a.channel]}: ${a.added} added. ${a.message}`).join(" ") });
        }, "Couldn't add them");

    const pauseLead = (leadId: string, paused: boolean) =>
        act(async () => {
            await call(`/api/outreach/${id}/leads/${leadId}`, { method: "PATCH", body: JSON.stringify({ paused }) });
            setTimeline((t) => (t ? { ...t, paused } : t));
        }, "Couldn't change it");

    if (error)
        return (
            <Page>
                <EmptyState icon={Pause} title="Could not load this outreach" description={error} action={<Button href="/dashboard/outreach">All outreaches</Button>} />
            </Page>
        );
    if (!data) return <Page>Loading…</Page>;

    const o = data.outreach;
    const channels = data.campaigns.map((c) => c.channel).sort();
    const running = o.status === "active";

    return (
        <Page width="max-w-7xl">
            <PageHeader
                title={o.name}
                description={`${data.total.toLocaleString()} leads on ${o.channels.map((c) => CHANNEL_LABEL[c]).join(" + ")}`}
                actions={
                    <>
                        <Button variant="ghost" icon={ArrowLeft} href="/dashboard/outreach">
                            All
                        </Button>
                        <Button icon={Upload} disabled={busy} onClick={() => setImporting(true)}>
                            Upload more
                        </Button>
                        {o.status === "draft" && <Button variant="ghost" icon={Trash2} disabled={busy} onClick={remove}>Delete</Button>}
                        {running ? (
                            <Button icon={Pause} loading={busy} onClick={() => pause()}>
                                Pause everything
                            </Button>
                        ) : (
                            <Button variant="primary" icon={Play} loading={busy} onClick={() => start()}>
                                {o.status === "draft" ? "Start" : "Resume"}
                            </Button>
                        )}
                    </>
                }
            />

            <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-fg-3">
                <Badge tone={STATUS[o.status][0]} dot>
                    {STATUS[o.status][1]}
                </Badge>
                <span>{o.rules.daily_limit ? `At most ${o.rules.daily_limit} a day per person.` : "No daily limit."}</span>
                {o.rules.whatsapp_if_email_unopened && <span>WhatsApp only while the email is unopened.</span>}
            </div>

            <div className="grid gap-4 md:grid-cols-2">
                {data.campaigns.map((c) => (
                    <Card
                        key={c.id}
                        title={CHANNEL_LABEL[c.channel]}
                        description={c.total === 0 ? "Nobody to message" : c.status === "active" && running ? "Sending" : c.status === "completed" ? "Finished" : c.status === "draft" ? "Not started" : "Paused"}
                        actions={
                            <>
                                {running && c.status === "active" && (
                                    <Button size="sm" variant="ghost" icon={Pause} disabled={busy} onClick={() => pause(c.channel)}>
                                        Pause
                                    </Button>
                                )}
                                {running && c.status === "paused" && (
                                    <Button size="sm" variant="ghost" icon={Play} disabled={busy} onClick={() => start(c.channel)}>
                                        Resume
                                    </Button>
                                )}
                                <Button size="sm" variant="ghost" iconRight={ExternalLink} href={c.channel === "email" ? `/dashboard/email?tab=campaigns&campaignId=${c.id}` : "/dashboard/whatsapp/campaigns"}>
                                    Open campaign
                                </Button>
                            </>
                        }
                    >
                        {c.no_address > 0 && (
                            <p className="mb-3 text-[12px] text-amber-500">
                                {c.no_address === data.total ? "None of these leads has" : `${c.no_address.toLocaleString()} of ${data.total.toLocaleString()} leads don't have`} {c.channel === "email" ? "an email address" : "a phone number"}, so {c.no_address === data.total ? `no ${CHANNEL_LABEL[c.channel]} goes out` : "they're left off this channel"}.
                            </p>
                        )}
                        <StatRow
                            bare
                            items={[
                                { label: "Leads", value: c.total.toLocaleString() },
                                { label: "Waiting", value: c.waiting.toLocaleString() },
                                { label: "Replied", value: c.replied.toLocaleString() },
                                { label: "Opted out", value: c.unsubscribed.toLocaleString() },
                                { label: "Failed", value: c.failed.toLocaleString() },
                            ]}
                        />
                    </Card>
                ))}
            </div>

            <div className="glass overflow-x-auto rounded-2xl">
                <table className="w-full min-w-[720px] text-left text-[12.5px]">
                    <thead>
                        <tr className="border-b text-[11px] text-fg-3" style={{ borderColor: "var(--line)" }}>
                            <th className="px-4 py-3 font-semibold">Lead</th>
                            {channels.map((c) => (
                                <th key={c} className="px-4 py-3 font-semibold">{CHANNEL_LABEL[c]}</th>
                            ))}
                            <th className="px-4 py-3" />
                        </tr>
                    </thead>
                    <tbody>
                        {data.leads.map((l) => (
                            <tr key={l.id} className="border-b align-top last:border-0 hover:bg-tint/[0.02]" style={{ borderColor: "var(--line)" }}>
                                <td className="px-4 py-3">
                                    <button type="button" className="text-left font-semibold text-fg hover:underline" onClick={() => setOpenLead(l.id)}>
                                        {l.name || "No name"}
                                    </button>
                                    <p className="text-[11.5px] text-fg-3">{l.company}</p>
                                </td>
                                {channels.map((c) => {
                                    const s = state(l.channels[c] ?? null, c === "email" ? l.has_email : l.has_phone, c);
                                    const next = l.channels[c]?.next_send_at;
                                    return (
                                        <td key={c} className="px-4 py-3">
                                            <Badge tone={s.tone} dot>
                                                {s.label}
                                            </Badge>
                                            {next && <p className="text-[11.5px] text-fg-3">Next: {fmtDate(next, true)}</p>}
                                            {s.detail && <p className="max-w-[260px] text-[11.5px] text-fg-3">{s.detail}</p>}
                                        </td>
                                    );
                                })}
                                <td className="whitespace-nowrap px-4 py-3 text-right">
                                    {l.paused && <Badge tone="amber">Paused</Badge>}
                                    <Button size="sm" variant="ghost" icon={l.paused ? Play : Pause} disabled={busy} onClick={() => pauseLead(l.id, !l.paused)}>
                                        {l.paused ? "Resume" : "Pause"}
                                    </Button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {data.total > data.page_size && (
                    <div className="flex items-center justify-end gap-2 border-t px-4 py-3" style={{ borderColor: "var(--line)" }}>
                        <Button size="sm" variant="ghost" icon={ChevronLeft} disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                            Previous
                        </Button>
                        <span className="text-[12px] text-fg-3">
                            {page * data.page_size + 1}–{Math.min((page + 1) * data.page_size, data.total)} of {data.total.toLocaleString()}
                        </span>
                        <Button size="sm" variant="ghost" iconRight={ChevronRight} disabled={(page + 1) * data.page_size >= data.total} onClick={() => setPage((p) => p + 1)}>
                            Next
                        </Button>
                    </div>
                )}
            </div>
            <Button
                size="sm"
                variant="ghost"
                icon={Plus}
                href="/dashboard/leads"
                onClick={() => {
                    try {
                        sessionStorage.removeItem(PICKED_KEY);
                    } catch {
                        /* nothing to clear */
                    }
                }}
            >
                Upload or pick leads on the Leads page
            </Button>

            <Modal
                open={openLead !== null}
                onClose={() => setOpenLead(null)}
                width={640}
                title={timeline?.name || "Messages"}
                description={timeline ? [timeline.email, timeline.phone].filter(Boolean).join(" · ") : undefined}
                footer={
                    timeline && openLead ? (
                        <Button icon={timeline.paused ? Play : Pause} loading={busy} onClick={() => pauseLead(openLead, !timeline.paused)}>
                            {timeline.paused ? "Resume this lead" : "Pause this lead"}
                        </Button>
                    ) : undefined
                }
            >
                {!timeline ? (
                    <p className="text-[13px] text-fg-3">Loading…</p>
                ) : timeline.items.length === 0 ? (
                    <p className="text-[13px] text-fg-3">Nothing sent or received yet.</p>
                ) : (
                    <ol className="max-h-[60vh] space-y-3 overflow-y-auto sp-scroll pr-1">
                        {timeline.items.map((m, i) => (
                            <li key={i} className={m.direction === "inbound" ? "glass-inset mr-8 rounded-xl px-3 py-2" : "ml-8 rounded-xl border border-tint/10 px-3 py-2"}>
                                <p className="text-[11px] text-fg-3">
                                    {CHANNEL_LABEL[m.channel]} · {m.direction === "inbound" ? "From them" : "Sent"} · {fmtDate(m.at, true)}
                                    {m.status ? ` · ${m.status}` : ""}
                                </p>
                                {m.title && <p className="text-[12.5px] font-semibold text-fg">{m.title}</p>}
                                <p className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-fg-2">{m.text}</p>
                            </li>
                        ))}
                    </ol>
                )}
            </Modal>

            <LeadImportModal
                open={importing}
                onOpenChange={setImporting}
                mode="workspace"
                onToast={(type, message) => toast(message, { tone: type })}
                onImported={(result) => {
                    if (result.leadIds?.length) addLeads(result.leadIds);
                }}
            />
        </Page>
    );
}
