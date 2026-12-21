"use client";

import { useMemo, useRef, useState } from "react";
import { FileUp, RotateCcw, Save } from "lucide-react";
import { Button, Card, Input, toast } from "@/components/saas/ui";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loading, Row, Section, Table, api, runAction, useAdminData } from "./kit";
import type { MaqsamRateCard, MaqsamRateRow } from "@/lib/voice/maqsam/rates-shared";

type Draft = { name: string; rows: MaqsamRateRow[]; skipped: string[]; skippedCount: number; currency: "USD" | "AED" };

/** Developer portal: upload the Maqsam price sheet; customers see it in the Maqsam panel and their cost estimates use it. */
export function MaqsamRatesAdmin() {
    const { data, error, loading, reload } = useAdminData<{ card: MaqsamRateCard }>("/api/admin/maqsam-rates");
    const [draft, setDraft] = useState<Draft | null>(null);
    const [busy, setBusy] = useState(false);
    const [q, setQ] = useState("");
    const file = useRef<HTMLInputElement>(null);

    const shown = draft ? draft.rows : (data?.card.rows ?? []);
    const currency = draft?.currency ?? data?.card.currency ?? "USD";
    const filtered = useMemo(() => {
        const s = q.trim().toLowerCase().replace(/^\+/, "");
        return shown.filter((r) => !s || r.country.toLowerCase().includes(s) || r.prefix.startsWith(s));
    }, [shown, q]);

    async function upload(f: File) {
        setBusy(true);
        try {
            const body = new FormData();
            body.append("file", f);
            const r = await fetch("/api/admin/maqsam-rates", { method: "POST", body });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
            setDraft({ name: d.name, rows: d.rows, skipped: d.skipped ?? [], skippedCount: d.skippedCount ?? 0, currency: d.currency === "AED" ? "AED" : "USD" });
            toast(`Read ${d.rows.length} rates from ${d.name}. Check them, then save.`);
        } catch (e) {
            toast("Could not read that file", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
            if (file.current) file.current.value = "";
        }
    }

    async function save() {
        if (!draft) return;
        setBusy(true);
        const ok = await runAction("/api/admin/maqsam-rates", { rows: draft.rows, currency: draft.currency, source: draft.name }, "Rates saved. Customers see them now.", "PUT");
        setBusy(false);
        if (ok) {
            setDraft(null);
            reload();
        }
    }

    async function useBuiltIn() {
        setBusy(true);
        try {
            await api("/api/admin/maqsam-rates", { method: "DELETE" });
            toast("Back to the built-in rate sheet");
            setDraft(null);
            reload();
        } catch (e) {
            toast("Could not switch back", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    }

    if (loading && !data) return <Loading />;
    return (
        <div className="space-y-5">
            <Card title="Maqsam calling rates" description="What Maqsam charges per minute, by dial code. Customers on the Maqsam setup see this table in their Maqsam panel, and their cost estimates use it." icon={FileUp} accent="#60A5FA">
                {error && <p className="mb-3 text-[13px] text-red-500">{error}</p>}
                <div className="flex flex-wrap items-center gap-2">
                    <input ref={file} type="file" hidden accept=".pdf,.json,.xlsx,.xls,.csv,.tsv" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
                    <Button icon={FileUp} loading={busy} onClick={() => file.current?.click()}>
                        Upload a rate sheet
                    </Button>
                    <span className="text-[12px] text-fg-3">PDF, Excel, CSV or JSON. Columns: country, dial code (prefix), rate per minute. A Type column (Outbound or Inbound) is optional.</span>
                </div>
                <p className="mt-3 text-[12.5px] text-fg-3">
                    Live now: {data?.card.rows.length ?? 0} rates in {data?.card.currency}, from {data?.card.source}, saved {data ? new Date(data.card.updatedAt).toLocaleDateString() : ""}.
                </p>
                {draft && (
                    <div className="mt-4 space-y-3 rounded-xl border border-line p-3">
                        <p className="text-[13px] font-medium text-fg">
                            Ready to save: {draft.rows.length} rates from {draft.name}
                            {draft.skippedCount ? `, ${draft.skippedCount} lines skipped` : ""}
                        </p>
                        {draft.skipped.length > 0 && <p className="text-[12px] text-fg-3">Skipped, for example: {draft.skipped.slice(0, 5).join(" | ")}</p>}
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[12.5px] text-fg-2">Rates in</span>
                            <Select value={draft.currency} onValueChange={(v) => setDraft({ ...draft, currency: v === "AED" ? "AED" : "USD" })}>
                                <SelectTrigger className="w-36">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent className="bg-[#141821] text-slate-100 border border-white/[0.08] shadow-2xl">
                                    <SelectItem value="USD">US dollars</SelectItem>
                                    <SelectItem value="AED">UAE dirhams</SelectItem>
                                </SelectContent>
                            </Select>
                            <Button icon={Save} loading={busy} onClick={save}>
                                Save for customers
                            </Button>
                            <Button variant="ghost" onClick={() => setDraft(null)}>
                                Cancel
                            </Button>
                        </div>
                        <p className="text-[12px] text-fg-3">The PDF does not state a currency, so pick the one on Maqsam's contract. This sets how customers see the table and how their costs are worked out.</p>
                    </div>
                )}
                {!draft && (
                    <div className="mt-3">
                        <Button size="sm" variant="ghost" icon={RotateCcw} loading={busy} onClick={useBuiltIn}>
                            Go back to the built-in sheet
                        </Button>
                    </div>
                )}
            </Card>
            <Section title={draft ? "Preview of the uploaded sheet" : "Rates customers see"} action={<Input className="w-64" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a country or dial code" aria-label="Search rates" />}>
                <Table head={["Type", "Country", "Dial code", `Rate (${currency}) per minute`]} min={560} empty="No rates match." pageSize={12} resetKey={q + (draft?.name ?? "")}>
                    {filtered.map((r) => (
                        <Row key={`${r.type}-${r.prefix}`} cells={[r.type, r.country, `+${r.prefix}`, r.rate.toFixed(4)]} />
                    ))}
                </Table>
            </Section>
        </div>
    );
}
