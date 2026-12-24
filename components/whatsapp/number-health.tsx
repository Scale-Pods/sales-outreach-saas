"use client";

import { useEffect, useState } from "react";
import { Activity, AlertTriangle, CheckCircle2 } from "lucide-react";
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
    if (!t) return "Tier unknown";
    if (t.includes("UNLIMITED")) return "Unlimited / day";
    const m = t.match(/(\d+)\s*(K)?/);
    if (!m) return t;
    const n = Number(m[1]) * (m[2] ? 1000 : 1);
    return `${n.toLocaleString()} / day`;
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
            title="Number health"
            description="Meta quality rating, daily messaging tier, and last health check for each connected WhatsApp number."
            icon={Activity}
            accent="#10B981"
        >
            <div className="space-y-3">
                {degraded.length > 0 && (
                    <Callout tone="amber" icon={AlertTriangle} title="Quality rating needs attention">
                        {degraded.map((r) => r.display_phone_number || r.phone_number_id).join(", ")} has a{" "}
                        {degraded.some((r) => String(r.quality_rating).toUpperCase() === "RED") ? "low (RED)" : "medium (YELLOW)"}{" "}
                        rating on Meta. Slow down cold sends, tighten targeting, and use utility or opt-in templates so Meta doesn&apos;t throttle your number.
                    </Callout>
                )}
                <div className="grid gap-3 md:grid-cols-2">
                    {rows.map((r) => {
                        const q = String(r.quality_rating || "UNKNOWN").toUpperCase();
                        const tone = q === "GREEN" ? "green" : q === "YELLOW" ? "amber" : q === "RED" ? "red" : "slate";
                        return (
                            <div key={r.id} className="glass-inset flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3">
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
                                        <span className="inline-flex items-center gap-1">
                                            <CheckCircle2 size={11} /> Good quality
                                        </span>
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
