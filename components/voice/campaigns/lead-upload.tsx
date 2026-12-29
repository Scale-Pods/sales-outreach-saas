"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Download, FileSpreadsheet, Upload } from "lucide-react";
import { Badge, Button, Callout, Checkbox, Field, Input, Select, Textarea, toast } from "@/components/saas/ui";
import { ALIASES, normKey, parseCsv } from "@/lib/voice/campaigns/csv";
import { LEAD_VARIABLES, isStandardLeadVar, leadVariables } from "@/lib/voice/agents/agent";
import { SAMPLE_VALUES } from "@/lib/voice/agents/lead-columns";
import { guideDid, guideUndid, useSetupFlags } from "@/lib/voice/setup/guide-bus";

type Result = { added: number; alreadyInCampaign: number; replyTracked: number; invalid: { row: number; reason: string }[]; scheduledCalls: number; missingVariables?: Record<string, number> };

/** Fields a lead can have. Agent variables not in this list become extra (custom) fields. */
const BASE_FIELDS = [
    { key: "phone", label: "Phone (with country code)", required: true },
    { key: "first_name", label: "First name" },
    { key: "last_name", label: "Last name" },
    { key: "name", label: "Full name (split into first + last)" },
    { key: "email", label: "Email" },
    { key: "company", label: "Lead's company" },
    { key: "job_title", label: "Job title" },
];
const SAMPLE: Record<string, string> = { phone: "+14155550123", first_name: "Jane", last_name: "Doe", email: "jane@acme.com", company: "Acme Inc", job_title: "Head of Sales" };

/** Excel shows long numbers as 9.19373E+11 and loses digits. */
const SCIENTIFIC = /^\s*\d+(\.\d+)?e\+?\d+\s*$/i;

const COUNTRIES = [
    ["", "No default (numbers include the country code)"],
    ["1", "United States / Canada (+1)"],
    ["44", "United Kingdom (+44)"],
    ["91", "India (+91)"],
    ["971", "United Arab Emirates (+971)"],
    ["966", "Saudi Arabia (+966)"],
    ["974", "Qatar (+974)"],
    ["61", "Australia (+61)"],
    ["65", "Singapore (+65)"],
    ["49", "Germany (+49)"],
    ["33", "France (+33)"],
    ["34", "Spain (+34)"],
    ["39", "Italy (+39)"],
    ["31", "Netherlands (+31)"],
    ["353", "Ireland (+353)"],
    ["27", "South Africa (+27)"],
    ["234", "Nigeria (+234)"],
    ["254", "Kenya (+254)"],
    ["52", "Mexico (+52)"],
    ["55", "Brazil (+55)"],
    ["60", "Malaysia (+60)"],
    ["63", "Philippines (+63)"],
    ["62", "Indonesia (+62)"],
    ["64", "New Zealand (+64)"],
].map(([value, label]) => ({ value, label }));

/** Reads the first sheet of an .xlsx into CSV text on the server (numbers keep all their digits). */
async function xlsxToCsv(file: File): Promise<string> {
    const fd = new FormData();
    fd.append("file", file);
    const r = await fetch("/api/voice/leads/parse", { method: "POST", body: fd });
    const j = (await r.json().catch(() => ({}))) as { csv?: string; error?: string };
    if (!r.ok) throw new Error(j.error || "Could not read that file. Save it again as .xlsx or .csv and retry.");
    return j.csv ?? "";
}

/**
 * Lead upload for a campaign:
 *  1. download the template made for this campaign's agent (its {{variables}} are columns)
 *  2. upload any CSV — every column is mapped onto a lead field / agent variable (auto-guessed, editable)
 *  3. leads are saved and call_1…call_N scheduled immediately.
 */
export function LeadUpload({ campaignId, onDone, active, assistantId }: { campaignId: string; onDone: (r: Result) => void; active: boolean; assistantId?: string }) {
    const fileRef = useRef<HTMLInputElement>(null);
    const [text, setText] = useState("");
    const [fileName, setFileName] = useState("");
    const [cc, setCc] = useState("");
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);
    const [agent, setAgent] = useState<{ name: string; variables: string[] } | null>(null);
    const [map, setMap] = useState<Record<string, string>>({}); // field -> csv column index ("" = none)
    const [keepExtra, setKeepExtra] = useState(true);

    useEffect(() => {
        if (!assistantId) return;
        fetch("/api/voice/agents")
            .then((r) => r.json())
            .then((d) => {
                const a = (d.agents ?? []).find((x: any) => x.vapi_assistant_id === assistantId);
                if (a) setAgent({ name: a.name, variables: a.variables ?? [] });
            })
            .catch(() => undefined);
    }, [assistantId]);

    // a connected Google Sheet is a second place the leads can come from
    const [sheet, setSheet] = useState<{ title: string; tab: string | null; url: string } | null>(null);
    const [sheetKnown, setSheetKnown] = useState(false); // the answer has arrived (and Google Sheets is available)
    const [sheetBusy, setSheetBusy] = useState(false);
    useEffect(() => {
        fetch(`/api/voice/campaigns/${campaignId}/sheet?light=1`, { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
                setSheet(d?.connected ? { title: d.connected.title, tab: d.connected.tab, url: d.connected.url } : null);
                setSheetKnown(!!d?.configured && !!d?.ready);
            })
            .catch(() => undefined);
    }, [campaignId]);
    const [auto, setAuto] = useState(false);
    const importFromSheet = async () => {
        guideDid("sheet-import");
        setSheetBusy(true);
        try {
            const r = await fetch(`/api/voice/campaigns/${campaignId}/sheet/rows`, { cache: "no-store" });
            const d = (await r.json().catch(() => ({}))) as { csv?: string; rows?: number; error?: string };
            if (!r.ok || !d.csv) throw new Error(d.error || `Could not read the sheet (${r.status})`);
            setText(d.csv);
            setFileName(`Google Sheet: ${sheet?.title ?? ""}`);
            setResult(null);
            setAuto(true); // the sheet's columns are matched by name and the leads are added straight away
        } catch (e) {
            toast("Could not read the Google Sheet", { description: (e as Error).message, tone: "error" });
        } finally {
            setSheetBusy(false);
        }
    };

    const agentVars = leadVariables(agent?.variables ?? []).filter((v) => v !== "call_no");
    const customVars = agentVars.filter((v) => !isStandardLeadVar(v));
    const fields = [...BASE_FIELDS, ...customVars.map((v) => ({ key: v, label: `{{${v}}} (agent variable)`, required: false }))];

    const rows = useMemo(() => (text ? parseCsv(text) : []), [text]);
    const header = rows[0] ?? [];
    const body = rows.slice(1);

    // auto-map when a new file arrives
    useEffect(() => {
        if (!header.length) return;
        const next: Record<string, string> = {};
        const keys = header.map((h) => normKey(h));
        for (const f of fields) {
            let idx = keys.findIndex((k) => k === f.key);
            if (idx < 0) idx = keys.findIndex((k) => ALIASES[k] === f.key);
            if (idx >= 0 && !Object.values(next).includes(String(idx))) next[f.key] = String(idx);
        }
        if (next.name && next.first_name) delete next.name;
        setMap(next);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [text, agent]);

    const mappedIdx = new Set(Object.values(map).filter(Boolean));
    const extraCols = header.map((h, i) => ({ h, i })).filter((x) => !mappedIdx.has(String(x.i)));
    const missingRequired = agentVars.filter((v) => {
        if (v === "name") return !map.name && !map.first_name;
        return !map[v];
    });

    const leads = useMemo(
        () =>
            body.map((r) => {
                const o: Record<string, string> = {};
                for (const [k, idx] of Object.entries(map)) if (idx !== "") o[k] = (r[Number(idx)] ?? "").trim();
                if (o.name) {
                    const [first, ...rest] = o.name.split(/\s+/);
                    o.first_name ||= first;
                    if (rest.length) o.last_name ||= rest.join(" ");
                    delete o.name;
                }
                if (keepExtra) for (const { h, i } of extraCols) if ((r[i] ?? "").trim()) o[normKey(h) || `column_${i + 1}`] ||= r[i].trim();
                for (const k of Object.keys(o)) if (!o[k]) delete o[k];
                return o;
            }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [text, map, keepExtra],
    );

    const onFile = async (f?: File) => {
        if (!f) return;
        if (f.size > 4_000_000) return toast("File too large", { description: "Use a file under 4 MB.", tone: "error" });
        if (/\.xls$/i.test(f.name)) return toast("Old Excel format (.xls)", { description: "In Excel use File → Save As → Excel Workbook (.xlsx), then upload that file.", tone: "error" });
        const isXlsx = /\.xlsx$/i.test(f.name);
        if (!isXlsx && !/\.(csv|txt|tsv)$/i.test(f.name)) return toast("Upload an .xlsx or .csv file", { description: "Excel files (.xlsx) work directly; Google Sheets: File → Download → .xlsx.", tone: "error" });
        setFileName(f.name);
        try {
            const t = isXlsx ? await xlsxToCsv(f) : (await f.text()).replace(/^﻿/, "");
            if (!t.trim()) throw new Error("The file is empty. Put the column names in row 1 and one lead per row.");
            setText(t);
        } catch (e) {
            setFileName("");
            return toast("Could not read that file", { description: (e as Error).message || "Save it again as .xlsx or .csv and retry.", tone: "error" });
        }
        setResult(null);
        guideDid("leads-fill"); // the file is loaded: the guide moves on to matching the columns
    };

    /** Excel template: the phone column is formatted as Text, so +919876543210 stays exactly as typed. */
    const [, patchFlags] = useSetupFlags();
    const [downloading, setDownloading] = useState(false);
    const downloadTemplate = async () => {
        // only what this agent actually uses; without a known agent, the general lead fields
        const wanted = agent ? agentVars.filter((v) => !["phone", "name", "first_name", "last_name"].includes(v)) : ["email", "company", "job_title"];
        const cols = ["phone", "first_name", "last_name", ...wanted];
        setDownloading(true);
        try {
            const r = await fetch("/api/voice/leads/template", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ columns: cols, sample: cols.map((c) => SAMPLE[c] ?? SAMPLE_VALUES[c] ?? `your ${c.replace(/_/g, " ")}`), name: agent?.name ?? "" }),
            });
            if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || `Download failed (${r.status})`);
            const url = URL.createObjectURL(await r.blob());
            const a = document.createElement("a");
            a.href = url;
            a.download = `leads-template${agent ? `-${agent.name.replace(/\W+/g, "-").toLowerCase()}` : ""}.xlsx`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            patchFlags({ leadsTemplateDownloaded: true }); // the setup guide ticks this step
        } catch (e) {
            toast("Could not download the template", { description: (e as Error).message, tone: "error" });
        } finally {
            setDownloading(false);
        }
    };
    const phoneSample = map.phone ? body[0]?.[Number(map.phone)] ?? "" : "";
    const excelBroke = body.some((r) => map.phone && SCIENTIFIC.test(r[Number(map.phone)] ?? ""));

    const upload = async (): Promise<void> => {
        if (!map.phone) return toast("Choose which column has the phone number", { tone: "error" });
        setBusy(true);
        try {
            const res = await fetch(`/api/voice/campaigns/${campaignId}/leads`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ leads, defaultCountryCode: cc }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
            setResult(data);
            onDone(data);
            if (data.added > 0) {
                toast(`${data.added} lead${data.added === 1 ? "" : "s"} added`, {
                    description: [
                        active ? "Calls are scheduled. “Right away” calls start within seconds during calling hours." : "Press Launch to start calling.",
                        data.alreadyInCampaign > 0 ? `${data.alreadyInCampaign} already in this campaign.` : "",
                        data.invalid?.length ? `${data.invalid.length} skipped (see below).` : "",
                    ].filter(Boolean).join(" "),
                });
            } else {
                toast("No new leads added", {
                    tone: "error",
                    description: data.alreadyInCampaign > 0
                        ? `${data.alreadyInCampaign === 1 ? "This lead is" : `All ${data.alreadyInCampaign} leads are`} already in this campaign, so nothing was added. Leads are matched by e-mail, or by phone number when there is no e-mail.`
                        : data.invalid?.length ? `${data.invalid.length} row${data.invalid.length === 1 ? " was" : "s were"} skipped. The reasons are shown below.` : "The file had no new leads.",
                });
            }
            setText("");
            setFileName("");
            guideDid("leads-add"); // leads are in: the guide moves on to launching
        } catch (e) {
            toast("Upload failed", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    // one click from the sheet: once its columns are matched, add the leads without another step
    useEffect(() => {
        if (!auto || !header.length) return;
        // the columns are matched in a moment: wait for the phone column instead of giving up on the first pass
        if (!map.phone) return;
        setAuto(false);
        if (body.length && !busy) void upload();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [auto, map, text]);
    // never leave the one-click mode on (a file chosen later must not be added by surprise)
    useEffect(() => {
        if (!auto) return;
        const t = setTimeout(() => setAuto(false), 6000);
        return () => clearTimeout(t);
    }, [auto]);
    // the "Add leads from the sheet" button in the Google Sheet card
    useEffect(() => {
        // no need to wait for the sheet's details to load (that call can take a few seconds): the server knows the sheet
        const go = () => {
            if (!sheetBusy) void importFromSheet();
        };
        window.addEventListener("sp:import-sheet", go);
        return () => window.removeEventListener("sp:import-sheet", go);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sheet, sheetBusy, campaignId]);

    return (
        <div className="space-y-4">
            <div data-guide="leads-template leads-fill" className="space-y-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-3)" }}>Option A · Excel or CSV file</p>
            <div className="glass-inset flex flex-col gap-3 rounded-xl p-4 md:flex-row md:items-center md:justify-between">
                <div>
                    <p className="text-[13px] font-semibold text-fg">1 · Download the template for {agent ? `“${agent.name}”` : "this campaign"}</p>
                    <p className="mt-0.5 text-[12px]" style={{ color: "var(--text-3)" }}>
                        An Excel file with a column for every variable the agent uses; its phone column keeps numbers exactly as you type them (e.g. +919876543210)
                        {agentVars.length ? `: ${agentVars.map((v) => `{{${v}}}`).join(", ")}` : ""}. Using your own sheet? Fine — you map its columns in step 2.
                    </p>
                </div>
                <Button variant="secondary" icon={Download} loading={downloading} onClick={downloadTemplate}>
                    Download template
                </Button>
            </div>

            <div className="grid gap-4 md:grid-cols-[1fr_220px]">
                <div
                    className="glass-inset flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl px-4 py-6 text-center"
                    style={{ borderStyle: "dashed" }}
                    onClick={() => fileRef.current?.click()}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                        e.preventDefault();
                        onFile(e.dataTransfer.files?.[0]);
                    }}
                >
                    <FileSpreadsheet size={22} style={{ color: "#8B5CF6" }} />
                    <p className="text-[13px] font-semibold text-fg">{fileName || "2 · Drop your Excel (.xlsx) or CSV file here, or click to choose"}</p>
                    <p className="text-[11.5px]" style={{ color: "var(--text-3)" }}>Any column names — you choose what each one means below.</p>
                    <input ref={fileRef} type="file" accept=".xlsx,.csv,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => (onFile(e.target.files?.[0]), (e.target.value = ""))} />
                </div>
                <Field label="Country for numbers without +" hint="Numbers that already start with this code are left as they are.">
                    <Select value={cc} onChange={(e) => setCc(e.target.value)} options={COUNTRIES} />
                </Field>
            </div>
            </div>

            {!text && sheet && (
                <div data-guide="leads-template leads-upload" className="glass-inset flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3">
                    <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-fg">Option B · Use your Google Sheet</p>
                        <p className="truncate text-[12px]" style={{ color: "var(--text-3)" }}>
                            {sheet.title}{sheet.tab ? ` · tab “${sheet.tab}”` : ""}. Step 1: add your leads in the sheet. Step 2: press “Add leads from the sheet”. Leads already added are skipped. Call results are written back to the same sheet.
                        </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <span data-guide="sheet-fill" className="inline-flex rounded-xl">
                            <a href={sheet.url} target="_blank" rel="noreferrer" className="sp-btn sp-btn-ghost" onClick={() => guideDid("sheet-fill")}>
                                Open the sheet
                            </a>
                        </span>
                        <span data-guide="sheet-import" className="inline-flex rounded-xl">
                            <Button variant="secondary" icon={FileSpreadsheet} loading={sheetBusy} onClick={importFromSheet}>
                                Add leads from the sheet
                            </Button>
                        </span>
                    </div>
                </div>
            )}
            {!text && !sheet && sheetKnown && (
                <div data-guide="leads-template leads-upload" className="glass-inset flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3">
                    <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-fg">Option B · Work in a Google Sheet</p>
                        <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
                            We create a ready-made sheet with the right columns and share it with you. Add your leads there, and every call&apos;s result (status, sentiment, notes) shows up in it.
                        </p>
                    </div>
                    <Button variant="secondary" icon={FileSpreadsheet} onClick={() => document.getElementById("sheet-card")?.scrollIntoView({ behavior: "smooth", block: "center" })}>
                        Create my Google Sheet
                    </Button>
                </div>
            )}

            {!text && (
                <Field label="…or paste rows (first line = column names)">
                    <Textarea rows={3} mono value={text} onChange={(e) => (setText(e.target.value), setResult(null))} placeholder={"first_name,phone\nJane,+14155550123"} />
                </Field>
            )}

            {header.length > 0 && (
                <div className="space-y-3" data-guide="leads-add">
                    <p className="text-[13px] font-semibold text-fg">3 · Match your columns ({body.length} rows found)</p>
                    <div className="glass-inset overflow-x-auto rounded-xl">
                        <table className="w-full min-w-[560px] text-left text-[12.5px]">
                            <thead>
                                <tr className="text-[11px] " style={{ color: "var(--text-3)" }}>
                                    <th className="px-3 py-2 font-semibold">Field / variable</th>
                                    <th className="px-3 py-2 font-semibold">Your column</th>
                                    <th className="px-3 py-2 font-semibold">First row</th>
                                </tr>
                            </thead>
                            <tbody>
                                {fields.map((f) => {
                                    const used = agentVars.includes(f.key) || (f.key === "name" && agentVars.includes("first_name"));
                                    return (
                                        <tr key={f.key} className="border-t" style={{ borderColor: "var(--line)" }}>
                                            <td className="px-3 py-2 text-fg">
                                                {f.label} {f.required && <Badge tone="red">required</Badge>} {used && <Badge tone="violet">used by agent</Badge>}
                                            </td>
                                            <td className="px-3 py-2">
                                                <Select
                                                    value={map[f.key] ?? ""}
                                                    onChange={(e) => setMap((m) => ({ ...m, [f.key]: e.target.value }))}
                                                    options={[{ value: "", label: "— not in my file —" }, ...header.map((h, i) => ({ value: String(i), label: h || `Column ${i + 1}` }))]}
                                                />
                                            </td>
                                            <td className="max-w-[220px] truncate px-3 py-2" style={{ color: "var(--text-2)" }}>
                                                {map[f.key] ? body[0]?.[Number(map[f.key])] ?? "" : ""}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    {excelBroke && (
                        <Callout tone="red" icon={AlertTriangle} title="Excel changed your phone numbers">
                            Some numbers look like <b>{phoneSample}</b>. Excel cut off their last digits, so they can&apos;t be called. Download our Excel template (its phone column keeps every digit), paste your numbers with + and the country code, and upload it again.
                        </Callout>
                    )}
                    {extraCols.length > 0 && (
                        <Checkbox
                            checked={keepExtra}
                            onChange={setKeepExtra}
                            label={`Also keep the other ${extraCols.length} column${extraCols.length === 1 ? "" : "s"} as extra variables`}
                            description={extraCols.slice(0, 4).map((x) => x.h).join(", ") + (extraCols.length > 4 ? "…" : "")}
                        />
                    )}
                    {missingRequired.length > 0 && (
                        <Callout tone="amber" icon={AlertTriangle} title="The agent uses variables your file does not map">
                            {missingRequired.map((v) => `{{${v}}}`).join(", ")} will be empty on the call. Map a column above, or edit the agent&apos;s prompt. {LEAD_VARIABLES.length ? "" : ""}
                        </Callout>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <Button variant="ghost" onClick={() => (setText(""), setFileName(""), guideUndid("leads-add", "leads-fill"))}>
                            Choose another file
                        </Button>
                        <Button variant="primary" icon={Upload} iconRight={ArrowRight} loading={busy} disabled={!body.length || !map.phone} onClick={upload}>
                            Add {body.length} lead{body.length === 1 ? "" : "s"}
                        </Button>
                    </div>
                </div>
            )}

            {result && (
                <Callout tone={result.invalid.length ? "amber" : "green"} title={`${result.added} added · ${result.scheduledCalls} calls queued`}>
                    {result.alreadyInCampaign > 0 && <p>{result.alreadyInCampaign} were already in this campaign.</p>}
                    {result.replyTracked > 0 && <p>{result.replyTracked} already had a real conversation before — they are kept but will not be called again.</p>}
                    {result.invalid.length > 0 && (
                        <p>
                            Skipped {result.invalid.length}: {result.invalid.slice(0, 5).map((x) => `row ${x.row} (${x.reason})`).join(", ")}
                            {result.invalid.length > 5 ? "…" : ""}
                        </p>
                    )}
                    {result.missingVariables && Object.keys(result.missingVariables).length > 0 && (
                        <p>
                            Empty agent variables: {Object.entries(result.missingVariables).map(([k, n]) => `{{${k}}} in ${n} lead${n === 1 ? "" : "s"}`).join(", ")}.
                        </p>
                    )}
                </Callout>
            )}
        </div>
    );
}
