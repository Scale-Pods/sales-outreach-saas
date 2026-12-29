"use client";

import { AlertTriangle, Bot, CheckCircle2, ClipboardList, KeyRound, LifeBuoy, LogIn, Mail, MessageCircle, Phone, RotateCcw, Workflow } from "lucide-react";
import { Badge, Button, Card, fmtDate } from "@/components/saas/ui";
import { AdminDiagnosePanel } from "@/components/email/admin/AdminDiagnosePanel";
import { Err, LinkBtn, Mono } from "./kit";
import { voiceProblems } from "@/lib/admin/problems";

export { voiceProblems } from "@/lib/admin/problems";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Act = (key: string, body: Record<string, unknown>) => Promise<void>;

const ICON = { call: Phone, agent: Bot, knowledge: ClipboardList, credential: KeyRound, workflow: Workflow };

/**
 * Problems tab of a workspace in the developer portal: everything that's broken (voice, email and WhatsApp), with the
 * safe fixes next to it, the open tickets and the latest activity. Email checks are the same as the email
 * inspector's Diagnose (lib/email/admin/diagnose.ts).
 */
export function WorkspaceProblems({ id, d, act, busy, onEnter, onTab }: { id: string; d: any; act: Act; busy: string | null; onEnter: () => void; onTab: (t: "support" | "activity" | "voice") => void }) {
    const voice = voiceProblems(d);
    const failedCalls = voice.filter((p) => p.kind === "call").length;
    const openTickets = ((d?.tickets ?? []) as any[]).filter((t) => t.status !== "resolved");
    const recent = ((d?.audit ?? []) as any[]).slice(0, 8);

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
                <Badge tone={voice.length ? "red" : "green"}>{voice.length} voice problem{voice.length === 1 ? "" : "s"}</Badge>
                <Badge tone={openTickets.length ? "amber" : "slate"}>{openTickets.length} open ticket{openTickets.length === 1 ? "" : "s"}</Badge>
                <span className="ml-auto" />
                <Button size="sm" variant="primary" icon={LogIn} title="Open the app as this client and change what is wrong yourself. Changes are logged." onClick={onEnter}>Enter workspace to fix by hand</Button>
            </div>

            <Card title="Voice" description="Failed calls, agent errors, knowledge sources and keys." icon={Phone} accent="#8B5CF6">
                {!voice.length ? (
                    <p className="flex items-center gap-2 text-[13px] text-success"><CheckCircle2 size={14} /> Nothing is failing on the voice side.</p>
                ) : (
                    <div className="space-y-2">
                        {failedCalls > 1 && (
                            <div className="flex justify-end">
                                <Button size="sm" variant="secondary" icon={RotateCcw} loading={busy === "retry-all"} onClick={() => act("retry-all", { action: "retry_failed" })}>
                                    Retry all {failedCalls} failed calls
                                </Button>
                            </div>
                        )}
                        {voice.slice(0, 25).map((p) => {
                            const Icon = ICON[p.kind];
                            return (
                                <div key={p.key} className="flex items-start gap-3 rounded-lg border px-3 py-2" style={{ borderColor: "var(--line)" }}>
                                    <Icon size={14} className="mt-0.5 shrink-0 text-danger" />
                                    <div className="min-w-0 flex-1">
                                        <p className="text-[13px] text-fg">{p.title}</p>
                                        {p.detail && <Err v={p.detail} />}
                                    </div>
                                    {p.at && <span className="hidden shrink-0 text-[11px] text-fg-3 md:block">{fmtDate(p.at, true)}</span>}
                                    {p.fix && (busy === p.key ? <span className="text-[12px] text-fg-3">Working…</span> : <LinkBtn onClick={() => act(p.key, p.fix!.body)}>{p.fix.label}</LinkBtn>)}
                                    {p.kind === "credential" && <LinkBtn onClick={onEnter}>Open as client</LinkBtn>}
                                </div>
                            );
                        })}
                        {voice.length > 25 && <LinkBtn onClick={() => onTab("voice")}>See all on the Voice tab</LinkBtn>}
                    </div>
                )}
            </Card>

            <Card title="Email" description="Inboxes, campaigns, the send queue, webhooks, background jobs, replies and credits." icon={Mail} accent="#3B82F6">
                <AdminDiagnosePanel
                    workspaceId={id}
                    getAuditMeta={(reason) => ({ ticketId: "", reason })}
                    onRequireStepUp={() => {
                        window.location.href = `/admin/email/workspaces/${id}`;
                    }}
                />
            </Card>

            <Card title="WhatsApp" description="Numbers, templates, campaigns, failed leads, replies and credits." icon={MessageCircle} accent="#22C55E">
                <AdminDiagnosePanel
                    workspaceId={id}
                    apiBase="/api/email/admin/whatsapp/workspaces"
                    getAuditMeta={(reason) => ({ ticketId: "", reason })}
                    onRequireStepUp={() => {
                        window.location.href = `/admin/whatsapp/workspaces/${id}`;
                    }}
                />
            </Card>

            <div className="grid gap-5 lg:grid-cols-2">
                <Card title="Open tickets" icon={LifeBuoy}>
                    {!openTickets.length ? (
                        <p className="text-[13px] text-fg-3">No open tickets.</p>
                    ) : (
                        <div className="space-y-1.5">
                            {openTickets.slice(0, 6).map((t) => (
                                <a key={t.id} href={`/admin/workspaces/${id}?tab=support&ticket=${t.id}`} className="flex items-center gap-2 text-[13px] text-fg hover:underline">
                                    <AlertTriangle size={12} className="shrink-0 text-warning" />
                                    <span className="truncate">SP-{t.global_number ?? t.ticket_number} · {t.subject}</span>
                                    <span className="ml-auto shrink-0 text-[11px] text-fg-3">{fmtDate(t.created_at)}</span>
                                </a>
                            ))}
                            <LinkBtn onClick={() => onTab("support")}>All tickets</LinkBtn>
                        </div>
                    )}
                </Card>
                <Card title="Latest activity" icon={ClipboardList}>
                    {!recent.length ? (
                        <p className="text-[13px] text-fg-3">Nothing yet.</p>
                    ) : (
                        <div className="space-y-1.5">
                            {recent.map((a) => (
                                <div key={a.id} className="flex items-center gap-2 text-[12.5px]">
                                    <span className="w-[120px] shrink-0 text-fg-3">{fmtDate(a.created_at, true)}</span>
                                    <span className="truncate text-fg">{a.actor_email ?? "system"}</span>
                                    <Badge tone={String(a.action).startsWith("admin.") ? "violet" : "slate"}>{a.action}</Badge>
                                    {a.resource_id && <Mono v={a.resource_id} />}
                                </div>
                            ))}
                            <LinkBtn onClick={() => onTab("activity")}>All activity</LinkBtn>
                        </div>
                    )}
                </Card>
            </div>
        </div>
    );
}
