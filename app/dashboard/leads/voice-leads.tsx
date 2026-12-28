"use client";

import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw, Rocket, Search, Users } from "lucide-react";
import { Badge, Button, EmptyState, Input, Page, PageHeader, Select, fmtDate } from "@/components/saas/ui";

type Lead = {
    campaign_lead_id: string;
    campaign_id: string;
    campaign_name: string | null;
    first_name: string | null;
    last_name: string | null;
    company: string | null;
    phone: string | null;
    email: string | null;
    voice_lead_status: string | null;
    last_sentiment: string | null;
    last_call_at: string | null;
    last_call_status: string | null;
    total_calls: number | null;
    connected_calls: number | null;
    next_call_at: string | null;
    voice_stopped_at: string | null;
    voice_stop_reason: string | null;
    call_reply_track: boolean | null;
};
type Resp = { leads: Lead[]; hasMore: boolean; total: number; statuses: Record<string, number>; campaigns: { id: string; name: string }[] };

const toneFor = (s: string | null): "green" | "amber" | "red" | "slate" | "violet" => {
    const v = (s || "").toLowerCase();
    if (/booked|interested|hot|confirmed|promise|scheduled|shortlisted|promoter|visit/.test(v)) return "green";
    if (/callback|warm|info|nurture|rescheduled|passive|plan/.test(v)) return "amber";
    if (/not interested|dnd|wrong|cancel|detractor|dispute|not looking/.test(v)) return "red";
    if (/voicemail|no answer|gatekeeper/.test(v)) return "violet";
    return "slate";
};

/** Leads uploaded to this workspace's voice campaigns, with what happened on their calls (Supabase). */
export default function LeadsPage() {
    const { query: dates } = useDateRange();
    const [q, setQ] = useState("");
    const [query, setQuery] = useState("");
    const [status, setStatus] = useState("");
    const [campaign, setCampaign] = useState("");
    const [page, setPage] = useState(0);
    const [data, setData] = useState<Resp | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        const t = setTimeout(() => {
            setQuery(q.trim());
            setPage(0);
        }, 300);
        return () => clearTimeout(t);
    }, [q]);

    const load = () => {
        setLoading(true);
        const qs = new URLSearchParams({ page: String(page) });
        if (query) qs.set("q", query);
        if (status) qs.set("status", status);
        if (campaign) qs.set("campaign", campaign);
        fetch(`/api/voice/leads?${qs}&${dates}`, { cache: "no-store" })
            .then(async (r) => {
                const d = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(d.error || "Could not load leads");
                setData(d);
                setError(null);
            })
            .catch((e: Error) => setError(e.message))
            .finally(() => setLoading(false));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(load, [query, status, campaign, page, dates]);
    useEffect(() => setPage(0), [dates]);

    const statusOptions = [
        { value: "", label: `All statuses (${data?.total ?? 0})` },
        ...Object.entries(data?.statuses ?? {})
            .sort((a, b) => b[1] - a[1])
            .map(([k, n]) => ({ value: k, label: `${k === "__none" ? "Not called yet" : k} (${n})` })),
    ];

    return (
        <Page width="max-w-7xl">
            <PageHeader
                icon={Users}
                accent="#3B82F6"
                eyebrow="Leads"
                title="Leads"
                description="Everyone you've uploaded to a voice campaign and what happened on their calls. New leads are added from a campaign's “Upload leads”."
                actions={
                    <>
                        <DateRangePicker />
                        <Button variant="secondary" icon={RefreshCw} loading={loading} onClick={load}>
                            Refresh
                        </Button>
                        <Button variant="primary" icon={Rocket} href="/dashboard/voice/campaigns">
                            Upload leads in a campaign
                        </Button>
                    </>
                }
            />

            {data && data.total > 0 && (
                <div className="flex flex-wrap gap-2">
                    {Object.entries(data.statuses)
                        .sort((a, b) => b[1] - a[1])
                        .slice(0, 8)
                        .map(([k, n]) => (
                            <button key={k} type="button" onClick={() => { setStatus(status === k ? "" : k); setPage(0); }} className="glass-inset rounded-xl px-3 py-2 text-left transition-colors hover:bg-tint/[0.05]" style={status === k ? { boxShadow: "inset 0 0 0 1px rgba(96,165,250,0.6)" } : undefined}>
                                <p className="text-[18px] font-semibold tabular-nums text-fg">{n}</p>
                                <p className="text-[11.5px] text-fg-3">{k === "__none" ? "Not called yet" : k}</p>
                            </button>
                        ))}
                </div>
            )}

            <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                    <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3" />
                    <Input className="w-full !pl-9" placeholder="Search name, phone, company or email" value={q} onChange={(e) => setQ(e.target.value)} />
                </div>
                <Select className="sm:!w-[220px]" value={campaign} onChange={(e) => { setCampaign(e.target.value); setPage(0); }} options={[{ value: "", label: "All campaigns" }, ...(data?.campaigns ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
                <Select className="sm:!w-[230px]" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} options={statusOptions} />
            </div>

            {error ? (
                <EmptyState icon={Users} title="Could not load leads" description={error} />
            ) : data && data.leads.length === 0 ? (
                <EmptyState
                    icon={Users}
                    title={data.total === 0 ? "No leads yet" : "No leads match"}
                    description={data.total === 0 ? "Create a campaign and upload a CSV of leads. They'll show up here with their call results." : "Try another search or filter."}
                    action={data.total === 0 ? <Button variant="primary" icon={Rocket} href="/dashboard/voice/campaigns">Go to campaigns</Button> : undefined}
                />
            ) : (
                <div className="glass overflow-x-auto rounded-2xl">
                    <table className="w-full min-w-[900px] text-left text-[12.5px]">
                        <thead>
                            <tr className="border-b text-[11px] text-fg-3" style={{ borderColor: "var(--line)" }}>
                                {["Lead", "Phone", "Campaign", "Lead status", "Calls", "Last call", "Next call"].map((h) => (
                                    <th key={h} className="px-4 py-3 font-semibold">{h}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {(data?.leads ?? []).map((l) => (
                                <tr key={l.campaign_lead_id} className="border-b last:border-0 hover:bg-tint/[0.02]" style={{ borderColor: "var(--line)" }}>
                                    <td className="px-4 py-3">
                                        <p className="font-semibold text-fg">{[l.first_name, l.last_name].filter(Boolean).join(" ") || "—"}</p>
                                        <p className="text-[11.5px] text-fg-3">{[l.company, l.email].filter(Boolean).join(" · ")}</p>
                                    </td>
                                    <td className="px-4 py-3 font-mono text-fg">{l.phone ?? "—"}</td>
                                    <td className="px-4 py-3 text-fg-2">{l.campaign_name ?? "—"}</td>
                                    <td className="px-4 py-3">
                                        {l.voice_lead_status ? <Badge tone={toneFor(l.voice_lead_status)}>{l.voice_lead_status}</Badge> : <span className="text-fg-3">Not called yet</span>}
                                        {l.voice_stopped_at && <p className="mt-1 text-[11px] text-fg-3">Stopped: {l.voice_stop_reason ?? "done"}</p>}
                                    </td>
                                    <td className="px-4 py-3 tabular-nums text-fg-2">
                                        {l.total_calls ?? 0}
                                        <span className="text-fg-3"> · {l.connected_calls ?? 0} connected</span>
                                    </td>
                                    <td className="px-4 py-3 text-fg-2">{l.last_call_at ? fmtDate(l.last_call_at, true) : "—"}</td>
                                    <td className="px-4 py-3 text-fg-2">{l.next_call_at && !l.voice_stopped_at ? fmtDate(l.next_call_at, true) : "—"}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {(page > 0 || data?.hasMore) && (
                        <div className="flex items-center justify-end gap-2 border-t px-4 py-3" style={{ borderColor: "var(--line)" }}>
                            <Button size="sm" variant="ghost" icon={ChevronLeft} disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                                Previous
                            </Button>
                            <span className="text-[12px] text-fg-3">Page {page + 1}</span>
                            <Button size="sm" variant="ghost" iconRight={ChevronRight} disabled={!data?.hasMore} onClick={() => setPage((p) => p + 1)}>
                                Next
                            </Button>
                        </div>
                    )}
                </div>
            )}
        </Page>
    );
}
