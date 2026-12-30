"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Pencil, Plus, Send, Upload, Users } from "lucide-react";
import { Badge, Button, Callout, Checkbox, EmptyState, Field, Input, Modal, Page, PageHeader, Select, toast, WIDE } from "@/components/saas/ui";
import { LeadImportModal } from "@/components/email/LeadImportModal";
import { usePersistentState } from "@/lib/saas/store";
import { ALL_CHANNELS, CHANNELS_KEY } from "@/lib/outreach/channels";
import { PICKED_KEY, addToCampaign, call, campaignLabel, type CampaignChoice } from "./add-to-campaign";
import { EditLead } from "@/components/leads/edit-lead";

type Row = {
    id: string;
    name: string;
    company: string | null;
    email: string | null;
    phone: string | null;
    blocked: boolean;
    replied: boolean;
    campaigns: { id: string; name: string; channel: "email" | "whatsapp" | "voice"; status: string }[];
};
type Resp = { total: number; page: number; page_size: number; leads: Row[] };

const CHANNEL = { email: "Email", whatsapp: "WhatsApp", voice: "Voice" } as const;

/** Every lead in the workspace: upload, pick, and send them into a campaign or an Outreach. */
export function AllLeads() {
    const router = useRouter();
    const [channels] = usePersistentState(CHANNELS_KEY, ALL_CHANNELS);
    const [q, setQ] = useState("");
    const [query, setQuery] = useState("");
    const [has, setHas] = useState("");
    const [page, setPage] = useState(0);
    const [data, setData] = useState<Resp | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [picked, setPicked] = useState<Set<string>>(new Set());
    const [campaigns, setCampaigns] = useState<CampaignChoice[]>([]);
    const [dialog, setDialog] = useState<"upload" | "add" | null>(null);
    const [target, setTarget] = useState("");
    const [importing, setImporting] = useState(false);
    const [busy, setBusy] = useState(false);
    const [editing, setEditing] = useState<string | null>(null);

    useEffect(() => {
        const t = setTimeout(() => {
            setQuery(q.trim());
            setPage(0);
        }, 300);
        return () => clearTimeout(t);
    }, [q]);

    const params = useCallback(() => {
        const p = new URLSearchParams();
        if (query) p.set("q", query);
        if (has) p.set("has", has);
        return p;
    }, [query, has]);

    const load = useCallback(() => {
        const p = params();
        p.set("page", String(page));
        call<Resp>(`/api/outreach/leads?${p}`)
            .then((d) => {
                setData(d);
                setError(null);
            })
            .catch((e: Error) => setError(e.message));
    }, [params, page]);
    useEffect(load, [load]);
    useEffect(() => setPicked(new Set()), [query, has]);

    useEffect(() => {
        call<{ campaigns: CampaignChoice[] }>("/api/outreach/campaigns")
            .then((d) => setCampaigns(d.campaigns))
            .catch(() => setCampaigns([]));
    }, [dialog]);

    const usable = campaigns.filter((c) => channels[c.channel]);
    const options = usable.map((c) => ({ value: c.id, label: campaignLabel(c) }));
    const chosen = usable.find((c) => c.id === target);

    const add = async (ids: string[], campaignId: string) => {
        const out = await addToCampaign(campaignId, ids);
        toast(`${out.added} added to the campaign`, { description: [out.message, out.running ? "The campaign is running, so they'll be messaged in its sending hours." : ""].filter(Boolean).join(" ") || undefined });
    };

    const addPicked = async () => {
        setBusy(true);
        try {
            await add([...picked], target);
            setDialog(null);
            setPicked(new Set());
            load();
        } catch (e: any) {
            toast("Couldn't add them", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const selectAll = async () => {
        try {
            const p = params();
            p.set("ids", "1");
            setPicked(new Set((await call<{ ids: string[] }>(`/api/outreach/leads?${p}`)).ids));
        } catch (e: any) {
            toast("Couldn't select them", { description: e.message, tone: "error" });
        }
    };

    const startOutreach = () => {
        try {
            sessionStorage.setItem(PICKED_KEY, JSON.stringify([...picked]));
        } catch {
            /* the setup page then asks for the leads */
        }
        router.push("/dashboard/outreach/new");
    };

    const rows = data?.leads ?? [];
    const pageAll = rows.length > 0 && rows.every((r) => picked.has(r.id));

    return (
        <Page width={WIDE}>
            <PageHeader
                title="Leads"
                description="Everyone in this workspace. Upload a list, pick people, and add them to a campaign or start an Outreach on email and WhatsApp together."
                actions={
                    <Button variant="primary" icon={Upload} onClick={() => (setTarget(""), setDialog("upload"))}>
                        Upload leads
                    </Button>
                }
            />

            <div className="flex flex-col gap-2 sm:flex-row">
                <Input className="w-full flex-1" placeholder="Search name, phone, company or email" value={q} onChange={(e) => setQ(e.target.value)} />
                <Select
                    className="sm:!w-[240px]"
                    value={has}
                    onChange={(e) => (setHas(e.target.value), setPage(0))}
                    options={[
                        { value: "", label: "All leads" },
                        { value: "email", label: "With an email" },
                        { value: "phone", label: "With a phone number" },
                        { value: "both", label: "With both" },
                    ]}
                />
            </div>

            {picked.size > 0 && (
                <div className="glass flex flex-wrap items-center gap-2 rounded-lg px-4 py-3">
                    <span className="text-[13px] font-semibold text-fg">{picked.size.toLocaleString()} selected</span>
                    {data && data.total > picked.size && (
                        <Button size="sm" variant="ghost" onClick={selectAll}>
                            Select all {Math.min(data.total, 5000).toLocaleString()}
                        </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
                        Clear
                    </Button>
                    <span className="flex-1" />
                    <Button size="sm" icon={Plus} onClick={() => (setTarget(""), setDialog("add"))}>
                        Add to a campaign
                    </Button>
                    {(channels.email || channels.whatsapp) && (
                        <Button size="sm" variant="primary" icon={Send} onClick={startOutreach}>
                            Start an Outreach
                        </Button>
                    )}
                </div>
            )}

            {error ? (
                <EmptyState icon={Users} title="Could not load leads" description={error} />
            ) : data && rows.length === 0 ? (
                <EmptyState icon={Users} title={query || has ? "No leads match" : "No leads yet"} description={query || has ? "Try another search or filter." : "Upload a CSV or Excel file, a Google Sheet or pasted rows."} />
            ) : (
                <div className="glass w-full max-w-full overflow-x-auto rounded-2xl">
                    <table className="w-full min-w-0 text-left text-[12.5px]">
                        <thead>
                            <tr className="border-b text-[11px] text-fg-3" style={{ borderColor: "var(--line)" }}>
                                <th className="w-10 px-3 py-3">
                                    <Checkbox checked={pageAll} onChange={(on) => setPicked((s) => { const next = new Set(s); rows.forEach((r) => (on ? next.add(r.id) : next.delete(r.id))); return next; })} />
                                </th>
                                {["Lead", "Email", "Phone", "Campaigns", ""].map((h, i) => (
                                    <th key={i} className="px-3 py-3 font-semibold whitespace-nowrap">{h}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((r) => (
                                <tr key={r.id} className="border-b last:border-0 hover:bg-tint/[0.02]" style={{ borderColor: "var(--line)" }}>
                                    <td className="px-3 py-3">
                                        <Checkbox checked={picked.has(r.id)} onChange={(on) => setPicked((s) => { const next = new Set(s); if (on) next.add(r.id); else next.delete(r.id); return next; })} />
                                    </td>
                                    <td className="max-w-[160px] px-3 py-3">
                                        <p className="truncate font-semibold text-fg">{r.name || "—"}</p>
                                        <p className="truncate text-[11.5px] text-fg-3">{r.company}</p>
                                    </td>
                                    <td className="max-w-[200px] truncate px-3 py-3 text-fg-2" title={r.email ?? undefined}>{r.email ?? "—"}</td>
                                    <td className="whitespace-nowrap px-3 py-3 font-mono text-fg-2">{r.phone ?? "—"}</td>
                                    <td className="max-w-[190px] px-3 py-3 text-fg-2">
                                        {r.campaigns.length === 0 ? "—" : r.campaigns.slice(0, 3).map((c) => (
                                            <p key={c.id} className="truncate" title={c.name}>
                                                <span className="text-fg-3">{CHANNEL[c.channel]} · </span>
                                                {c.name}
                                            </p>
                                        ))}
                                        {r.campaigns.length > 3 && <p className="text-fg-3">and {r.campaigns.length - 3} more</p>}
                                    </td>
                                    <td className="space-x-1 whitespace-nowrap px-3 py-3 text-right">
                                        {r.blocked && <Badge tone="red">Opted out</Badge>}
                                        {r.replied && <Badge tone="green">Replied</Badge>}
                                        <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(r.id)}>
                                            Edit
                                        </Button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {data && data.total > data.page_size && (
                        <div className="flex items-center justify-end gap-2 border-t px-4 py-3" style={{ borderColor: "var(--line)" }}>
                            <Button size="sm" variant="ghost" icon={ChevronLeft} disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                                Previous
                            </Button>
                            <span className="text-[12px] text-fg-3">
                                {(page * data.page_size + 1).toLocaleString()}–{Math.min((page + 1) * data.page_size, data.total).toLocaleString()} of {data.total.toLocaleString()}
                            </span>
                            <Button size="sm" variant="ghost" iconRight={ChevronRight} disabled={(page + 1) * data.page_size >= data.total} onClick={() => setPage((p) => p + 1)}>
                                Next
                            </Button>
                        </div>
                    )}
                </div>
            )}

            <EditLead leadId={editing} onClose={() => setEditing(null)} onSaved={load} />

            <Modal
                open={dialog !== null && !importing}
                onClose={() => setDialog(null)}
                title={dialog === "upload" ? "Upload leads" : `Add ${picked.size.toLocaleString()} to a campaign`}
                footer={
                    dialog === "upload" ? (
                        <Button variant="primary" onClick={() => setImporting(true)}>
                            Choose the list
                        </Button>
                    ) : (
                        <Button variant="primary" loading={busy} disabled={!target} onClick={addPicked}>
                            Add
                        </Button>
                    )
                }
            >
                <div className="space-y-3">
                    <Field label={dialog === "upload" ? "Put them straight into a campaign (optional)" : "Campaign"}>
                        <Select value={target} onChange={(e) => setTarget(e.target.value)} options={[...(dialog === "upload" ? [{ value: "", label: "No, just add them to my leads" }] : []), ...options]} placeholder="Choose a campaign" />
                    </Field>
                    {chosen?.status === "active" && <Callout tone="amber">This campaign is running: the people you add will be messaged in its sending hours.</Callout>}
                    {usable.length === 0 && <p className="text-[12.5px] text-fg-3">There are no email or WhatsApp campaigns yet. Make one first, or start an Outreach.</p>}
                </div>
            </Modal>

            <LeadImportModal
                open={importing}
                onOpenChange={(open) => {
                    setImporting(open);
                    if (!open) {
                        setDialog(null);
                        load();
                    }
                }}
                mode="workspace"
                onToast={(type, message) => toast(message, { tone: type })}
                onImported={async (result) => {
                    load();
                    if (!target || !result.leadIds?.length) return;
                    try {
                        await add(result.leadIds, target);
                        load();
                    } catch (e: any) {
                        toast("The leads are saved, but couldn't be added to the campaign", { description: e.message, tone: "error" });
                    }
                }}
            />
        </Page>
    );
}
