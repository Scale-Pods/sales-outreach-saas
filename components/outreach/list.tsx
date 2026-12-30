"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FaWhatsapp } from "react-icons/fa";
import { Mail, Plus, Rocket } from "lucide-react";
import { Badge, Button, EmptyState, Page, PageHeader, StatRow, WIDE } from "@/components/saas/ui";
import { CampaignIcon } from "@/components/platform/campaign-icon";
import { CountShare, LeadProgress, opensCampaign } from "@/components/platform/campaign-progress";
import { call } from "./add-to-campaign";

export type OutreachRow = {
    id: string;
    name: string;
    status: "draft" | "active" | "paused" | "completed";
    channels: ("email" | "whatsapp")[];
    paused_channels?: ("email" | "whatsapp")[];
    leads: number;
    /** people, on either channel; null when there are too many to count for this list */
    progress?: { reached: number; replied: number; opted_out: number } | null;
    created_at: string;
};

export const STATUS = { draft: ["slate", "Draft"], active: ["green", "Running"], paused: ["amber", "Paused"], completed: ["blue", "Finished"] } as const;
export const CHANNEL_LABEL = { email: "Email", whatsapp: "WhatsApp" } as const;
const CHANNEL_LOOK = { email: { icon: Mail, color: "#3B82F6" }, whatsapp: { icon: FaWhatsapp, color: "#10B981" } } as const;

/** Totals across the list: the same people can be in two outreaches, so these count them once in each. */
function Totals({ rows }: { rows: OutreachRow[] }) {
    const counted = rows.filter((r) => r.progress);
    const sum = (pick: (r: OutreachRow) => number) => counted.reduce((total, r) => total + pick(r), 0);
    const leads = sum((r) => r.leads);
    const reached = sum((r) => r.progress!.reached);
    return (
        <div className="sp-panel px-4 py-3">
            <StatRow
                bare
                items={[
                    { label: "Running", value: rows.filter((r) => r.status === "active").length.toLocaleString() },
                    { label: "Leads", value: leads.toLocaleString() },
                    { label: "Reached", value: <CountShare count={reached} of={leads} />, title: "Leads who were sent at least one message" },
                    { label: "Replied", value: <CountShare count={sum((r) => r.progress!.replied)} of={reached} />, title: "Includes cross-channel replies, out of the leads reached" },
                    { label: "Opted out", value: <CountShare count={sum((r) => r.progress!.opted_out)} of={leads} /> },
                ]}
            />
        </div>
    );
}

export function OutreachList() {
    const router = useRouter();
    const [rows, setRows] = useState<OutreachRow[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const load = useCallback(() => {
        call<{ outreaches: OutreachRow[] }>("/api/outreach")
            .then((d) => setRows(d.outreaches))
            .catch((e: Error) => setError(e.message));
    }, []);
    useEffect(load, [load]);

    const create = (
        <Button variant="primary" icon={Plus} href="/dashboard/outreach/new">
            New outreach
        </Button>
    );

    return (
        <Page width={WIDE}>
            <PageHeader title="Outreach" description="Follow one list of leads on email, WhatsApp or both. A reply or an opt-out on either stops the rest." actions={create} />
            {error ? (
                <EmptyState flat icon={Rocket} title="Could not load your outreaches" description={error} />
            ) : rows === null ? (
                <p className="text-[13px] text-fg-3">Loading…</p>
            ) : rows.length === 0 ? (
                <EmptyState flat icon={Rocket} title="No outreach yet" description="Upload a list, pick the channels, write the messages, and start." action={create} />
            ) : (
                <div className="space-y-4">
                    <Totals rows={rows} />
                    <div className="sp-panel sp-table overflow-x-auto">
                        <table className="w-full min-w-[820px] text-left text-[12.5px]">
                            <thead>
                                <tr className="border-b text-[11px] text-fg-3" style={{ borderColor: "var(--line)" }}>
                                    {["Name", "Status", "Channels", "Progress", "Leads", "Replied", "Opted out"].map((h) => (
                                        <th key={h} className="px-3 py-3 font-semibold first:pl-4">{h}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((r) => (
                                    // the whole row opens the outreach; the name is still a real link for the keyboard and new tabs
                                    <tr key={r.id} className="cursor-pointer border-b last:border-0 hover:bg-tint/[0.04]" style={{ borderColor: "var(--line)" }} onClick={(e) => opensCampaign(e) && (e.metaKey || e.ctrlKey ? window.open(`/dashboard/outreach/${r.id}`, "_blank") : router.push(`/dashboard/outreach/${r.id}`))}>
                                        <td className="py-3 pl-4 pr-3">
                                            <div className="flex items-center gap-2.5">
                                                <CampaignIcon seed={r.id} size={32} />
                                                <Link href={`/dashboard/outreach/${r.id}`} className="font-semibold text-fg hover:underline">
                                                    {r.name}
                                                </Link>
                                            </div>
                                        </td>
                                        <td className="px-3 py-3">
                                            <Badge tone={STATUS[r.status][0]} dot>
                                                {STATUS[r.status][1]}
                                            </Badge>
                                            {r.status === "active" && r.paused_channels?.length ? <span className="ml-2 text-[11.5px] text-amber-500">{r.paused_channels.map((c) => CHANNEL_LABEL[c]).join(" and ")} paused</span> : null}
                                        </td>
                                        <td className="px-3 py-3 text-fg-2">
                                            <span className="flex flex-wrap gap-x-3 gap-y-1">
                                                {r.channels.map((c) => {
                                                    const { icon: Icon, color } = CHANNEL_LOOK[c];
                                                    return (
                                                        <span key={c} className="inline-flex items-center gap-1.5">
                                                            <Icon size={13} style={{ color }} />
                                                            {CHANNEL_LABEL[c]}
                                                        </span>
                                                    );
                                                })}
                                            </span>
                                        </td>
                                        <td className="px-3 py-3">{r.progress ? <LeadProgress reached={r.progress.reached} total={r.leads} /> : <span className="text-fg-3">—</span>}</td>
                                        <td className="px-3 py-3 tabular-nums text-fg-2">{r.leads.toLocaleString()}</td>
                                        <td className="px-3 py-3 text-fg-2">{r.progress ? <CountShare count={r.progress.replied} of={r.progress.reached} /> : "—"}</td>
                                        <td className="px-3 py-3 text-fg-2">{r.progress ? <CountShare count={r.progress.opted_out} of={r.leads} /> : "—"}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </Page>
    );
}
