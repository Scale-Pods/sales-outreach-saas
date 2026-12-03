"use client";

import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { AlertTriangle, ArrowLeft, Building2, Eye, KeyRound, Pause, Phone, Play, RefreshCw, Search, ShieldCheck, Trash2, Users, LifeBuoy } from "lucide-react";
import { SupportAdmin } from "@/components/admin/support-admin";
import { Badge, Button, Callout, Card, CopyField, EmptyState, Input, Modal, Page, PageHeader, StatCard, Tabs, fmtDate, toast, Checkbox } from "@/components/saas/ui";

const ACCENT = "#F472B6";
type Ws = {
    id: string; name: string; plan: string; created_at: string; owner_email: string | null; members: number; campaigns: number; leads: number; agents: number; calls: number; calls_24h: number;
    credentials: string[]; voice: { enabled: boolean; paused: boolean; max_concurrent: number; concurrency_unlocked: boolean; daily_cap: number; timezone: string } | null;
    live: { active_calls: number; due_now: number } | null; is_mine: boolean;
};
type User = { id: string; email: string; name: string | null; created_at: string; last_sign_in_at: string | null; workspaces: { workspace_id: string; role: string; name: string }[] };
type Problem = { kind: string; workspace_id: string; workspace: string; ref: string; detail: string; at: string };
type Overview = { me: { email: string; homeWorkspaceId: string | null; viewingAs: string | null }; totals: Record<string, number>; workspaces: Ws[]; users: User[]; problems: Problem[] };

async function api<T = any>(url: string, init?: RequestInit): Promise<T> {
    const r = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d as T;
}

/** Developer admin console: every workspace, user, key and error across the platform. */
export default function AdminPage() {
    const [data, setData] = useState<Overview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<"workspaces" | "users" | "problems" | "support">(typeof window !== "undefined" && new URLSearchParams(window.location.search).get("support") ? "support" : "workspaces");
    const [q, setQ] = useState("");
    const [openWs, setOpenWs] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            setData(await api<Overview>("/api/admin/overview"));
            setError(null);
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setLoading(false);
        }
    }, []);
    useEffect(() => {
        load();
    }, [load]);

    const viewAs = async (w: { id: string; name: string }) => {
        try {
            await api("/api/admin/impersonate", { method: "POST", body: JSON.stringify({ workspaceId: w.id }) });
            toast(`Viewing as ${w.name}`, { description: "Every page now shows this workspace's data. Use the banner at the top to switch back." });
            window.location.href = "/dashboard/voice";
        } catch (e) {
            toast("Could not switch", { description: (e as Error).message, tone: "error" });
        }
    };

    if (error) return <Page><EmptyState icon={ShieldCheck} title={error.includes("admins") ? "Developer admins only" : "Could not load the admin console"} description={error} /></Page>;
    if (openWs) return <WorkspaceDetail id={openWs} onBack={() => (setOpenWs(null), load())} onViewAs={viewAs} />;

    const needle = q.trim().toLowerCase();
    const wss = (data?.workspaces ?? []).filter((w) => !needle || [w.name, w.id, w.owner_email ?? ""].some((x) => x.toLowerCase().includes(needle)));
    const users = (data?.users ?? []).filter((u) => !needle || [u.email, u.id, u.name ?? ""].some((x) => x.toLowerCase().includes(needle)));
    const t = data?.totals ?? {};

    return (
        <Page width="max-w-7xl">
            <PageHeader
                icon={ShieldCheck}
                accent={ACCENT}
                eyebrow="Developer · Admin console"
                title="All workspaces"
                description="Complete visibility across every client: workspaces, logins, API keys, agents, campaigns, calls and errors. Open any workspace to see its data exactly as the client sees it."
                actions={<Button variant="secondary" icon={RefreshCw} loading={loading} onClick={load}>Refresh</Button>}
            />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Workspaces" value={t.workspaces ?? "—"} icon={Building2} accent={ACCENT} hint={`${t.users ?? 0} logins`} />
                <StatCard label="Agents" value={t.agents ?? "—"} icon={ShieldCheck} accent="#A78BFA" hint={`${t.campaigns ?? 0} campaigns`} />
                <StatCard label="Calls" value={t.calls ?? "—"} icon={Phone} accent="#34D399" hint={`${t.calls_24h ?? 0} in the last 24h · ${t.active_calls ?? 0} live now`} />
                <StatCard label="Problems" value={data?.problems.length ?? "—"} icon={AlertTriangle} accent="#F87171" hint="Failed calls, deploys, crawls" />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
                <Tabs
                    value={tab}
                    onChange={setTab}
                    tabs={[
                        { value: "workspaces", label: "Workspaces", icon: Building2, badge: data?.workspaces.length },
                        { value: "users", label: "Logins", icon: Users, badge: data?.users.length },
                        { value: "problems", label: "Problems", icon: AlertTriangle, badge: data?.problems.length },
                        { value: "support", label: "Support", icon: LifeBuoy },
                    ]}
                />
                <div className="relative w-full sm:w-72">
                    <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-3)" }} />
                    <Input className="!pl-8" value={q} placeholder="Search name, email or id…" onChange={(e) => setQ(e.target.value)} />
                </div>
            </div>

            {tab === "workspaces" && (
                <Table head={["Workspace", "Owner", "Keys", "Agents", "Campaigns", "Leads", "Calls", "Calling", ""]}>
                    {wss.map((w) => (
                        <tr key={w.id} className="cursor-pointer border-t hover:bg-white/[0.03]" style={{ borderColor: "var(--line)" }} onClick={() => setOpenWs(w.id)}>
                            <td className="px-4 py-3">
                                <p className="font-medium text-white">{w.name} {w.is_mine && <Badge tone="violet" className="ml-1">you</Badge>}</p>
                                <p className="font-mono text-[11px]" style={{ color: "var(--text-3)" }}>{w.id} · {w.plan} · {fmtDate(w.created_at)}</p>
                            </td>
                            <td className="px-4 py-3" style={{ color: "var(--text-2)" }}>{w.owner_email ?? "—"}<br /><span className="text-[11px]" style={{ color: "var(--text-3)" }}>{w.members} member{w.members === 1 ? "" : "s"}</span></td>
                            <td className="px-4 py-3">{w.credentials.length ? w.credentials.map((c) => <Badge key={c} tone="green" className="mr-1 capitalize">{c}</Badge>) : <span style={{ color: "var(--text-3)" }}>none</span>}</td>
                            <Num v={w.agents} /><Num v={w.campaigns} /><Num v={w.leads} />
                            <td className="px-4 py-3 tabular-nums">{w.calls}<br /><span className="text-[11px]" style={{ color: "var(--text-3)" }}>{w.calls_24h} today · {w.live?.active_calls ?? 0} live</span></td>
                            <td className="px-4 py-3">{!w.voice ? "—" : w.voice.paused ? <Badge tone="amber">paused</Badge> : w.voice.enabled ? <Badge tone="green">on · {w.voice.max_concurrent} lines</Badge> : <Badge tone="slate">off</Badge>}</td>
                            <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                                {!w.is_mine && <Button size="sm" variant="ghost" icon={Eye} onClick={() => viewAs(w)}>View as</Button>}
                            </td>
                        </tr>
                    ))}
                </Table>
            )}

            {tab === "support" && <SupportAdmin query={q} onOpenWorkspace={setOpenWs} />}

            {tab === "users" && <UsersTable users={users} meEmail={data?.me.email} onChanged={load} onOpen={setOpenWs} />}

            {tab === "problems" &&
                (data?.problems.length ? (
                    <Table head={["When", "Type", "Workspace", "Detail"]}>
                        {data.problems.map((p) => (
                            <tr key={p.kind + p.ref} className="cursor-pointer border-t hover:bg-white/[0.03]" style={{ borderColor: "var(--line)" }} onClick={() => setOpenWs(p.workspace_id)}>
                                <td className="whitespace-nowrap px-4 py-3" style={{ color: "var(--text-2)" }}>{p.at ? fmtDate(p.at, true) : "—"}</td>
                                <td className="px-4 py-3"><Badge tone="red">{p.kind}</Badge></td>
                                <td className="px-4 py-3 text-white">{p.workspace}</td>
                                <td className="px-4 py-3 text-[12px]" style={{ color: "var(--text-2)" }}>{p.detail}<br /><span className="font-mono text-[10.5px]" style={{ color: "var(--text-3)" }}>{p.ref}</span></td>
                            </tr>
                        ))}
                    </Table>
                ) : (
                    <EmptyState icon={ShieldCheck} title="No problems" description="No failed call attempts, agent deploys or knowledge-base crawls." />
                ))}
        </Page>
    );
}

function Num({ v }: { v: number }) {
    return <td className="px-4 py-3 tabular-nums" style={{ color: v ? "var(--text-1)" : "var(--text-3)" }}>{v}</td>;
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
    return (
        <div className="glass overflow-x-auto rounded-2xl">
            <table className="w-full min-w-[860px] text-left text-[12.5px]">
                <thead>
                    <tr className="text-[11px] uppercase tracking-[0.08em]" style={{ color: "var(--text-3)" }}>
                        {head.map((h, i) => <th key={i} className="px-4 py-3 font-semibold">{h}</th>)}
                    </tr>
                </thead>
                <tbody>{children}</tbody>
            </table>
        </div>
    );
}

function UsersTable({ users, meEmail, onChanged, onOpen }: { users: User[]; meEmail?: string; onChanged: () => void; onOpen: (id: string) => void }) {
    const remove = async (u: User) => {
        if (!window.confirm(`Delete the login ${u.email}? Their workspace stays (delete it separately).`)) return;
        try {
            await api(`/api/admin/users/${u.id}`, { method: "DELETE" });
            toast("Login deleted", { tone: "info" });
            onChanged();
        } catch (e) {
            toast("Could not delete", { description: (e as Error).message, tone: "error" });
        }
    };
    return (
        <Table head={["Login", "Workspaces", "Created", "Last sign-in", ""]}>
            {users.map((u) => (
                <tr key={u.id} className="border-t" style={{ borderColor: "var(--line)" }}>
                    <td className="px-4 py-3"><p className="font-medium text-white">{u.email}</p><p className="font-mono text-[11px]" style={{ color: "var(--text-3)" }}>{u.id}</p></td>
                    <td className="px-4 py-3">
                        {u.workspaces.length ? u.workspaces.map((w) => (
                            <button key={w.workspace_id} type="button" className="mr-2 text-[12px] text-[#F9A8D4] hover:underline" onClick={() => onOpen(w.workspace_id)}>{w.name} ({w.role})</button>
                        )) : <span style={{ color: "var(--text-3)" }}>none</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3" style={{ color: "var(--text-2)" }}>{fmtDate(u.created_at)}</td>
                    <td className="whitespace-nowrap px-4 py-3" style={{ color: "var(--text-2)" }}>{u.last_sign_in_at ? fmtDate(u.last_sign_in_at, true) : "never"}</td>
                    <td className="px-4 py-3 text-right">{u.email !== meEmail && <Button size="sm" variant="ghost" icon={Trash2} onClick={() => remove(u)}>Delete</Button>}</td>
                </tr>
            ))}
        </Table>
    );
}

/* ───────── One workspace ───────── */

function WorkspaceDetail({ id, onBack, onViewAs }: { id: string; onBack: () => void; onViewAs: (w: { id: string; name: string }) => void }) {
    const [d, setD] = useState<any>(null);
    const [error, setError] = useState<string | null>(null);
    const [revealed, setRevealed] = useState<Record<string, string>>({});
    const [del, setDel] = useState(false);
    const [confirm, setConfirm] = useState("");
    const [alsoUsers, setAlsoUsers] = useState(true);
    const [busy, setBusy] = useState(false);

    const load = useCallback(() => api(`/api/admin/workspaces/${id}`).then(setD).catch((e) => setError(e.message)), [id]);
    useEffect(() => {
        load();
    }, [load]);

    const reveal = async (provider: string) => {
        try {
            const r = await api<{ value: unknown }>(`/api/admin/workspaces/${id}/secret?provider=${provider}`);
            setRevealed((x) => ({ ...x, [provider]: typeof r.value === "string" ? r.value : JSON.stringify(r.value, null, 2) }));
        } catch (e) {
            toast("Could not reveal", { description: (e as Error).message, tone: "error" });
        }
    };
    const setVoice = async (v: { paused?: boolean; enabled?: boolean }) => {
        try {
            await api(`/api/admin/workspaces/${id}`, { method: "PATCH", body: JSON.stringify({ voice: v }) });
            toast("Saved");
            load();
        } catch (e) {
            toast("Could not save", { description: (e as Error).message, tone: "error" });
        }
    };
    const remove = async () => {
        setBusy(true);
        try {
            const r = await api<{ deleted: Record<string, number>; recordings: number; usersDeleted: number }>(`/api/admin/workspaces/${id}${alsoUsers ? "?users=1" : ""}`, { method: "DELETE" });
            const rows = Object.values(r.deleted).reduce((a, b) => a + b, 0);
            toast("Workspace deleted", { description: `${rows} rows, ${r.recordings} recordings, ${r.usersDeleted} logins removed.` });
            onBack();
        } catch (e) {
            toast("Delete failed", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    if (error) return <Page><Button variant="ghost" icon={ArrowLeft} onClick={onBack}>All workspaces</Button><EmptyState icon={Building2} title="Could not load the workspace" description={error} /></Page>;
    if (!d) return <Page><p className="py-10 text-center text-[13px]" style={{ color: "var(--text-3)" }}>Loading…</p></Page>;
    const w = d.workspace;
    const s = d.settings;

    return (
        <Page width="max-w-7xl">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <Button variant="ghost" icon={ArrowLeft} onClick={onBack}>All workspaces</Button>
                <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" icon={Eye} onClick={() => onViewAs({ id: w.id, name: w.name })}>Open app as this workspace</Button>
                    {s && (s.paused ? <Button variant="success" icon={Play} onClick={() => setVoice({ paused: false })}>Resume calling</Button> : <Button variant="secondary" icon={Pause} onClick={() => setVoice({ paused: true })}>Pause calling</Button>)}
                    <Button variant="danger" icon={Trash2} onClick={() => setDel(true)}>Delete workspace</Button>
                </div>
            </div>
            <PageHeader icon={Building2} accent={ACCENT} eyebrow="Workspace" title={w.name} description={`Owner ${w.owner_email ?? "—"} · plan ${w.plan_id} · created ${fmtDate(w.created_at, true)}`} />

            <div className="grid gap-5 lg:grid-cols-2">
                <Card title="IDs" icon={KeyRound} accent={ACCENT}>
                    <div className="space-y-2">
                        <CopyField label="Workspace id" value={w.id} />
                        <CopyField label="Owner user id" value={w.owner_id ?? ""} />
                        {s?.default_assistant_id && <CopyField label="Default Vapi assistant" value={s.default_assistant_id} />}
                        {s?.default_phone_number_id && <CopyField label="Default Vapi phone number" value={s.default_phone_number_id} />}
                    </div>
                </Card>
                <Card title="API keys (Vault)" description="Masked. Reveal is logged to audit_logs." icon={KeyRound} accent="#F59E0B">
                    <div className="space-y-3">
                        {d.credentials.length === 0 && <p className="text-[13px]" style={{ color: "var(--text-3)" }}>No keys saved.</p>}
                        {d.credentials.map((c: any) => (
                            <div key={c.provider + c.label} className="glass-inset rounded-xl p-3">
                                <div className="flex items-center justify-between gap-2">
                                    <p className="text-[13px] font-semibold capitalize text-white">{c.provider} <Badge tone={c.status === "error" ? "red" : "green"} className="ml-1">{c.status ?? "saved"}</Badge></p>
                                    <Button size="sm" variant="ghost" onClick={() => reveal(c.provider)}>Reveal</Button>
                                </div>
                                <pre className="mt-2 whitespace-pre-wrap break-all font-mono text-[11.5px]" style={{ color: "var(--text-2)" }}>{revealed[c.provider] ?? JSON.stringify(c.values, null, 2)}</pre>
                                {c.last_error && <p className="mt-1 text-[11.5px] text-[#FCA5A5]">{c.last_error}</p>}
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
            </div>

            {s && (
                <Card title="Calling settings" description="Concurrency is changed only in the database (concurrency_unlocked)." icon={Phone} accent="#A78BFA">
                    <div className="grid gap-2 text-[12px] sm:grid-cols-3 lg:grid-cols-4">
                        {["enabled", "paused", "max_concurrent", "concurrency_unlocked", "daily_cap", "timezone", "call_days", "call_window_start", "call_window_end", "ring_timeout_seconds", "max_call_seconds", "reply_track_seconds", "short_call_seconds", "stop_on_positive", "stop_on_dnd", "stop_on_reply_track"].map((k) => (
                            <div key={k} className="glass-inset rounded-lg px-3 py-2">
                                <p className="text-[10.5px] uppercase tracking-[0.06em]" style={{ color: "var(--text-3)" }}>{k === "reply_track_seconds" ? "real_conversation_seconds" : k === "stop_on_reply_track" ? "stop_on_contacted" : k}</p>
                                <p className="mt-0.5 truncate text-white">{Array.isArray(s[k]) ? s[k].join(", ") : String(s[k] ?? "—")}</p>
                            </div>
                        ))}
                    </div>
                </Card>
            )}

            <Section title={`Members (${d.members.length})`}>
                <Table head={["Email", "Role", "User id", "Joined"]}>
                    {d.members.map((m: any) => <Row key={m.user_id} cells={[m.email ?? "—", m.role, <Mono key="i" v={m.user_id} />, fmtDate(m.created_at)]} />)}
                </Table>
            </Section>
            <Section title={`Agents (${d.agents.length})`}>
                <Table head={["Agent", "Status", "Vapi assistant", "Phone number", "Variables", "Error"]}>
                    {d.agents.map((a: any) => (
                        <Row key={a.id} cells={[<span key="n" className="text-white">{a.name}<br /><Mono v={a.id} /></span>, a.status, <Mono key="a" v={a.vapi_assistant_id} />, <Mono key="p" v={a.phone_number_id} />, (a.variables ?? []).join(", "), <span key="e" className="text-[#FCA5A5]">{a.last_error ?? ""}</span>]} />
                    ))}
                </Table>
            </Section>
            <Section title={`Campaigns (${d.campaigns.length})`}>
                <Table head={["Campaign", "Status", "Voice", "Assistant", "Created"]}>
                    {d.campaigns.map((c: any) => <Row key={c.id} cells={[<span key="n" className="text-white">{c.name}<br /><Mono v={c.id} /></span>, c.status, c.voice_enabled ? "on" : "off", <Mono key="a" v={c.voice_assistant_id} />, fmtDate(c.created_at)]} />)}
                </Table>
            </Section>
            <Section title="Recent calls">
                <Table head={["When", "Lead", "Campaign", "Outcome", "Sentiment", "Analysis", "Call id"]}>
                    {d.calls.map((c: any) => (
                        <Row key={c.call_id} cells={[c.started_at ? fmtDate(c.started_at, true) : "—", `${c.lead_name ?? "—"} ${c.phone ?? ""}`, c.campaign_name ? `${c.campaign_name} · call_${c.call_no}` : c.source, c.attempt_outcome ?? c.ended_reason ?? c.status, c.sentiment ?? "—", c.analysis_status, <Mono key="i" v={c.call_id} />]} />
                    ))}
                </Table>
            </Section>
            <Section title="Call queue (latest attempts)">
                <Table head={["Updated", "Call", "Status", "Scheduled", "Tries", "Vapi call", "Error"]}>
                    {d.attempts.map((a: any) => (
                        <Row key={a.id} cells={[fmtDate(a.updated_at, true), `call_${a.call_no}`, a.status, fmtDate(a.scheduled_for, true), a.attempts, <Mono key="v" v={a.vapi_call_id} />, <span key="e" className="text-[#FCA5A5]">{a.error ?? ""}</span>]} />
                    ))}
                </Table>
            </Section>
            <Section title={`Knowledge base (${d.kb.length})`}>
                <Table head={["Source", "Kind", "Status", "Pages", "Chunks", "Error"]}>
                    {d.kb.map((k: any) => <Row key={k.id} cells={[k.title || k.url || "—", k.kind, k.status, k.pages, k.chunks, <span key="e" className="text-[#FCA5A5]">{k.error ?? ""}</span>]} />)}
                </Table>
            </Section>
            <Section title={`Automation runs (${(d.runs ?? []).length})`}>
                <Table head={["When", "Workflow", "Event", "Status", "Summary"]}>
                    {(d.runs ?? []).map((r: any, i: number) => <Row key={i} cells={[fmtDate(r.created_at, true), r.workflow, r.event, r.status, r.summary ?? ""]} />)}
                </Table>
            </Section>
            <Section title={`Twilio numbers (${(d.twNumbers ?? []).length})`}>
                <Table head={["Number", "Country / type", "How", "Status", "Bundle", "In Vapi", "Bought"]}>
                    {(d.twNumbers ?? []).map((n: any) => (
                        <Row key={n.phone_number} cells={[n.phone_number, [n.country, n.number_type].filter(Boolean).join(" · ") || "—", n.purchased_via === "scalepods" ? "Bought in ScalePods" : "Already on Twilio", n.status, n.bundle_sid ?? "—", n.vapi_phone_id ? "Yes" : "No", n.purchased_at ? fmtDate(n.purchased_at, true) : "—"]} />
                    ))}
                </Table>
            </Section>
            <Section title={`Compliance bundles (${(d.twBundles ?? []).length})`}>
                <Table head={["Bundle", "Country / type", "Status", "Documents", "Problems", "Updated"]}>
                    {(d.twBundles ?? []).map((b: any) => (
                        <Row
                            key={b.bundle_sid}
                            cells={[
                                b.friendly_name || b.bundle_sid,
                                [b.country, b.number_type, b.end_user_type].filter(Boolean).join(" · ") || "—",
                                b.status ?? "—",
                                (b.documents ?? []).map((x: any) => `${x.name}${x.storage_path ? " (file saved)" : ""}`).join(", ") || "—",
                                <span key="p" className="text-[#FCA5A5]">{(b.problems ?? []).join("; ")}</span>,
                                fmtDate(b.updated_at, true),
                            ]}
                        />
                    ))}
                </Table>
            </Section>
            <Section title={`Support tickets (${(d.tickets ?? []).length})`}>
                <Table head={["#", "Subject", "Priority", "Status", "Created"]}>
                    {(d.tickets ?? []).map((t: any) => <Row key={t.ticket_number} cells={[`#${t.ticket_number}`, t.subject, t.priority, t.status, fmtDate(t.created_at, true)]} />)}
                </Table>
            </Section>
            <Section title={`Saved settings (${(d.appSettings ?? []).length})`}>
                {(d.appSettings ?? []).length === 0 ? (
                    <p className="px-1 py-2 text-[12.5px]" style={{ color: "var(--text-3)" }}>Nothing saved yet.</p>
                ) : (
                    <div className="space-y-2">
                        {d.appSettings.map((r: any) => (
                            <details key={r.key} className="glass-inset rounded-xl px-3 py-2">
                                <summary className="cursor-pointer text-[12.5px] font-semibold text-white">
                                    {r.key} <span className="font-normal text-white/40">· {fmtDate(r.updated_at, true)}</span>
                                </summary>
                                <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all font-mono text-[11.5px]" style={{ color: "var(--text-2)" }}>{JSON.stringify(r.value, null, 2)}</pre>
                            </details>
                        ))}
                    </div>
                )}
            </Section>

            <Modal
                open={del}
                onClose={() => setDel(false)}
                title={`Delete “${w.name}”?`}
                description="Permanently deletes the workspace and everything in it: agents, knowledge base, campaigns, leads, calls, recordings and saved API keys. This cannot be undone. Assistants and numbers in the client's own Vapi / Twilio accounts are not touched."
                footer={
                    <>
                        <Button variant="ghost" onClick={() => setDel(false)}>Cancel</Button>
                        <Button variant="danger" icon={Trash2} loading={busy} disabled={confirm !== w.name} onClick={remove}>Delete forever</Button>
                    </>
                }
            >
                <div className="space-y-3">
                    <Callout tone="red">Type the workspace name <b>{w.name}</b> to confirm.</Callout>
                    <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={w.name} />
                    <Checkbox checked={alsoUsers} onChange={setAlsoUsers} label="Also delete the logins that belong only to this workspace" />
                </div>
            </Modal>
        </Page>
    );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
    return (
        <div className="space-y-2">
            <p className="text-[12px] font-semibold uppercase tracking-[0.08em]" style={{ color: "var(--text-3)" }}>{title}</p>
            {children}
        </div>
    );
}
function Row({ cells }: { cells: ReactNode[] }) {
    return (
        <tr className="border-t" style={{ borderColor: "var(--line)" }}>
            {cells.map((c, i) => <td key={i} className="px-4 py-2.5 align-top text-[12px]" style={{ color: "var(--text-2)" }}>{c}</td>)}
        </tr>
    );
}
function Mono({ v }: { v?: string | null }) {
    return <span className="break-all font-mono text-[10.5px]" style={{ color: "var(--text-3)" }}>{v || "—"}</span>;
}
