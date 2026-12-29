"use client";

import { useState } from "react";
import { Activity, Clock, Cookie, Eye, FileText, MousePointerClick, RefreshCw, Users } from "lucide-react";
import { Button, Callout, EmptyState, PageHeader, StatCard, Tabs, fmtDate } from "@/components/saas/ui";
import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import { ACCENT, LinkBtn, Loading, Row, Section, Table, useAdminData } from "./kit";
import { Heatmap } from "./heatmap";

type Person = { userId: string | null; visitorId: string | null; email: string | null; workspace: string | null; sessions: number; views: number; clicks: number; ms: number; firstSeen: string; lastSeen: string };
type Report = {
    totals: { visitors: number; users: number; sessions: number; pageviews: number; clicks: number; rageClicks: number; deadClicks: number; anonymousSessions: number; avgSessionMs: number; bounced: number; newVisitors: number };
    days: { day: string; visitors: number; views: number; clicks: number }[];
    pages: { path: string; views: number; visitors: number; clicks: number; rage: number; avgMs: number; scroll: number }[];
    clicks: { path: string; element: string; interactive: boolean; clicks: number; visitors: number }[];
    flows: { from: string; to: string; times: number }[];
    entries: { path: string; times: number }[];
    exits: { path: string; times: number }[];
    referrers: { host: string; times: number }[];
    devices: { device: string; sessions: number }[];
    people: Person[];
    consent: { all: number; necessary: number };
};
type Step = { created_at: string; session_id: string; type: string; path: string; element: string | null; duration_ms: number | null; scroll_pct: number | null; device: string };

const duration = (ms: number) => {
    const s = Math.round(ms / 1000);
    return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};
const share = (n: number, total: number) => (total ? `${Math.round((n / total) * 100)}%` : "—");

function Days({ days }: { days: Report["days"] }) {
    const most = Math.max(1, ...days.map((d) => d.views));
    return (
        <Section title="Page views per day">
            <div className="glass rounded-2xl p-4">
                {days.length === 0 ? (
                    <p className="text-[12.5px] text-fg-3">Nothing recorded in this period.</p>
                ) : (
                    <>
                        <p className="mb-2 text-[11px] tabular-nums text-fg-4">Highest day: {most}</p>
                        <div className="flex h-36 items-end gap-0.5 border-b border-line">
                            {days.map((d) => (
                                <div key={d.day} className="flex h-full flex-1 items-end" title={`${d.day}: ${d.views} views, ${d.visitors} visitors, ${d.clicks} clicks`}>
                                    <span className="block w-full max-w-[36px] rounded-t bg-brand hover:opacity-75" style={{ height: `${Math.max(2, (d.views / most) * 100)}%` }} />
                                </div>
                            ))}
                        </div>
                        <div className="mt-1 flex justify-between text-[11px] text-fg-4">
                            <span>{days[0].day}</span>
                            <span>{days[days.length - 1].day}</span>
                        </div>
                    </>
                )}
            </div>
        </Section>
    );
}

function Pair({ title, head, rows }: { title: string; head: string[]; rows: (string | number)[][] }) {
    return (
        <Section title={title}>
            <Table head={head} min={320} pageSize={8} empty="Nothing in this period.">
                {rows.map((r) => (
                    <Row key={String(r[0])} cells={r} />
                ))}
            </Table>
        </Section>
    );
}

function PersonActivity({ person, query, onBack }: { person: Person; query: string; onBack: () => void }) {
    const who = person.userId ? `user=${person.userId}` : `visitor=${person.visitorId}`;
    const { data, error } = useAdminData<{ events: Step[] }>(`/api/admin/analytics?view=person&${who}&${query}`);
    const what = (e: Step) =>
        e.type === "pageview" ? "Opened the page" : e.type === "leave" ? `Left after ${duration(e.duration_ms ?? 0)}, scrolled ${e.scroll_pct ?? 0}%` : `${e.type === "rage" ? "Clicked repeatedly" : "Clicked"} ${e.element ?? ""}`;
    return (
        <Section title={`${person.email ?? `Anonymous visitor ${person.visitorId?.slice(0, 8)}`} · latest 500 actions`} action={<LinkBtn onClick={onBack}>Back to everyone</LinkBtn>}>
            {error ? (
                <Callout tone="amber">{error}</Callout>
            ) : !data ? (
                <Loading />
            ) : (
                <Table head={["When", "Visit", "Page", "What happened", "Device"]} min={760} pageSize={25} empty="Nothing in this period.">
                    {data.events.map((e, i) => (
                        <Row key={i} cells={[fmtDate(e.created_at, true), e.session_id.slice(0, 6), e.path, what(e), e.device]} />
                    ))}
                </Table>
            )}
        </Section>
    );
}

/** Developer portal → Website insights: visitors, users, clicks, flows and heatmaps. */
export function Insights() {
    const { query } = useDateRange();
    const { data, error, loading, reload } = useAdminData<{ missing: boolean; report?: Report }>(`/api/admin/analytics?${query}`);
    const [tab, setTab] = useState<"overview" | "pages" | "clicks" | "flows" | "heatmap" | "people">("overview");
    const [person, setPerson] = useState<Person | null>(null);
    const r = data?.report;
    const t = r?.totals;

    return (
        <div className="space-y-5">
            <PageHeader
                icon={Activity}
                accent={ACCENT}
                title="Website insights"
                description="What people do on the site and in the app. Visitors and users are those who chose Accept all; “necessary only” visits are counted without a name. Your developer logins are left out."
                actions={
                    <div className="flex flex-wrap gap-2">
                        <DateRangePicker />
                        <Button variant="secondary" icon={RefreshCw} loading={loading} onClick={reload}>Refresh</Button>
                    </div>
                }
            />
            {error ? (
                <EmptyState icon={Activity} title="Could not load insights" description={error} />
            ) : data?.missing ? (
                <Callout tone="amber" title="The analytics tables are not there yet">Run supabase/migrations/shared/20261218_product_analytics.sql in the Supabase SQL editor. Recording starts from then.</Callout>
            ) : !r || !t ? (
                <Loading />
            ) : (
                <>
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                        <StatCard info="Different browsers that came in this period." label="Visitors" value={t.visitors} icon={Eye} hint={`${t.newVisitors} new in this period`} />
                        <StatCard info="People who were signed in and chose Accept all." label="Signed-in users" value={t.users} icon={Users} hint={`${t.sessions} visits, ${t.anonymousSessions} anonymous`} />
                        <StatCard info="Pages opened, counting repeats." label="Page views" value={t.pageviews} icon={FileText} hint={`${share(t.bounced, t.sessions)} of visits saw one page`} />
                        <StatCard info="Clicks recorded. On nothing means nothing happened; repeated means clicked again and again, often a sign of frustration." label="Clicks" value={t.clicks} icon={MousePointerClick} hint={`${t.deadClicks} on nothing, ${t.rageClicks} repeated`} />
                        <StatCard info="How long a visit lasted on average, counting only time the page was on screen." label="Time per visit" value={duration(t.avgSessionMs)} icon={Clock} hint="Average, page visible" />
                        <StatCard info="Share of cookie choices that allowed named analytics." label="Accepted all" value={share(r.consent.all, r.consent.all + r.consent.necessary)} icon={Cookie} hint={`${r.consent.all} all, ${r.consent.necessary} necessary only`} />
                    </div>
                    <Tabs
                        value={tab}
                        onChange={(v) => {
                            setTab(v);
                            setPerson(null);
                        }}
                        tabs={[
                            { value: "overview", label: "Overview" },
                            { value: "pages", label: "Pages" },
                            { value: "clicks", label: "Clicks" },
                            { value: "flows", label: "Flows" },
                            { value: "heatmap", label: "Heatmap" },
                            { value: "people", label: "Users" },
                        ]}
                    />
                    {tab === "overview" && (
                        <div className="space-y-4">
                            <Days days={r.days} />
                            <div className="grid gap-4 lg:grid-cols-2">
                                <Pair title="Where visits come from" head={["Site", "Visits"]} rows={r.referrers.map((x) => [x.host, x.times])} />
                                <Pair title="Devices" head={["Device", "Visits"]} rows={r.devices.map((x) => [x.device, x.sessions])} />
                            </div>
                        </div>
                    )}
                    {tab === "pages" && (
                        <Table info={{
                            Views: "Times the page was opened.",
                            Visitors: "Different browsers that opened it.",
                            "Repeated clicks": "Bursts of clicks on the same spot.",
                            "Time on page": "Average time the page was on screen.",
                            Scrolled: "How far down people got, on average.",
                        }} head={["Page", "Views", "Visitors", "Clicks", "Repeated clicks", "Time on page", "Scrolled"]} min={860} pageSize={20} empty="No page views yet.">
                            {r.pages.map((p) => (
                                <Row key={p.path} cells={[<span key="p" className="text-fg">{p.path}</span>, p.views, p.visitors, p.clicks, p.rage, duration(p.avgMs), `${p.scroll}%`]} />
                            ))}
                        </Table>
                    )}
                    {tab === "clicks" && (
                        <Table info={{ "What was clicked": "The button, link or area, named by its text." }} head={["What was clicked", "Page", "Clicks", "Visitors", ""]} min={760} pageSize={20} empty="No clicks yet.">
                            {r.clicks.map((c) => (
                                <Row key={c.path + c.element} cells={[<span key="e" className="text-fg">{c.element}</span>, c.path, c.clicks, c.visitors, c.interactive ? "" : "Does nothing when clicked"]} />
                            ))}
                        </Table>
                    )}
                    {tab === "flows" && (
                        <div className="space-y-4">
                            <Section info="Moves from one page straight to another, most common first." title="Which page people go to next">
                                <Table head={["From", "To", "Times"]} min={560} pageSize={20} empty="No movement between pages yet.">
                                    {r.flows.map((f) => (
                                        <Row key={f.from + f.to} cells={[f.from, f.to, f.times]} />
                                    ))}
                                </Table>
                            </Section>
                            <div className="grid gap-4 lg:grid-cols-2">
                                <Pair title="Where visits start" head={["Page", "Visits"]} rows={r.entries.map((x) => [x.path, x.times])} />
                                <Pair title="Where visits end" head={["Page", "Visits"]} rows={r.exits.map((x) => [x.path, x.times])} />
                            </div>
                        </div>
                    )}
                    {tab === "heatmap" && <Heatmap query={query} pages={r.pages.map((p) => p.path)} />}
                    {tab === "people" &&
                        (person ? (
                            <PersonActivity person={person} query={query} onBack={() => setPerson(null)} />
                        ) : (
                            <Table info={{ Who: "Signed-in people by e-mail. Others show as anonymous. Click a row to see what they did.", Visits: "Separate sessions on the site.", Time: "Total time with a page on screen." }} head={["Who", "Workspace", "Visits", "Pages", "Clicks", "Time", "Last seen"]} min={860} pageSize={20} empty="Nobody yet.">
                                {r.people.map((p) => (
                                    <Row
                                        key={p.userId ?? p.visitorId}
                                        onClick={() => setPerson(p)}
                                        cells={[<span key="w" className="text-fg">{p.email ?? `Anonymous ${p.visitorId?.slice(0, 8)}`}</span>, p.workspace ?? "—", p.sessions, p.views, p.clicks, duration(p.ms), fmtDate(p.lastSeen, true)]}
                                    />
                                ))}
                            </Table>
                        ))}
                </>
            )}
        </div>
    );
}
