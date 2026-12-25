"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, ClipboardPaste, Download, FileSpreadsheet, Link2, Loader2, UploadCloud, X } from "lucide-react";
import { Badge, Button, Callout, Field, Input, Select, Tabs, Textarea, cx } from "@/components/saas/ui";
import { MAX_CUSTOM_VARIABLES, parseLeadImportFile } from "@/lib/email/lead-importer";
import { LEAD_TARGETS, buildLeadRows, customCount, guessMapping, leadsToSave, remap, tableFromPaste, type LeadMapping, type LeadRowStatus, type LeadTarget } from "@/lib/leads/lead-rows";
import { countryOfTimezone, countryOptions, guessCountry, prettyPhone } from "@/lib/leads/phone";

/**
 * Bring your own data into a WhatsApp campaign without leaving the editor: a file, cells pasted from
 * a sheet, or a Google Sheet link. Shows what each column was read as and every phone number as it
 * will be used, lets a broken number be fixed on the spot, and only then saves the leads.
 */
export type UploadedLeads = { ids: string[]; added: number; updated: number; blocked: number; name: string };
type Table = { headers: string[]; rows: string[][]; name: string };
type Source = "file" | "paste" | "sheet";
type Filter = "all" | LeadRowStatus;

const ACCEPT = ".csv,.tsv,.txt,.xlsx,.xls,.ods,.json";
const BATCH = 500;
const COMMON = ["IN", "US", "GB", "AE", "SA", "SG", "AU", "CA"];
const STATUS: Record<LeadRowStatus, { label: string; tone: "green" | "amber" | "slate" | "red" }> = {
    ready: { label: "Ready", tone: "green" },
    check: { label: "Check", tone: "amber" },
    duplicate: { label: "Repeated", tone: "slate" },
    unusable: { label: "Can't use", tone: "red" },
};
/** One batch, waiting its turn when a big file reaches the server's limit of batches a minute. */
async function saveBatch(leads: unknown[]): Promise<Response> {
    for (let tries = 0; ; tries++) {
        const res = await fetch("/api/email/leads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ leads }) });
        // 409: another import of this workspace is finishing
        if ((res.status !== 429 && res.status !== 409) || tries >= 8) return res;
        const wait = Math.min(60, Math.max(3, Number(res.headers.get("retry-after")) || 10));
        await new Promise((r) => setTimeout(r, wait * 1000));
    }
}
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function LeadUpload({ timezone, joins, onDone, onCancel }: { timezone: string; /** they join the campaign right after saving; otherwise when it is created */ joins: boolean; onDone: (out: UploadedLeads) => void | Promise<void>; onCancel?: () => void }) {
    const [source, setSource] = useState<Source>("file");
    const [table, setTable] = useState<Table | null>(null);
    const [map, setMap] = useState<LeadMapping>({});
    const [names, setNames] = useState<Record<string, string>>({});
    const [country, setCountry] = useState("IN");
    const [fixes, setFixes] = useState<Record<number, string>>({});
    const [filter, setFilter] = useState<Filter>("all");
    const [shown, setShown] = useState(50);
    const [error, setError] = useState<string | null>(null);
    const [reading, setReading] = useState(false);
    const [saving, setSaving] = useState<{ done: number; of: number } | null>(null);
    const [over, setOver] = useState(false);
    const [pasted, setPasted] = useState("");
    const [link, setLink] = useState("");
    const fileInput = useRef<HTMLInputElement>(null);
    const review = useRef<HTMLDivElement>(null);
    const countries = useMemo(() => {
        const all = countryOptions();
        const option = (c: (typeof all)[number]) => ({ value: c.iso, label: `${c.name} (+${c.code})` });
        return [...COMMON.flatMap((iso) => all.filter((c) => c.iso === iso)), ...all.filter((c) => !COMMON.includes(c.iso))].map(option);
    }, []);

    const load = (t: Table) => {
        const first = guessMapping(t.headers, t.rows, { keepExtra: true });
        const phoneAt = t.headers.findIndex((h) => first[h] === "phone");
        const home = guessCountry(phoneAt >= 0 ? t.rows.map((r) => r[phoneAt]) : [], countryOfTimezone(timezone) ?? "IN");
        setTable(t);
        setCountry(home);
        setMap(home === "IN" ? first : guessMapping(t.headers, t.rows, { keepExtra: true, country: home }));
        setNames({});
        setFixes({});
        setFilter("all");
        setShown(50);
        setError(null);
    };
    useEffect(() => {
        if (table) review.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, [table]);

    const readFile = async (file: File | undefined) => {
        if (!file) return;
        setReading(true);
        setError(null);
        try {
            const parsed = await parseLeadImportFile({ buffer: await file.arrayBuffer(), filename: file.name, mimeType: file.type });
            load({ headers: parsed.headers, rows: parsed.rows, name: parsed.sheet ? `${file.name} · ${parsed.sheet}` : file.name });
        } catch (e: any) {
            setError(e?.message || "That file couldn't be read.");
        } finally {
            setReading(false);
        }
    };
    const readPaste = (text: string) => {
        const t = tableFromPaste(text);
        if (!t.rows.length) return setError("Paste at least one phone number, or a few rows from your sheet.");
        load({ ...t, name: "Pasted list" });
    };
    const readSheet = async () => {
        setReading(true);
        setError(null);
        try {
            const res = await fetch("/api/email/leads/import-sheet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: link.trim() }) });
            const j = await res.json().catch(() => ({}));
            if (!res.ok || !j.success) throw new Error(j.error || "That sheet couldn't be opened.");
            load({ headers: j.headers, rows: j.rows, name: "Google Sheet" });
        } catch (e: any) {
            setError(e?.message || "That sheet couldn't be opened.");
        } finally {
            setReading(false);
        }
    };

    const result = useMemo(() => (table ? buildLeadRows({ headers: table.headers, rows: table.rows, map, names, country, need: "phone", fixes }) : null), [table, map, names, country, fixes]);
    // a fixed row stays in view while its number is still being typed
    const rows = useMemo(() => (result ? result.rows.filter((r) => filter === "all" || r.status === filter || (filter === "unusable" && r.index in fixes)) : []), [result, filter, fixes]);
    const used = customCount(map);
    const usable = result?.leads.length ?? 0;
    const hasPhone = Object.values(map).includes("phone") || Object.values(map).includes("phone_2");

    const downloadUnusable = () => {
        if (!table || !result) return;
        const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
        const lines = [[...table.headers, "Problem"], ...result.rows.filter((r) => r.status === "unusable").map((r) => [...table.rows[r.index], r.note ?? ""])];
        const url = URL.createObjectURL(new Blob([`\ufeff${lines.map((l) => l.map(cell).join(",")).join("\r\n")}`], { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = "leads-to-fix.csv";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    const save = async () => {
        if (!table || !result || !usable) return;
        setError(null);
        const ids: string[] = [];
        let added = 0;
        let updated = 0;
        let blocked = 0;
        const leads = leadsToSave(result);
        setSaving({ done: 0, of: usable });
        try {
            for (let i = 0; i < usable; i += BATCH) {
                const res = await saveBatch(leads.slice(i, i + BATCH));
                const j = await res.json().catch(() => ({}));
                if (!res.ok || !j.success) throw new Error(j.error || `The leads couldn't be saved (HTTP ${res.status}).`);
                ids.push(...(j.leadIds ?? []));
                added += j.imported ?? 0;
                updated += j.duplicates ?? 0;
                blocked += j.blocked_dnc ?? 0;
                setSaving({ done: Math.min(usable, i + BATCH), of: usable });
            }
            // the columns keep the names the person knows them by
            const labels = Object.fromEntries(Object.entries(result.keys).map(([h, key]) => [key, (names[h] || h).replace(/[<>]/g, "").trim().slice(0, 40)]).filter(([key, label]) => label && label !== key));
            if (Object.keys(labels).length) {
                await fetch("/api/whatsapp/lead-fields", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ labels }) }).catch(() => undefined);
            }
            await onDone({ ids: [...new Set(ids)], added, updated, blocked, name: table.name });
        } catch (e: any) {
            const some = ids.length ? ` ${plural(ids.length, "lead")} from this file ${ids.length === 1 ? "is" : "are"} already saved, so trying again won't add them twice.` : "";
            setError(`${e?.message || "The leads couldn't be saved."}${some}`);
        } finally {
            setSaving(null);
        }
    };

    if (!table || !result)
        return (
            <div className="space-y-4">
                <Tabs
                    value={source}
                    onChange={(s) => (setSource(s as Source), setError(null))}
                    tabs={[
                        { value: "file", label: "Upload a file", icon: FileSpreadsheet },
                        { value: "paste", label: "Paste", icon: ClipboardPaste },
                        { value: "sheet", label: "Google Sheet", icon: Link2 },
                    ]}
                />
                {source === "file" && (
                    <button
                        type="button"
                        disabled={reading}
                        onClick={() => fileInput.current?.click()}
                        onDragOver={(e) => (e.preventDefault(), setOver(true))}
                        onDragLeave={() => setOver(false)}
                        onDrop={(e) => {
                            e.preventDefault();
                            setOver(false);
                            void readFile(e.dataTransfer.files?.[0]);
                        }}
                        className={cx("block w-full rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors", over ? "bg-tint/[0.06]" : "hover:bg-tint/[0.03]")}
                        style={{ borderColor: over ? "#10B981" : "var(--line-strong)" }}
                    >
                        <span className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-xl text-fg-2" style={{ background: "var(--line)" }}>
                            {reading ? <Loader2 size={18} className="animate-spin" /> : <UploadCloud size={18} />}
                        </span>
                        <span className="block text-[13.5px] font-semibold text-fg">{reading ? "Reading your file…" : over ? "Drop it here" : "Drop your sheet here, or click to choose"}</span>
                        <span className="mt-1 block text-[12px] text-fg-3">Excel, CSV, ODS or JSON up to 15 MB. Any column names, any phone format.</span>
                    </button>
                )}
                <input ref={fileInput} type="file" accept={ACCEPT} className="hidden" onChange={(e) => (void readFile(e.target.files?.[0]), (e.target.value = ""))} />
                {source === "paste" && (
                    <div className="space-y-2">
                        <Textarea
                            rows={6}
                            value={pasted}
                            onChange={(e) => setPasted(e.target.value)}
                            placeholder={"Paste rows from Excel or Sheets, or a list like:\n+91 98765 43210, Priya Nair, Acme\n98765 43211, Ravi Kumar, Northline"}
                            aria-label="Paste your leads"
                        />
                        <Button variant="primary" disabled={!pasted.trim()} onClick={() => readPaste(pasted)}>
                            Read the list
                        </Button>
                    </div>
                )}
                {source === "sheet" && (
                    <Field label="Link to the sheet" hint="Set the sheet to Anyone with the link (Viewer) first.">
                        <div className="flex flex-col gap-2 sm:flex-row">
                            <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" />
                            <Button variant="primary" loading={reading} disabled={!link.trim()} onClick={readSheet}>
                                Load
                            </Button>
                        </div>
                    </Field>
                )}
                {error && <Callout tone="red" title="Couldn't read it">{error}</Callout>}
                {onCancel && (
                    <Button variant="ghost" size="sm" onClick={onCancel}>
                        Cancel
                    </Button>
                )}
            </div>
        );

    const tiles: { key: Filter; label: string; n: number }[] = [
        { key: "all", label: "Rows", n: result.rows.length },
        { key: "ready", label: "Ready", n: result.counts.ready },
        { key: "check", label: "Worth a look", n: result.counts.check },
        { key: "duplicate", label: "Repeated", n: result.counts.duplicate },
        { key: "unusable", label: "Can't use", n: result.counts.unusable },
    ];
    return (
        <div ref={review} className="space-y-5">
            <div className="glass-inset flex items-center justify-between gap-3 rounded-xl px-3 py-2.5">
                <p className="flex min-w-0 items-center gap-2 text-[13px] text-fg">
                    <FileSpreadsheet size={15} className="shrink-0 text-fg-3" />
                    <span className="truncate font-medium">{table.name}</span>
                    <span className="shrink-0 text-[12px] text-fg-3">{plural(result.rows.length, "row")}</span>
                </p>
                <Button size="sm" variant="ghost" icon={X} disabled={!!saving} onClick={() => setTable(null)}>
                    Use another
                </Button>
            </div>

            {/* columns */}
            <div>
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-[13px] font-semibold text-fg">What each column is</p>
                    <p className={cx("text-[12px]", used >= MAX_CUSTOM_VARIABLES ? "text-warning" : "text-fg-3")}>
                        {used} of {MAX_CUSTOM_VARIABLES} custom columns
                    </p>
                </div>
                <div className="max-h-[340px] divide-y overflow-y-auto rounded-xl border" style={{ borderColor: "var(--line)" }}>
                    {table.headers.map((h, i) => {
                        const target = map[h] ?? "skip";
                        const samples = [...new Set(table.rows.map((r) => r[i]).filter(Boolean))].slice(0, 3);
                        const takesSlot = (t: LeadTarget) => ["custom", "phone_2", "phone_3"].includes(t);
                        const full = used >= MAX_CUSTOM_VARIABLES && !takesSlot(target);
                        return (
                            <div key={h} className={cx("grid gap-2 px-3 py-2.5 transition-opacity sm:grid-cols-[minmax(0,1fr)_200px] sm:items-center", target === "skip" && "opacity-60")} style={{ borderColor: "var(--line)" }}>
                                <div className="min-w-0">
                                    <p className="truncate text-[13px] font-medium text-fg">{h}</p>
                                    <p className="truncate text-[12px] text-fg-3">{samples.length ? samples.join(" · ") : "Empty"}</p>
                                </div>
                                <div className="space-y-1.5">
                                    <Select value={target} disabled={!!saving} onChange={(e) => setMap((m) => remap(m, h, e.target.value as LeadTarget))} options={LEAD_TARGETS.filter((t) => !full || !takesSlot(t.value))} aria-label={`What ${h} is`} />
                                    {target === "custom" && <Input value={names[h] ?? ""} maxLength={40} placeholder={`Name: ${h}`} disabled={!!saving} onChange={(e) => setNames((n) => ({ ...n, [h]: e.target.value }))} aria-label={`Name for ${h}`} />}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* numbers */}
            <Field label="Numbers without a country code are from" hint="A row with its own country or country code uses that instead.">
                <Select className="sm:!w-[280px]" value={country} disabled={!!saving} onChange={(e) => setCountry(e.target.value)} options={countries} aria-label="Default country" />
            </Field>

            {!hasPhone ? (
                <Callout tone="amber" title="Which column has the phone numbers?">Set one column to Phone above. WhatsApp needs a number for every lead.</Callout>
            ) : (
                <div className="space-y-3">
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show rows">
                        {tiles
                            .filter((t) => t.key === "all" || t.n > 0)
                            .map((t) => (
                                <Button key={t.key} size="sm" variant={filter === t.key ? "primary" : "ghost"} aria-pressed={filter === t.key} onClick={() => (setFilter(t.key), setShown(50))}>
                                    {t.label} ({t.n.toLocaleString()})
                                </Button>
                            ))}
                        {result.counts.unusable > 0 && (
                            <Button size="sm" variant="ghost" icon={Download} onClick={downloadUnusable}>
                                Download the ones to fix
                            </Button>
                        )}
                    </div>
                    <div className="max-h-[380px] overflow-auto rounded-xl border" style={{ borderColor: "var(--line)" }}>
                        <table className="w-full min-w-[560px] text-left text-[12.5px]">
                            <thead className="sticky top-0 z-[1]" style={{ background: "rgb(var(--surface))" }}>
                                <tr className="text-[11.5px] text-fg-3">
                                    <th className="px-3 py-2 font-medium">Row</th>
                                    <th className="px-3 py-2 font-medium">Name</th>
                                    <th className="px-3 py-2 font-medium">In your data</th>
                                    <th className="px-3 py-2 font-medium">WhatsApp number</th>
                                    <th className="px-3 py-2 font-medium">Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.slice(0, shown).map((r) => (
                                    <tr key={r.index} className="border-t align-top" style={{ borderColor: "var(--line)" }}>
                                        <td className="px-3 py-2 tabular-nums text-fg-3">{r.index + 1}</td>
                                        <td className="max-w-[160px] truncate px-3 py-2 text-fg">{[r.lead.first_name, r.lead.last_name].filter(Boolean).join(" ") || <span className="text-fg-3">No name</span>}</td>
                                        <td className="px-3 py-2">
                                            {r.status === "unusable" || r.index in fixes ? (
                                                <Input className="!h-8 !w-[170px] !text-[12.5px]" value={fixes[r.index] ?? r.rawPhone} placeholder="Type the number" disabled={!!saving} onChange={(e) => setFixes((f) => ({ ...f, [r.index]: e.target.value }))} aria-label={`Fix the number in row ${r.index + 1}`} />
                                            ) : (
                                                <span className="break-all text-fg-3">{r.rawPhone || "Empty"}</span>
                                            )}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-fg">{r.lead.phone ? prettyPhone(r.lead.phone) : r.phone?.ok ? prettyPhone(r.phone.e164) : <span className="text-fg-3">None</span>}</td>
                                        <td className="px-3 py-2">
                                            <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                                            {r.note && <p className="mt-1 max-w-[240px] text-[11.5px] text-fg-3">{r.note}</p>}
                                        </td>
                                    </tr>
                                ))}
                                {rows.length === 0 && (
                                    <tr>
                                        <td colSpan={5} className="px-3 py-6 text-center text-fg-3">
                                            Nothing here.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                        {rows.length > shown && (
                            <div className="p-2 text-center">
                                <Button size="sm" variant="ghost" onClick={() => setShown((n) => n + 200)}>
                                    Show more ({(rows.length - shown).toLocaleString()} left)
                                </Button>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {error && <Callout tone="red" icon={AlertCircle} title="Not everything was saved">{error}</Callout>}
            {saving && (
                <div role="status" aria-live="polite">
                    <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: "var(--line)" }}>
                        <div className="h-full rounded-full transition-all duration-300" style={{ width: `${Math.max(4, Math.round((saving.done / saving.of) * 100))}%`, background: "#10B981" }} />
                    </div>
                    <p className="mt-1 text-[12px] text-fg-3">
                        Saving {saving.done.toLocaleString()} of {plural(saving.of, "lead")}…
                    </p>
                </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" icon={CheckCircle2} loading={!!saving} disabled={!!saving || !usable || !hasPhone} onClick={save}>
                    {usable && hasPhone ? (joins ? `Add ${plural(usable, "lead")} to the campaign` : `Use ${plural(usable, "lead")}`) : "No leads to add yet"}
                </Button>
                {onCancel && (
                    <Button variant="ghost" disabled={!!saving} onClick={onCancel}>
                        Cancel
                    </Button>
                )}
                {result.counts.unusable > 0 && hasPhone && <p className="text-[12px] text-fg-3">{plural(result.counts.unusable, "row")} without a usable number {result.counts.unusable === 1 ? "is" : "are"} left out.</p>}
            </div>
        </div>
    );
}
