"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
    Activity, AlertTriangle, ArrowLeft, Bot, Building2, ClipboardList, ExternalLink, Inbox, KeyRound, LifeBuoy, Link2, LogIn, Mail, Megaphone, Pause, Pencil, Phone, Play, Receipt, RefreshCw, RotateCcw, Settings, Trash2, Users,
} from "lucide-react";
import { Badge, Button, Callout, Card, Checkbox, CopyField, EmptyState, Input, Modal, PageHeader, StatCard, Tabs, fmtDate, toast } from "@/components/saas/ui";
import { SupportAdmin } from "@/components/admin/support-admin";
import { PlanCard } from "./plan-card";
import { MaqsamLineCard } from "./maqsam-line";
import { WorkspaceCosts } from "./api-costs";
import { WorkspaceProblems, voiceProblems } from "./workspace-problems";
import { ACCENT, Err, LinkBtn, Loading, Mono, Row, STATUS_TONE, Section, Table, api, enterWorkspace, runAction, useAdminData } from "./kit";
import { MARKETS, STACKS, stackFor, type VoiceStack } from "@/lib/voice/stack";

type Tab = "overview" | "problems" | "costs" | "voice" | "email" | "support" | "members" | "activity" | "danger";
const TABS: Tab[] = ["overview", "problems", "costs", "voice", "email", "support", "members", "activity", "danger"];

/** Pages of the customer app the admin can jump straight into, as this workspace. */
const ENTER: { label: string; path: string; icon: typeof Phone }[] = [
    { label: "Dashboard", path: "/dashboard", icon: Building2 },
    { label: "Voice agents", path: "/dashboard/voice", icon: Bot },
    { label: "Voice setup", path: "/dashboard/voice/setup", icon: Settings },
    { label: "Campaigns", path: "/dashboard/voice/campaigns", icon: Megaphone },
    { label: "Call logs", path: "/dashboard/voice/logs", icon: Phone },
    { label: "Email inboxes", path: "/dashboard/email?tab=fleet", icon: Inbox },
    { label: "Email campaigns", path: "/dashboard/email?tab=campaigns", icon: Mail },
    { label: "Leads", path: "/dashboard/email?tab=leads", icon: Users },
    { label: "Unibox", path: "/dashboard/email?tab=unibox", icon: Inbox },
    { label: "Email settings", path: "/dashboard/email?tab=settings", icon: Settings },
    { label: "Credentials", path: "/dashboard/credentials", icon: KeyRound },
    { label: "Help & support", path: "/dashboard/support", icon: LifeBuoy },
    { label: "Settings", path: "/dashboard/settings", icon: Settings },
];

const St = ({ s }: { s?: string | null }) => (s ? <Badge tone={STATUS_TONE[s] ?? "slate"}>{s.replace(/_/g, " ")}</Badge> : <span>—</span>);

/** One client workspace: everything about it, voice + email, with the fixes the team needs. */
export function WorkspaceDetail({ id, initialTab }: { id: string; initialTab?: string }) {
    const router = useRouter();
    const { data: d, error, loading, reload } = useAdminData<any>(`/api/admin/workspaces/${id}`);
    const [tab, setTab] = useState<Tab>(TABS.includes(initialTab as Tab) ? (initialTab as Tab) : "overview");
    const [revealed, setRevealed] = useState<Record<string, string>>({});
    const [rename, setRename] = useState<string | null>(null);
    const [del, setDel] = useState(false);
    const [confirm, setConfirm] = useState("");
    const [alsoUsers, setAlsoUsers] = useState(true);
    const [wipe, setWipe] = useState(false);
    const [wipeText, setWipeText] = useState("");
    const [busy, setBusy] = useState<string | null>(null);

    const act = async (key: string, body: Record<string, unknown>) => {
        setBusy(key);
        const ok = await runAction(`/api/admin/workspaces/${id}/actions`, body);
        setBusy(null);
        if (ok) setTimeout(reload, body.action === "recrawl_kb" || body.action === "reanalyse_call" ? 2500 : 0);
    };
    const patch = async (body: Record<string, unknown>) => {
        if (await runAction(`/api/admin/workspaces/${id}`, body, "Saved", "PATCH")) reload();
    };
    const reveal = async (provider: string) => {
        try {
            const r = await api<{ value: unknown }>(`/api/admin/workspaces/${id}/secret?provider=${provider}`);
            setRevealed((x) => ({ ...x, [provider]: typeof r.value === "string" ? r.value : JSON.stringify(r.value, null, 2) }));
        } catch (e) {
            toast("Could not reveal", { description: (e as Error).message, tone: "error" });
        }
    };
    const remove = async () => {
        setBusy("delete");
        try {
            const r = await api<{ deleted: Record<string, number>; recordings: number; usersDeleted: number }>(`/api/admin/workspaces/${id}${alsoUsers ? "?users=1" : ""}`, { method: "DELETE" });
            toast("Workspace deleted", { description: `${Object.values(r.deleted).reduce((a, b) => a + b, 0)} rows, ${r.recordings} recordings, ${r.usersDeleted} logins removed.` });
            router.push("/admin/workspaces");
        } catch (e) {
            toast("Delete failed", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };
    const changeTab = (t: Tab) => {
        setTab(t);
        window.history.replaceState(null, "", `/admin/workspaces/${id}${t === "overview" ? "" : `?tab=${t}`}`);
    };

    if (error) return <div className="space-y-4"><Button variant="ghost" icon={ArrowLeft} onClick={() => router.push("/admin/workspaces")}>All workspaces</Button><EmptyState icon={Building2} title="Could not load the workspace" description={error} /></div>;
    if (!d) return <Loading />;
    const w = d.workspace;
    const s = d.settings;
    const em = d.email ?? { inboxes: [], campaigns: 0, sent7: 0, replies7: 0, bounced7: 0, unread: 0 };
    const failed = (d.attempts ?? []).filter((a: any) => a.status === "failed").length;
    const openTickets = (d.tickets ?? []).filter((t: any) => t.status !== "resolved").length;
    const ws = { id: w.id, name: w.name };
    const setting = (key: string) => (d.appSettings ?? []).find((r: any) => r.key === key)?.value ?? null;
    const maqsamRequest = setting("voice.maqsam_request");
    const profileMarket = setting("voice.profile")?.market;
    const profileStack = setting("voice.profile")?.stack;
    const showMaqsam = !!maqsamRequest || (profileStack === "maqsam_vapi" || (!profileStack && profileMarket ? stackFor(profileMarket) === "maqsam_vapi" : false));
    const maqsamConnected = d.credentials.some((c: any) => c.provider === "maqsam" && c.status === "connected");

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <Button variant="ghost" icon={ArrowLeft} onClick={() => router.push("/admin/workspaces")}>All workspaces</Button>
                <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" icon={RefreshCw} loading={loading} onClick={reload}>Refresh</Button>
                    <Button variant="primary" icon={LogIn} title="Open the app as this client. What you change applies to them and is logged." onClick={() => enterWorkspace(ws)}>Enter workspace</Button>
                </div>
            </div>
            <PageHeader
                icon={Building2}
                accent={ACCENT}
                eyebrow="Workspace"
                title={w.name}
                description={`Owner ${w.owner_email ?? "—"} · created ${fmtDate(w.created_at, true)}`}
            />
            <Tabs
                value={tab}
                onChange={changeTab}
                tabs={[
                    { value: "overview", label: "Overview", icon: Building2 },
                    { value: "problems", label: "Problems", icon: AlertTriangle, badge: voiceProblems(d).length || undefined },
                    { value: "costs", label: "Costs", icon: Receipt },
                    { value: "voice", label: "Voice", icon: Phone, badge: failed || undefined },
                    { value: "email", label: "Email", icon: Mail },
                    { value: "support", label: "Support", icon: LifeBuoy, badge: openTickets || undefined },
                    { value: "members", label: "Members", icon: Users, badge: d.members.length },
                    { value: "activity", label: "Activity", icon: ClipboardList },
                    { value: "danger", label: "Danger zone", icon: Trash2 },
                ]}
            />

            {tab === "overview" && (
                <div className="space-y-5">
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                        <StatCard label="Voice agents" value={d.agents.length} icon={Bot} accent="#8B5CF6" hint={`${d.agents.filter((a: any) => a.status === "live").length} live`} info="Voice agents this client has set up. Live ones are deployed and can take calls." />
                        <StatCard label="Campaigns" value={d.campaigns.length} icon={Megaphone} accent="rgb(var(--violet))" hint={`${em.campaigns} with e-mail steps`} info="Campaigns of every channel, and how many of them send e-mail." />
                        <StatCard label="Failed calls" value={failed} icon={Phone} accent="#EF4444" hint="In the latest 40 attempts" info="Recent voice calls that could not be placed or ended in an error." />
                        <StatCard label="Inboxes" value={em.inboxes.length} icon={Inbox} accent="#3B82F6" hint={`${em.sent7} sent · ${em.replies7} replies in 7 days`} info="Mailboxes they have added for e-mail outreach." />
                        <StatCard label="Open tickets" value={openTickets} icon={LifeBuoy} accent="#F59E0B" hint={`${(d.tickets ?? []).length} in total`} info="Their support tickets not marked resolved yet." />
                    </div>
                    <Card title="Enter this workspace" description="Opens the customer app as this client, on the page you pick. Everything you change applies to them, and it is written to the audit log." icon={LogIn} accent={ACCENT}>
                        <div className="flex flex-wrap gap-2">
                            {ENTER.map((e) => (
                                <Button key={e.path} size="sm" variant="secondary" icon={e.icon} onClick={() => enterWorkspace(ws, e.path)}>
                                    {e.label}
                                </Button>
                            ))}
                        </div>
                        <p className="mt-3 text-[11.5px]" style={{ color: "var(--text-3)" }}>The whole app opens as this client, and you can change anything there. Each change is logged under your name in Activity.</p>
                    </Card>
                    <PlanCard workspaceId={w.id} onChanged={reload} />
                    <VoiceProfileCard value={(d.appSettings ?? []).find((r: any) => r.key === "voice.profile")?.value} />
                    <div className="grid gap-5 lg:grid-cols-2">
                        <Card title="Calling" description="Pause stops new calls at once; live calls finish." icon={Phone} accent="#8B5CF6">
                            {!s ? (
                                <p className="text-[13px]" style={{ color: "var(--text-3)" }}>Voice is not set up for this workspace yet.</p>
                            ) : (
                                <div className="space-y-3">
                                    <div className="flex flex-wrap items-center gap-2">
                                        {s.enabled ? <Badge tone="green">Calling on</Badge> : <Badge tone="slate">Calling off</Badge>}
                                        {s.paused && <Badge tone="amber">Paused</Badge>}
                                        <Badge tone="violet">{s.max_concurrent} lines</Badge>
                                        <Badge tone="slate">{s.timezone}</Badge>
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        {s.paused ? <Button size="sm" variant="success" icon={Play} onClick={() => patch({ voice: { paused: false } })}>Resume calling</Button> : <Button size="sm" variant="secondary" icon={Pause} onClick={() => patch({ voice: { paused: true } })}>Pause calling</Button>}
                                        <Button size="sm" variant="ghost" onClick={() => patch({ voice: { enabled: !s.enabled } })}>{s.enabled ? "Turn calling off" : "Turn calling on"}</Button>
                                    </div>
                                </div>
                            )}
                        </Card>
                        <Card title="Workspace" info="The account's name and ids. Renaming changes the name they see." icon={Settings} accent={ACCENT}>
                            <div className="space-y-2">
                                {rename === null ? (
                                    <div className="flex items-center justify-between gap-2">
                                        <p className="text-[13px] text-fg">{w.name}</p>
                                        <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setRename(w.name)}>Rename</Button>
                                    </div>
                                ) : (
                                    <div className="flex gap-2">
                                        <Input value={rename} onChange={(e) => setRename(e.target.value)} />
                                        <Button size="sm" variant="primary" onClick={() => (patch({ name: rename }), setRename(null))}>Save</Button>
                                        <Button size="sm" variant="ghost" onClick={() => setRename(null)}>Cancel</Button>
                                    </div>
                                )}
                                <CopyField label="Workspace id" value={w.id} />
                                <CopyField label="Owner user id" value={w.owner_id ?? ""} />
                                <Link href={`/admin/email/workspaces/${w.id}`} className="inline-flex items-center gap-1 text-[12px] font-semibold text-success hover:underline">
                                    Payments and the full e-mail inspector <ExternalLink size={11} />
                                </Link>
                            </div>
                        </Card>
                    </div>
                </div>
            )}

            {tab === "problems" && <WorkspaceProblems id={w.id} d={d} act={act} busy={busy} onEnter={() => enterWorkspace(ws)} onTab={changeTab} />}

            {tab === "costs" && <WorkspaceCosts id={w.id} />}

            {tab === "voice" && (
                <div className="space-y-6">
                    <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="secondary" icon={RotateCcw} loading={busy === "retry_failed"} disabled={!failed} onClick={() => act("retry_failed", { action: "retry_failed" })}>Retry all failed calls</Button>
                        <Button size="sm" variant="secondary" icon={Link2} loading={busy === "relink"} onClick={() => act("relink", { action: "relink" })}>Re-link live assistants to this app</Button>
                        <Button size="sm" variant="ghost" icon={LogIn} onClick={() => enterWorkspace(ws, "/dashboard/voice")}>Edit agents as the client</Button>
                    </div>
                    <div className="grid gap-5 lg:grid-cols-2">
                        <Card title="API keys (Vault)" description="Masked. Revealing a key is written to the audit log." icon={KeyRound} accent="#F59E0B">
                            <div className="space-y-3">
                                {d.credentials.length === 0 && <p className="text-[13px]" style={{ color: "var(--text-3)" }}>No keys saved.</p>}
                                {d.credentials.map((c: any) => (
                                    <div key={c.provider + c.label} className="glass-inset rounded-xl p-3">
                                        <div className="flex items-center justify-between gap-2">
                                            <p className="text-[13px] font-semibold capitalize text-fg">{c.provider} <St s={c.status ?? "saved"} /></p>
                                            {(c.provider === "vapi" || c.provider === "twilio") && <Button size="sm" variant="ghost" onClick={() => reveal(c.provider)}>Reveal</Button>}
                                        </div>
                                        <pre className="mt-2 whitespace-pre-wrap break-all font-mono text-[11.5px]" style={{ color: "var(--text-2)" }}>{revealed[c.provider] ?? JSON.stringify(c.values, null, 2)}</pre>
                                        <Err v={c.last_error} />
                                    </div>
                                ))}
                                {s?.webhook_token && (
                                    <div className="glass-inset flex items-center justify-between gap-2 rounded-xl p-3">
                                        <p className="break-all font-mono text-[11.5px]" style={{ color: "var(--text-2)" }}>webhook_token: {revealed.webhook ?? s.webhook_token}</p>
                                        <Button size="sm" variant="ghost" onClick={() => reveal("webhook")}>Reveal</Button>
                                    </div>
                                )}
                            </div>
                        </Card>
                        <Card title="Calling settings" icon={Phone} accent="#8B5CF6">
                            {!s ? (
                                <p className="text-[13px]" style={{ color: "var(--text-3)" }}>Not set up.</p>
                            ) : (
                                <div className="grid gap-2 text-[12px] sm:grid-cols-2">
                                    {["enabled", "paused", "max_concurrent", "concurrency_unlocked", "timezone", "call_days", "call_window_start", "call_window_end", "ring_timeout_seconds", "max_call_seconds", "short_call_seconds", "stop_on_positive", "stop_on_dnd", "default_assistant_id", "default_phone_number_id"].map((k) => (
                                        <div key={k} className="glass-inset rounded-lg px-3 py-2">
                                            <p className="text-[11.5px] " style={{ color: "var(--text-3)" }}>{k.replace(/_/g, " ")}</p>
                                            <p className="mt-0.5 truncate text-fg" title={String(s[k] ?? "")}>{Array.isArray(s[k]) ? s[k].join(", ") : String(s[k] ?? "—")}</p>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </Card>
                    </div>

                    {showMaqsam && <MaqsamLineCard id={w.id} request={maqsamRequest} connected={maqsamConnected} onChanged={reload} />}

                    <Section title={`Agents (${d.agents.length})`}>
                        <Table head={["Agent", "Status", "Vapi assistant", "Phone number", "Variables", "Deployed", "Error", ""]} empty="No agents yet.">
                            {d.agents.map((a: any) => (
                                <Row
                                    key={a.id}
                                    cells={[
                                        <span key="n" className="text-fg">{a.name}<br /><Mono v={a.id} /></span>,
                                        <St key="s" s={a.status} />,
                                        <Mono key="a" v={a.vapi_assistant_id} />,
                                        <Mono key="p" v={a.phone_number_id} />,
                                        (a.variables ?? []).join(", ") || "—",
                                        a.deployed_at ? fmtDate(a.deployed_at, true) : "never",
                                        <Err key="e" v={a.last_error} />,
                                        a.last_error ? <LinkBtn key="x" onClick={() => act(`agent-${a.id}`, { action: "clear_agent_error", agentId: a.id })}>Clear error</LinkBtn> : null,
                                    ]}
                                />
                            ))}
                        </Table>
                    </Section>

                    <Section title="Call queue (latest attempts)">
                        <Table head={["Updated", "Call", "Status", "Scheduled", "Tries", "Vapi call", "Error", ""]} empty="No calls queued.">
                            {(d.attempts ?? []).map((a: any) => (
                                <Row
                                    key={a.id}
                                    cells={[
                                        fmtDate(a.updated_at, true),
                                        `call_${a.call_no}`,
                                        <St key="s" s={a.status} />,
                                        fmtDate(a.scheduled_for, true),
                                        a.attempts,
                                        <Mono key="v" v={a.vapi_call_id} />,
                                        <Err key="e" v={a.error} />,
                                        <span key="x">
                                            {["failed", "no_answer", "busy", "voicemail", "cancelled", "skipped"].includes(a.status) && <LinkBtn onClick={() => act(`a-${a.id}`, { action: "retry_attempt", attemptId: a.id })}>Retry now</LinkBtn>}
                                            {a.status === "scheduled" && <LinkBtn tone="red" onClick={() => act(`a-${a.id}`, { action: "cancel_attempt", attemptId: a.id })}>Cancel</LinkBtn>}
                                        </span>,
                                    ]}
                                />
                            ))}
                        </Table>
                    </Section>

                    <Section title="Recent calls">
                        <Table head={["When", "Lead", "Campaign", "Outcome", "Sentiment", "Analysis", "Call id", ""]} empty="No calls yet.">
                            {d.calls.map((c: any) => (
                                <Row
                                    key={c.call_id}
                                    cells={[
                                        c.started_at ? fmtDate(c.started_at, true) : "—",
                                        `${c.lead_name ?? "—"} ${c.phone ?? ""}`,
                                        c.campaign_name ? `${c.campaign_name} · call_${c.call_no}` : c.source,
                                        c.attempt_outcome ?? c.ended_reason ?? c.status,
                                        c.sentiment ?? "—",
                                        <St key="a" s={c.analysis_status} />,
                                        <Mono key="i" v={c.call_id} />,
                                        <LinkBtn key="x" onClick={() => act(`c-${c.call_id}`, { action: "reanalyse_call", callId: c.call_id })}>Re-run analysis</LinkBtn>,
                                    ]}
                                />
                            ))}
                        </Table>
                    </Section>

                    <Section title={`Campaigns (${d.campaigns.length})`}>
                        <Table head={["Campaign", "Status", "Voice", "E-mail steps", "Assistant", "Created"]}>
                            {d.campaigns.map((c: any) => (
                                <Row key={c.id} cells={[<span key="n" className="text-fg">{c.name}<br /><Mono v={c.id} /></span>, <St key="s" s={c.status} />, c.voice_enabled ? "on" : "off", c.email ? "yes" : "no", <Mono key="a" v={c.voice_assistant_id} />, fmtDate(c.created_at)]} />
                            ))}
                        </Table>
                    </Section>

                    <Section title={`Knowledge base (${d.kb.length})`}>
                        <Table head={["Source", "Kind", "Status", "Pages", "Chunks", "Error", ""]} empty="No knowledge sources.">
                            {d.kb.map((k: any) => (
                                <Row
                                    key={k.id}
                                    cells={[k.title || k.url || "—", k.kind, <St key="s" s={k.status} />, k.pages ?? "—", k.chunks ?? "—", <Err key="e" v={k.error} />, k.url ? <LinkBtn key="x" onClick={() => act(`kb-${k.id}`, { action: "recrawl_kb", sourceId: k.id })}>Crawl again</LinkBtn> : null]}
                                />
                            ))}
                        </Table>
                    </Section>

                    <Section title={`Automation runs (${(d.runs ?? []).length})`}>
                        <Table head={["When", "Workflow", "Event", "Status", "Summary"]}>
                            {(d.runs ?? []).map((r: any, i: number) => <Row key={i} cells={[fmtDate(r.created_at, true), r.workflow, r.event, <St key="s" s={r.status} />, r.summary ?? ""]} />)}
                        </Table>
                    </Section>

                    <Section title={`Twilio numbers (${(d.twNumbers ?? []).length})`}>
                        <Table head={["Number", "Country / type", "How", "Status", "Bundle", "In Vapi", "Bought"]}>
                            {(d.twNumbers ?? []).map((n: any) => (
                                <Row key={n.phone_number} cells={[n.phone_number, [n.country, n.number_type].filter(Boolean).join(" · ") || "—", n.purchased_via === "scalepods" ? "Bought in ScalePods" : "Already on Twilio", <St key="s" s={n.status} />, n.bundle_sid ?? "—", n.vapi_phone_id ? "Yes" : "No", n.purchased_at ? fmtDate(n.purchased_at, true) : "—"]} />
                            ))}
                        </Table>
                    </Section>

                    <Section title={`Compliance bundles (${(d.twBundles ?? []).length})`}>
                        <Table head={["Bundle", "Country / type", "Status", "Documents", "Problems", "Updated"]}>
                            {(d.twBundles ?? []).map((b: any) => (
                                <Row key={b.bundle_sid} cells={[b.friendly_name || b.bundle_sid, [b.country, b.number_type, b.end_user_type].filter(Boolean).join(" · ") || "—", b.status ?? "—", (b.documents ?? []).map((x: any) => x.name).join(", ") || "—", <Err key="p" v={(b.problems ?? []).join("; ")} />, fmtDate(b.updated_at, true)]} />
                            ))}
                        </Table>
                    </Section>

                    <Section title={`Saved settings (${(d.appSettings ?? []).length})`}>
                        <div className="space-y-2">
                            {(d.appSettings ?? []).map((r: any) => (
                                <details key={r.key} className="glass-inset rounded-xl px-3 py-2">
                                    <summary className="cursor-pointer text-[12.5px] font-semibold text-fg">{r.key} <span className="font-normal text-fg-3">· {fmtDate(r.updated_at, true)}</span></summary>
                                    <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all font-mono text-[11.5px]" style={{ color: "var(--text-2)" }}>{JSON.stringify(r.value, null, 2)}</pre>
                                </details>
                            ))}
                        </div>
                    </Section>
                </div>
            )}

            {tab === "email" && (
                <div className="space-y-5">
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                        <StatCard label="Inboxes" value={em.inboxes.length} icon={Inbox} accent="#3B82F6" hint={`${em.inboxes.filter((i: any) => i.connection_status === "needs_reconnect" || i.status === "error").length} need attention`} info="Mailboxes added. Need attention means the sign-in has expired or the mailbox returned an error." />
                        <StatCard label="E-mail campaigns" info="Campaigns that send e-mail, whatever their status." value={em.campaigns} icon={Megaphone} accent="rgb(var(--brand))" />
                        <StatCard label="Sent (7 days)" info="E-mails sent from their mailboxes in the last 7 days." value={em.sent7} icon={Mail} accent="#3B82F6" />
                        <StatCard label="Replies (7 days)" info="Messages received in the last 7 days. Unread counts those not opened yet." value={em.replies7} icon={Mail} accent="#10B981" hint={`${em.unread} unread`} />
                        <StatCard label="Bounced (7 days)" info="E-mails the other side's mail server rejected in the last 7 days. A high number hurts delivery." value={em.bounced7} icon={Mail} accent="#EF4444" />
                    </div>
                    <Callout tone="blue" title="E-mail fixes">
                        Re-queue stuck sends, test an inbox, inspect and pause campaigns, reveal lead data and override billing in the e-mail inspector. It asks for your 2FA code (stronger protection because it can read client mail data).
                    </Callout>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="primary" icon={ExternalLink} title="Diagnose, campaigns, mailboxes, billing, credits and leads for this client" onClick={() => router.push(`/admin/email/workspaces/${w.id}`)}>Open the e-mail inspector</Button>
                        <Button variant="secondary" icon={Activity} title="Health of e-mail across all clients" onClick={() => router.push("/admin/email")}>E-mail operations</Button>
                    </div>
                    <Section title={`Inboxes (${em.inboxes.length})`}>
                        <Table info={{
                            Provider: "How the mailbox is connected: Google, Microsoft or its own mail server settings.",
                            Connection: "Whether the app can still sign in to it.",
                            Active: "Whether campaigns may send from it.",
                            "Sent today": "E-mails sent today, out of its daily limit.",
                            Error: "The last error the mailbox returned.",
                        }} head={["Inbox", "Provider", "Connection", "Active", "Sent today", "Error", "Updated"]} empty="No inboxes connected.">
                            {em.inboxes.map((i: any) => (
                                <Row key={i.id} cells={[<span key="n" className="text-fg">{i.email}<br /><span className="text-[11px]" style={{ color: "var(--text-3)" }}>{i.display_name ?? ""}</span></span>, i.provider.replace(/_/g, " "), <St key="c" s={i.connection_status ?? i.status} />, i.is_active ? "yes" : "no", `${i.emails_sent_today ?? 0} / ${i.daily_send_limit ?? "—"}`, <Err key="e" v={i.last_error} />, fmtDate(i.updated_at, true)]} />
                            ))}
                        </Table>
                    </Section>
                </div>
            )}

            {tab === "support" && <SupportAdmin workspaceId={w.id} />}

            {tab === "members" && (
                <Section title={`Members (${d.members.length})`}>
                    <Table info={{
                        Role: "Owner and admin can change connections and settings. Members cannot.",
                        "Voice guide": "How far they got in the voice setup guide.",
                    }} head={["Login", "Role", "Voice guide", "Joined", ""]}>
                        {d.members.map((m: any) => (
                            <Row
                                key={m.user_id}
                                cells={[
                                    <span key="e" className="text-fg">{m.email ?? "—"}<br /><Mono v={m.user_id} /></span>,
                                    m.role,
                                    m.guide ? `${m.guide.status ?? "—"}${m.guide.stepId ? ` · ${m.guide.stepId}` : ""}` : "—",
                                    fmtDate(m.created_at),
                                    <LinkBtn key="x" title="Shows them the voice setup guide again from the start" onClick={() => act(`g-${m.user_id}`, { action: "reset_guide", userId: m.user_id })}>Restart voice guide</LinkBtn>,
                                ]}
                            />
                        ))}
                    </Table>
                </Section>
            )}

            {tab === "activity" && (
                <Section title="Audit log (latest 60)">
                    <Table info={{
                        Action: "What was done, as the app names it. Names starting admin. are developer actions.",
                        Resource: "The kind of thing that was changed, and its id.",
                    }} head={["When", "Who", "Action", "Resource"]} empty="Nothing logged yet.">
                        {(d.audit ?? []).map((a: any) => (
                            <Row key={a.id} cells={[fmtDate(a.created_at, true), a.actor_email ?? "—", <Badge key="a" tone={String(a.action).startsWith("admin.") ? "violet" : "slate"}>{a.action}</Badge>, <span key="r">{a.resource_type ?? ""} <Mono v={a.resource_id} /></span>]} />
                        ))}
                    </Table>
                </Section>
            )}

            {tab === "danger" && (
                <Card title="Reset to a fresh account" description="Erases all the workspace's data and saved API keys (voice, e-mail campaigns and inboxes, leads, settings) and restarts the voice guide. The workspace, its members, its plan and billing records and support tickets stay. Assistants and numbers in the client's own provider accounts are not touched." icon={Trash2} accent="#EF4444">
                    <Button variant="danger" icon={Trash2} onClick={() => setWipe(true)}>Reset workspace…</Button>
                </Card>
            )}

            <Modal
                open={wipe}
                onClose={() => setWipe(false)}
                title={`Reset “${w.name}”?`}
                description="Everything in it is erased. This cannot be undone."
                footer={
                    <>
                        <Button variant="ghost" onClick={() => setWipe(false)}>Cancel</Button>
                        <Button variant="danger" icon={Trash2} loading={busy === "reset"} disabled={wipeText !== w.name} onClick={async () => { await act("reset", { action: "reset_workspace" }); setWipe(false); setWipeText(""); }}>Erase everything</Button>
                    </>
                }
            >
                <div className="space-y-3">
                    <Callout tone="red">Type the workspace name <b>{w.name}</b> to confirm.</Callout>
                    <Input value={wipeText} onChange={(e) => setWipeText(e.target.value)} placeholder={w.name} />
                </div>
            </Modal>

            {tab === "danger" && (
                <Card title="Delete this workspace" description="Permanently deletes the workspace and everything in it: agents, knowledge base, campaigns, leads, calls, recordings and saved API keys. Assistants and numbers in the client's own Vapi / Twilio accounts are not touched." icon={Trash2} accent="#EF4444">
                    <Button variant="danger" icon={Trash2} onClick={() => setDel(true)}>Delete workspace…</Button>
                </Card>
            )}

            <Modal
                open={del}
                onClose={() => setDel(false)}
                title={`Delete “${w.name}”?`}
                description="This cannot be undone."
                footer={
                    <>
                        <Button variant="ghost" onClick={() => setDel(false)}>Cancel</Button>
                        <Button variant="danger" icon={Trash2} loading={busy === "delete"} disabled={confirm !== w.name} onClick={remove}>Delete forever</Button>
                    </>
                }
            >
                <div className="space-y-3">
                    <Callout tone="red">Type the workspace name <b>{w.name}</b> to confirm.</Callout>
                    <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={w.name} />
                    <Checkbox checked={alsoUsers} onChange={setAlsoUsers} label="Also delete the logins that belong only to this workspace" />
                </div>
            </Modal>
        </div>
    );
}

/** The answers to the voice panel's qualifying questions, and the setup they led to. */
function VoiceProfileCard({ value }: { value?: Record<string, string> }) {
    const rows = value
        ? [
              ["Setup", STACKS[value.stack as VoiceStack]?.name],
              ["Company", value.company],
              ["Contact", [value.contactName, value.contactPhone].filter(Boolean).join(" · ")],
              ["Website", value.website],
              ["Industry", value.industry],
              ["Calls to", MARKETS.find((m) => m.value === value.market)?.label],
              ["Used for", value.useCase],
              ["Calls per month", value.volume],
              ["Direction", value.direction],
          ]
        : [];
    return (
        <Card title="Voice profile" description="Answers to the qualifying questions." icon={Phone} accent="#8B5CF6">
            {!value ? (
                <p className="text-[12.5px] text-fg-3">Not answered yet.</p>
            ) : (
                <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
                    {rows.map(([k, v]) => (
                        <div key={k} className="min-w-0">
                            <dt className="text-[11.5px] text-fg-3">{k}</dt>
                            <dd className="break-words text-[13px] text-fg">{v || "—"}</dd>
                        </div>
                    ))}
                </dl>
            )}
        </Card>
    );
}
