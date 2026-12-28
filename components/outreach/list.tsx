"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Rocket } from "lucide-react";
import { Badge, Button, EmptyState, Page, PageHeader, WIDE } from "@/components/saas/ui";
import { call } from "./add-to-campaign";

export type OutreachRow = { id: string; name: string; status: "draft" | "active" | "paused" | "completed"; channels: ("email" | "whatsapp")[]; paused_channels?: ("email" | "whatsapp")[]; leads: number; replied: number; created_at: string };

export const STATUS = { draft: ["slate", "Draft"], active: ["green", "Running"], paused: ["amber", "Paused"], completed: ["blue", "Finished"] } as const;
export const CHANNEL_LABEL = { email: "Email", whatsapp: "WhatsApp" } as const;

export function OutreachList() {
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
                <div className="overflow-x-auto border-b border-tint/[0.08]">
                    <table className="w-full min-w-[640px] text-left text-[12.5px]">
                        <thead>
                            <tr className="border-b text-[11px] text-fg-3" style={{ borderColor: "var(--line)" }}>
                                {["Name", "Status", "Channels", "Leads", "Replies"].map((h) => (
                                    <th key={h} className="px-3 py-3 font-semibold first:pl-0">{h}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((r) => (
                                <tr key={r.id} className="border-b last:border-0 hover:bg-tint/[0.02]" style={{ borderColor: "var(--line)" }}>
                                    <td className="py-3 pr-3">
                                        <Link href={`/dashboard/outreach/${r.id}`} className="font-semibold text-fg hover:underline">
                                            {r.name}
                                        </Link>
                                    </td>
                                    <td className="px-3 py-3">
                                        <Badge tone={STATUS[r.status][0]} dot>
                                            {STATUS[r.status][1]}
                                        </Badge>
                                        {r.status === "active" && r.paused_channels?.length ? <span className="ml-2 text-[11.5px] text-amber-500">{r.paused_channels.map((c) => CHANNEL_LABEL[c]).join(" and ")} paused</span> : null}
                                    </td>
                                    <td className="px-3 py-3 text-fg-2">{r.channels.map((c) => CHANNEL_LABEL[c]).join(" + ")}</td>
                                    <td className="px-3 py-3 tabular-nums text-fg-2">{r.leads.toLocaleString()}</td>
                                    <td className="px-3 py-3 tabular-nums text-fg-2">{r.replied.toLocaleString()}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </Page>
    );
}
