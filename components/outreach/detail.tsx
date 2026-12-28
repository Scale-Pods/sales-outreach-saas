"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, ChevronLeft, ChevronRight, LayoutDashboard, Mail, MessageSquareText, Pause, Pencil, Play, Plus, Trash2, Upload, Users } from "lucide-react";
import { Badge, Button, EmptyState, Input, Modal, Page, Tabs, fmtDate, toast } from "@/components/saas/ui";
import { confirmDialog } from "@/components/platform/dialogs";
import { LeadImportModal } from "@/components/email/LeadImportModal";
import { PICKED_KEY, call } from "./add-to-campaign";
import { EditLead } from "@/components/leads/edit-lead";
import { CHANNEL_LABEL, STATUS } from "./list";
import { EmailEditor } from "./email-editor";
import { Overview } from "./overview";
import type { Channel, Detail, Enrolment, StudioTab } from "./types";
import { WhatsAppEditor } from "./whatsapp-editor";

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
    const [editing, setEditing] = useState<string | null>(null);
    /** the name being typed; null while it isn't being changed */
    const [naming, setNaming] = useState<string | null>(null);
    const [timeline, setTimeline] = useState<Timeline | null>(null);
    const [importing, setImporting] = useState(false);
    const [tab, setTab] = useState<StudioTab>("overview");
    // an editor stays open behind the other tabs, so nothing half-written is lost
    const [opened, setOpened] = useState<Partial<Record<Channel, number>>>({});
    const [waDirty, setWaDirty] = useState(false);

    const load = useCallback(() => {
        call<Detail>(`/api/outreach/${id}?page=${page}`)
            .then((d) => {
                setData(d);
                setError(null);
            })
            .catch((e: Error) => setError(e.message));
    }, [id, page]);
    useEffect(load, [load]);

    const show = useCallback(
        (next: StudioTab) => {
            setTab(next);
            // the address remembers the tab, so Back from another page returns to it
            const url = new URL(window.location.href);
            if (next === "overview") url.searchParams.delete("tab");
            else url.searchParams.set("tab", next);
            window.history.replaceState(window.history.state, "", url);
            if (next === "email" || next === "whatsapp") setOpened((o) => ({ ...o, [next]: o[next] ?? 0 }));
            // what was written in an editor shows on the other tabs
            else load();
        },
        [load],
    );
    useEffect(() => {
        const asked = new URLSearchParams(window.location.search).get("tab");
        if (asked === "email" || asked === "whatsapp" || asked === "leads") show(asked);
        // only on arriving
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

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

    /** An open editor loads again after the campaign changed under it, unless that would lose unsaved work. */
    const reopen = () => setOpened((o) => ({ ...o, ...(o.email !== undefined ? { email: o.email + 1 } : {}), ...(o.whatsapp !== undefined && !waDirty ? { whatsapp: o.whatsapp + 1 } : {}) }));

    const start = (channel?: Channel) => {
        if (waDirty) {
            show("whatsapp");
            return toast("Save your WhatsApp messages first", { description: "Press Create or Save in the editor, then start.", tone: "error" });
        }
        return act(async () => {
            const out = await call<{ ok: boolean; warnings?: string[] }>(`/api/outreach/${id}`, { method: "PATCH", body: JSON.stringify({ action: "start", channel }) });
            toast("Outreach running", { description: out.warnings?.join(" ") || "Messages go out in the sending hours." });
            reopen();
        }, "It couldn't start");
    };

    const saveRules = (next: Record<string, unknown>) =>
        act(async () => {
            await call(`/api/outreach/${id}`, { method: "PATCH", body: JSON.stringify({ action: "rules", ...next }) });
        }, "Couldn't save the rules");

    const pause = (channel?: Channel) =>
        act(async () => {
            await call(`/api/outreach/${id}`, { method: "PATCH", body: JSON.stringify({ action: "pause", channel }) });
            toast(channel ? `${CHANNEL_LABEL[channel]} paused.` : "Paused. Nothing more goes out until you resume.");
            reopen();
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

    const rename = () => {
        const name = naming?.trim();
        setNaming(null);
        if (!name || name === data?.outreach.name) return;
        act(async () => {
            await call(`/api/outreach/${id}`, { method: "PATCH", body: JSON.stringify({ action: "rename", name }) });
            toast("Renamed");
            // the editors show the campaigns' names, so they open again with the new ones
            reopen();
        }, "Couldn't rename it");
    };

    const addLeads = (leadIds: string[]) =>
        act(async () => {
            const out = await call<{ added: { channel: Channel; added: number; message: string }[] }>(`/api/outreach/${id}/leads`, { method: "POST", body: JSON.stringify({ lead_ids: leadIds.slice(0, 5000) }) });
            toast("Leads added", { description: out.added.map((a) => `${CHANNEL_LABEL[a.channel]}: ${a.added} added. ${a.message}`).join(" ") });
            reopen();
        }, "Couldn't add them");

    const pauseLead = (leadId: string, paused: boolean) =>
        act(async () => {
            await call(`/api/outreach/${id}/leads/${leadId}`, { method: "PATCH", body: JSON.stringify({ paused }) });
            setTimeline((t) => (t ? { ...t, paused } : t));
        }, "Couldn't change it");

    if (error)
        return (
            <Page>
                <EmptyState flat icon={Pause} title="Could not load this outreach" description={error} action={<Button href="/dashboard/outreach">All outreaches</Button>} />
            </Page>
        );
    if (!data) return <Page>Loading…</Page>;

    const o = data.outreach;
    const channels = data.campaigns.map((c) => c.channel).sort();
    const running = o.status === "active";
    const campaign = (c: Channel) => data.campaigns.find((x) => x.channel === c);
    const emailCampaign = campaign("email");
    const waCampaign = campaign("whatsapp");
    const addLeadsNow = () => setImporting(true);
    const tabs = [
        { value: "overview" as const, label: "Overview", icon: LayoutDashboard },
        ...(emailCampaign ? [{ value: "email" as const, label: "Email", icon: Mail }] : []),
        ...(waCampaign ? [{ value: "whatsapp" as const, label: "WhatsApp", icon: MessageSquareText }] : []),
        { value: "leads" as const, label: "Leads", icon: Users },
    ];
    const pane = (name: StudioTab, children: ReactNode) => (
        <div hidden={tab !== name}>{children}</div>
    );

    return (
        <div className="w-full space-y-3 pb-10">
            {/* one slim bar, so the editors keep their height; it steps aside in an editor's focus view */}
            <div className="sp-outreach-bar flex flex-wrap items-center gap-x-4 gap-y-2">
                <Button size="sm" variant="ghost" icon={ArrowLeft} href="/dashboard/outreach" aria-label="All outreaches">
                    All
                </Button>
                <div className="flex min-w-0 items-center gap-2">
                    {naming === null ? (
                        <button type="button" className="group flex min-w-0 items-center gap-1.5" onClick={() => setNaming(o.name)} title="Rename this outreach">
                            <h1 className="truncate text-[16px] font-semibold text-fg">{o.name}</h1>
                            <Pencil size={13} className="shrink-0 text-fg-3 group-hover:text-fg" />
                        </button>
                    ) : (
                        <Input
                            className="!h-8 w-64"
                            autoFocus
                            value={naming}
                            maxLength={120}
                            aria-label="Outreach name"
                            onChange={(e) => setNaming(e.target.value)}
                            onBlur={rename}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                                if (e.key === "Escape") setNaming(null);
                            }}
                        />
                    )}
                    <Badge tone={STATUS[o.status][0]} dot>
                        {STATUS[o.status][1]}
                    </Badge>
                    {running && o.paused_channels?.length ? <Badge tone="amber">{o.paused_channels.map((c) => CHANNEL_LABEL[c]).join(" and ")} paused</Badge> : null}
                </div>
                <Tabs variant="line" value={tab} onChange={(t) => show(t as StudioTab)} tabs={tabs} />
                <div className="ml-auto flex flex-wrap items-center gap-2">
                    <span className="hidden text-[12px] text-fg-3 xl:inline">{data.total.toLocaleString()} leads</span>
                    <Button size="sm" icon={Upload} disabled={busy} onClick={addLeadsNow}>
                        Add leads
                    </Button>
                    {o.status === "draft" && <Button size="sm" variant="ghost" icon={Trash2} disabled={busy} onClick={remove} aria-label="Delete this outreach">Delete</Button>}
                    {running ? (
                        <Button size="sm" icon={Pause} loading={busy} onClick={() => pause()}>
                            Pause everything
                        </Button>
                    ) : (
                        <Button size="sm" variant="primary" icon={Play} loading={busy} onClick={() => start()}>
                            {o.status === "draft" ? "Start outreach" : "Resume"}
                        </Button>
                    )}
                </div>
            </div>

            {tab === "overview" && <Overview data={data} busy={busy} onOpen={show} onPause={(c) => pause(c)} onResume={(c) => start(c)} onRules={saveRules} />}
            {emailCampaign && opened.email !== undefined && pane("email", <EmailEditor key={opened.email} campaignId={emailCampaign.id} onExit={() => show("overview")} onAddLeads={addLeadsNow} />)}
            {waCampaign && opened.whatsapp !== undefined && pane("whatsapp", <WhatsAppEditor key={opened.whatsapp} campaignId={waCampaign.id} onExit={() => show("overview")} onSaved={load} onAddLeads={addLeadsNow} onDirty={setWaDirty} />)}

            {pane(
                "leads",
                <div className="space-y-4">
            <div className="overflow-x-auto border-y border-tint/[0.08]">
                <table className="w-full min-w-[960px] text-left text-[12.5px]">
                    <thead>
                        <tr className="border-b text-[11px] text-fg-3" style={{ borderColor: "var(--line)" }}>
                            <th className="px-4 py-3 font-semibold">Lead</th>
                            <th className="px-4 py-3 font-semibold">Email</th>
                            <th className="px-4 py-3 font-semibold">Phone</th>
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
                                <td className="break-all px-4 py-3 text-fg-2">{l.email ?? <span className="text-fg-3">None</span>}</td>
                                <td className="whitespace-nowrap px-4 py-3 font-mono text-fg-2">{l.phone ?? <span className="font-sans text-fg-3">None</span>}</td>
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
                                    <Button size="sm" variant="ghost" icon={Pencil} disabled={busy} onClick={() => setEditing(l.id)}>
                                        Edit
                                    </Button>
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

                </div>,
            )}

            <EditLead leadId={editing} outreachId={id} onClose={() => setEditing(null)} onSaved={load} />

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
        </div>
    );
}
