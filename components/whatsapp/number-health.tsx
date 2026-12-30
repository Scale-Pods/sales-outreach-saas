"use client";

import { useEffect, useState } from "react";
import { Badge, Callout, Card, fmtDate } from "@/components/saas/ui";

type NumberHealthRow = {
    id: string;
    display_phone_number: string | null;
    verified_name: string | null;
    phone_number_id: string;
    status: string;
    quality_rating: string | null;
    messaging_limit_tier: string | null;
    checked_at: string | null;
};

function tierLabel(tier: string | null): string {
    const t = String(tier || "").toUpperCase();
    if (!t) return "Daily limit not known yet";
    if (t.includes("UNLIMITED")) return "No daily limit";
    const m = t.match(/(\d+)\s*(K)?/);
    if (!m) return t;
    const n = Number(m[1]) * (m[2] ? 1000 : 1);
    return `${n.toLocaleString()} people a day, shared by all your numbers`;
}

/** Shows each connected WhatsApp number's quality rating, daily messaging tier, and last check time (Item 16). */
export function WhatsAppNumberHealth() {
    const [rows, setRows] = useState<NumberHealthRow[] | null>(null);

    useEffect(() => {
        fetch("/api/integrations/whatsapp", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => {
                const list = Array.isArray(j?.connections) ? (j.connections as NumberHealthRow[]) : [];
                setRows(list.filter((c) => c.status === "active" || c.status === "error"));
            })
            .catch(() => setRows([]));
    }, []);

    if (!rows || rows.length === 0) return null;

    const degraded = rows.filter((r) => {
        const q = String(r.quality_rating || "").toUpperCase();
        return q === "YELLOW" || q === "RED";
    });

    return (
        <Card
            panel
            title="Your numbers"
            description="How Meta rates each number, and how many people your business can message first in a day."
        >
            <div className="space-y-3">
                {degraded.length > 0 && (
                    <Callout tone="amber" title="Quality rating needs attention">
                        {degraded.map((r) => r.display_phone_number || r.phone_number_id).join(", ")} has a{" "}
                        {degraded.some((r) => String(r.quality_rating).toUpperCase() === "RED") ? "low (RED)" : "medium (YELLOW)"}{" "}
                        rating on Meta. {degraded.some((r) => String(r.quality_rating).toUpperCase() === "RED") ? "Campaigns on a low-rated number wait until it recovers." : "Campaigns on it send half as much until it recovers."} Write only to people who expect you.
                    </Callout>
                )}
                <div className="divide-y divide-tint/[0.08]">
                    {rows.map((r) => {
                        const q = String(r.quality_rating || "UNKNOWN").toUpperCase();
                        const tone = q === "GREEN" ? "green" : q === "YELLOW" ? "amber" : q === "RED" ? "red" : "slate";
                        return (
                            <div key={r.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-2.5">
                                <div className="min-w-0">
                                    <p className="truncate text-[13.5px] font-semibold text-fg">
                                        {r.display_phone_number || r.phone_number_id}
                                        {r.verified_name ? <span className="ml-2 font-normal text-fg-3">· {r.verified_name}</span> : null}
                                    </p>
                                    <p className="mt-0.5 text-[11.5px] tabular-nums text-fg-3">
                                        {tierLabel(r.messaging_limit_tier)} · checked {r.checked_at ? fmtDate(r.checked_at, true) : "not yet"}
                                    </p>
                                </div>
                                <Badge tone={tone} dot>
                                    {q === "GREEN" ? (
                                        "High quality"
                                    ) : q === "YELLOW" ? (
                                        "Medium quality"
                                    ) : q === "RED" ? (
                                        "Low quality"
                                    ) : (
                                        "Quality unknown"
                                    )}
                                </Badge>
                            </div>
                        );
                    })}
                </div>
            </div>
        </Card>
    );
}
