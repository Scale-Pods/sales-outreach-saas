"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, ClipboardPaste, Download, FileSpreadsheet, Link2, Loader2, UploadCloud, X } from "lucide-react";
import { Badge, Button, Callout, Field, Input, Select, Tabs, Textarea, cx, toast } from "@/components/saas/ui";
import { parseLeadImportFile } from "@/lib/email/lead-importer";
import { MAX_IMPORT_FILE_BYTES } from "@/lib/email/file-validator";
import { escapeCsvCell } from "@/lib/email/csv-cell";
import { LeadMappingEditor } from "@/components/whatsapp/lead-mapping";
import { ConsentFields } from "@/components/whatsapp/chat-extras";
import { buildLeadRows, customColumns, guessMapping, leadsToSave, tableFromPaste, type LeadMapping, type LeadRowStatus } from "@/lib/leads/lead-rows";
import { MAX_PASTE_CHARS, WHATSAPP_IMPORT_LIMITS, tooManyColumns, tooManyRows } from "@/lib/leads/limits";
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
const BATCH_BYTES = 2_000_000;
/** Batches of up to 500 leads, fewer when their custom fields are long, so no request is too big for the server. */
function batches<T>(leads: T[]): T[][] {
    const out: T[][] = [[]];
    let size = 0;
    for (const lead of leads) {
        const bytes = JSON.stringify(lead).length * 3;
        if (out[out.length - 1].length >= BATCH || (size + bytes > BATCH_BYTES && out[out.length - 1].length)) {
            out.push([]);
            size = 0;
        }
        out[out.length - 1].push(lead);
        size += bytes;
    }
    return out.filter((b) => b.length);
}
const COMMON = ["IN", "US", "GB", "AE", "SA", "SG", "AU", "CA"];
const STATUS: Record<LeadRowStatus, { label: string; tone: "green" | "amber" | "slate" | "red" }> = {
    ready: { label: "Ready", tone: "green" },
    check: { label: "Check", tone: "amber" },
    duplicate: { label: "Repeated", tone: "slate" },
    unusable: { label: "Can't use", tone: "red" },
};
const DETAILS: [key: string, label: string][] = [
    ["company", "Company"],
    ["job_title", "Job title"],
    ["email", "Email"],
    ["website", "Website"],
    ["city", "City"],
    ["state", "State"],
    ["country", "Country"],
    ["timezone", "Time zone"],
];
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
    // how these people agreed to get messages; left empty, nothing is recorded
    const [consent, setConsent] = useState("");
    const [consentNote, setConsentNote] = useState("");
    const fileInput = useRef<HTMLInputElement>(null);
    const review = useRef<HTMLDivElement>(null);
    const countries = useMemo(() => {
        const all = countryOptions();
        const option = (c: (typeof all)[number]) => ({ value: c.iso, label: `${c.name} (+${c.code})` });
        return [...COMMON.flatMap((iso) => all.filter((c) => c.iso === iso)), ...all.filter((c) => !COMMON.includes(c.iso))].map(option);
    }, []);

    const load = (t: Table) => {
        if (t.rows.length > WHATSAPP_IMPORT_LIMITS.rows) return setError(tooManyRows(WHATSAPP_IMPORT_LIMITS.rows));
        if (t.headers.length > WHATSAPP_IMPORT_LIMITS.columns) return setError(tooManyColumns(WHATSAPP_IMPORT_LIMITS.columns));
        const first = guessMapping(t.headers, t.rows, { whatsapp: true });
        const phoneAt = t.headers.findIndex((h) => first[h] === "phone");
        const home = guessCountry(phoneAt >= 0 ? t.rows.map((r) => r[phoneAt]) : [], countryOfTimezone(timezone) ?? "IN");
        setTable(t);
        setCountry(home);
        setMap(home === "IN" ? first : guessMapping(t.headers, t.rows, { whatsapp: true, country: home }));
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
        // before a byte is read: a huge file would fill the browser's memory
        if (file.size > MAX_IMPORT_FILE_BYTES) return setError(`That file is ${Math.ceil(file.size / 1048576).toLocaleString()} MB, and the limit is ${MAX_IMPORT_FILE_BYTES / 1048576} MB. Split it, or keep only the columns you need.`);
        setReading(true);
        setError(null);
        try {
            const parsed = await parseLeadImportFile({ buffer: await file.arrayBuffer(), filename: file.name, mimeType: file.type, limits: WHATSAPP_IMPORT_LIMITS });
            load({ headers: parsed.headers, rows: parsed.rows, name: parsed.sheet ? `${file.name} · ${parsed.sheet}` : file.name });
        } catch (e: any) {
            setError(e?.message || "That file couldn't be read.");
        } finally {
            setReading(false);
        }
    };
    const readPaste = (text: string) => {
        if (text.length > MAX_PASTE_CHARS) return setError("That's too much to paste at once. Save it as a file and upload that.");
        let t: ReturnType<typeof tableFromPaste>;
        try {
            t = tableFromPaste(text, WHATSAPP_IMPORT_LIMITS);
        } catch (e: any) {
            return setError(e?.message || "That list couldn't be read.");
        }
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
    const custom = useMemo(() => (table ? customColumns(table.headers, map, names) : []), [table, map, names]);
    const has = (t: string) => Object.values(map).includes(t as LeadMapping[string]);
    const usable = result?.leads.length ?? 0;
    const hasPhone = has("phone") || has("phone_2") || has("phone_3");

    /** some lead has a second or third number, from its own column or from a cell with two in it */
    const more = useMemo(() => [result?.rows.some((r) => r.lead.custom_variables?.phone_2) ?? false, result?.rows.some((r) => r.lead.custom_variables?.phone_3) ?? false], [result]);
    const details = DETAILS.filter(([key]) => has(key));

    const downloadUnusable = () => {
        if (!table || !result) return;
        const lines = [[...table.headers, "Problem"], ...result.rows.filter((r) => r.status === "unusable").map((r) => [...table.rows[r.index], r.note ?? ""])];
        const url = URL.createObjectURL(new Blob([`\ufeff${lines.map((l) => l.map(escapeCsvCell).join(",")).join("\r\n")}`], { type: "text/csv;charset=utf-8" }));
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
            let done = 0;
            for (const batch of batches(leads)) {
                const res = await saveBatch(batch);
                const j = await res.json().catch(() => ({}));
                if (!res.ok || !j.success) throw new Error(j.error || `The leads couldn't be saved (HTTP ${res.status}).`);
                ids.push(...(j.leadIds ?? []));
                added += j.imported ?? 0;
                updated += j.duplicates ?? 0;
                blocked += j.blocked_dnc ?? 0;
                done += batch.length;
                setSaving({ done, of: usable });
            }
            // the columns keep the names the person knows them by
            const labels = Object.fromEntries(Object.entries(result.keys).map(([h, key]) => [key, (names[h] || h).replace(/[<>]/g, "").trim().slice(0, 40)]).filter(([key, label]) => label && label !== key));
            if (Object.keys(labels).length) {
                await fetch("/api/whatsapp/lead-fields", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ labels }) }).catch(() => undefined);
            }
            if (consent) {
                const all = [...new Set(ids)];
                for (let i = 0; i < all.length; i += 5000) {
                    const res = await fetch("/api/whatsapp/opt-ins", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lead_ids: all.slice(i, i + 5000), source: consent, note: consentNote.trim() || undefined }) });
                    // the leads are in; the record can still be added when the campaign starts
                    if (!res.ok) {
                        toast("Leads saved, but not how they agreed", { description: (await res.json().catch(() => ({})))?.error || "You can record it when you start the campaign.", tone: "warning" });
                        break;
                    }
                }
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
                        <span className="mt-1 block text-[12px] text-fg-3">Excel, CSV, TSV, ODS or JSON, up to 15 MB and 10,000 rows. Any column names, any phone format.</span>
                    </button>
                )}
                <input ref={fileInput} type="file" accept={ACCEPT} className="hidden" onChange={(e) => (void readFile(e.target.files?.[0]), (e.target.value = ""))} />
                {source === "paste" && (
                    <div className="space-y-2">
                        <Textarea
                            rows={6}
                            value={pasted}
                            maxLength={MAX_PASTE_CHARS + 1}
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
                <p className="text-[14px] font-semibold text-fg">1. Check what goes where</p>
                <p className="mb-3 text-[12.5px] text-fg-3">Only a WhatsApp number is needed, everything else is optional. Nothing is saved until you add the leads.</p>
                <LeadMappingEditor headers={table.headers} rows={table.rows} map={map} names={names} disabled={!!saving} onChange={(m, n) => (setMap(m), setNames(n))} />
            </div>

            {/* numbers */}
            <Field label="Numbers without a country code are from" hint="A row with its own country or country code uses that instead.">
                <Select className="sm:!w-[280px]" value={country} disabled={!!saving} onChange={(e) => setCountry(e.target.value)} options={countries} aria-label="Default country" />
            </Field>

            {!hasPhone ? (
                <Callout tone="amber" title="Which column has the phone numbers?">Pick it for WhatsApp number 1 above. Every lead needs a number.</Callout>
            ) : (
                <div className="space-y-3">
                    <div>
                        <p className="text-[14px] font-semibold text-fg">2. Check your leads</p>
                        <p className="text-[12.5px] text-fg-3">Each row as it will be saved.</p>
                    </div>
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
                        <table className="w-full min-w-[640px] text-left text-[12.5px]">
                            <thead className="sticky top-0 z-[1]" style={{ background: "rgb(var(--surface))" }}>
                                <tr className="whitespace-nowrap text-[11.5px] text-fg-3">
                                    {["Row", "Name", "WhatsApp number 1", ...(more[0] ? ["Number 2"] : []), ...(more[1] ? ["Number 3"] : []), ...details.map(([, label]) => label), ...custom.map((h) => names[h]?.trim() || h), "Status"].map((h, i) => (
                                        <th key={`${h}-${i}`} className="max-w-[180px] truncate px-3 py-2 font-medium">
                                            {h}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {rows.slice(0, shown).map((r) => {
                                    const vars = r.lead.custom_variables ?? {};
                                    return (
                                        <tr key={r.index} className="border-t align-top" style={{ borderColor: "var(--line)" }}>
                                            <td className="px-3 py-2 tabular-nums text-fg-3">{r.index + 1}</td>
                                            <td className="max-w-[160px] truncate px-3 py-2 text-fg">{[r.lead.first_name, r.lead.last_name].filter(Boolean).join(" ") || <span className="text-fg-3">No name</span>}</td>
                                            <td className="px-3 py-2">
                                                {r.status === "unusable" || r.index in fixes ? (
                                                    <Input className="!h-8 !w-[170px] !text-[12.5px]" value={fixes[r.index] ?? r.rawPhone} maxLength={60} placeholder="Type the number" disabled={!!saving} onChange={(e) => setFixes((f) => ({ ...f, [r.index]: e.target.value }))} aria-label={`Fix the number in row ${r.index + 1}`} />
                                                ) : null}
                                                <span className="block whitespace-nowrap tabular-nums text-fg">{r.lead.phone ? prettyPhone(r.lead.phone) : r.phone?.ok ? prettyPhone(r.phone.e164) : ""}</span>
                                                {r.rawPhone && r.lead.phone && r.rawPhone.replace(/[^\d+]/g, "") !== r.lead.phone && !(r.index in fixes) && <span className="block max-w-[180px] truncate text-[11px] text-fg-3">from {r.rawPhone}</span>}
                                            </td>
                                            {more[0] && <td className="whitespace-nowrap px-3 py-2 tabular-nums text-fg-2">{vars.phone_2 ? prettyPhone(vars.phone_2) : ""}</td>}
                                            {more[1] && <td className="whitespace-nowrap px-3 py-2 tabular-nums text-fg-2">{vars.phone_3 ? prettyPhone(vars.phone_3) : ""}</td>}
                                            {details.map(([key]) => (
                                                <td key={key} className="max-w-[160px] truncate px-3 py-2 text-fg-2">
                                                    {String(r.lead[key] ?? "")}
                                                </td>
                                            ))}
                                            {custom.map((h) => (
                                                <td key={h} className="max-w-[180px] truncate px-3 py-2 text-fg-2" title={vars[result.keys[h]]}>
                                                    {vars[result.keys[h]] ?? ""}
                                                </td>
                                            ))}
                                            <td className="px-3 py-2">
                                                <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                                                {r.note && <p className="mt-1 min-w-[160px] max-w-[240px] text-[11.5px] text-fg-3">{r.note}</p>}
                                            </td>
                                        </tr>
                                    );
                                })}
                                {rows.length === 0 && (
                                    <tr>
                                        <td colSpan={20} className="px-3 py-6 text-center text-fg-3">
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
            {usable > 0 && hasPhone && (
                <div className="glass-inset space-y-2 rounded-xl p-3">
                    <ConsentFields source={consent} note={consentNote} onSource={setConsent} onNote={setConsentNote} />
                    <p className="text-[11.5px] text-fg-3">Kept as your record for everyone in this upload. Choose it only if it is true for all of them; you can also add it later.</p>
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
