"use client";

import { useCallback, useEffect, useState } from "react";
import { guideDid } from "@/lib/voice/setup/guide-bus";
import { CheckCircle2, Copy, ExternalLink, RefreshCw, Sheet, Trash2, Unplug, Upload } from "lucide-react";
import { confirmDialog } from "@/components/platform/dialogs";
import { Badge, Button, Callout, Card, Checkbox, Field, Input, Select, toast } from "@/components/saas/ui";

type FieldDef = { key: string; label: string; header: string };
type Conn = {
    managed?: boolean;
    url: string;
    title: string;
    tab: string | null;
    phoneColumn: string | null;
    columns: Record<string, string>;
    writeback: boolean;
    error: string | null;
    syncedAt: string | null;
    tabs?: string[];
    headers?: string[];
    problem?: string;
};
type State = { accountEmail?: string; configured: boolean; serviceEmail: string | null; ready: boolean; fields: FieldDef[]; pending: { title: string } | null; connected: Conn | null };

const api = (id: string, path = "", init?: RequestInit) => fetch(`/api/voice/campaigns/${id}/sheet${path}`, { cache: "no-store", headers: { "Content-Type": "application/json" }, ...init });
const fail = (title: string, e: unknown) => toast(title, { description: (e as Error).message, tone: "error" });

/**
 * Google Sheet for a campaign: leads can be imported from it, and every call's result (status, sentiment,
 * notes, length…) is written back into the lead's row, in the columns the customer chooses.
 * Access is by sharing the sheet with ScalePods' service e-mail; only that one sheet is ever visible to us.
 */
export function SheetSync({ campaignId }: { campaignId: string }) {
    const [st, setSt] = useState<State | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [url, setUrl] = useState("");
    const [code, setCode] = useState("");
    const [email, setEmail] = useState("");
    const [own, setOwn] = useState(false); // "use a sheet I already have"
    // settings being edited
    const [tab, setTab] = useState("");
    const [phone, setPhone] = useState("");
    const [cols, setCols] = useState<Record<string, string>>({});
    const [on, setOn] = useState(false);
    const [headers, setHeaders] = useState<string[]>([]);
    const [dirty, setDirty] = useState(false);

    const load = useCallback(
        async (keepEdits = false) => {
            const r = await api(campaignId);
            const d = (await r.json().catch(() => ({}))) as State & { error?: string };
            if (!r.ok) return fail("Could not load the Google Sheet settings", new Error(d.error || String(r.status)));
            setSt(d);
            setEmail((e) => e || d.accountEmail || "");
            if (d.connected && !keepEdits) {
                setTab(d.connected.tab ?? "");
                setPhone(d.connected.phoneColumn ?? "");
                setCols(d.connected.columns ?? {});
                setOn(d.connected.writeback);
                setHeaders(d.connected.headers ?? []);
                setDirty(false);
            }
        },
        [campaignId],
    );
    useEffect(() => {
        load();
    }, [load]);

    const post = async (key: string, body: unknown, ok?: string) => {
        setBusy(key);
        try {
            const r = await api(campaignId, "", { method: "POST", body: JSON.stringify(body) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || `Failed (${r.status})`);
            if (ok) toast(ok);
            await load();
            return true;
        } catch (e) {
            fail("Google Sheet", e);
            return false;
        } finally {
            setBusy(null);
        }
    };

    const changeTab = async (t: string) => {
        setTab(t);
        setPhone("");
        setCols({});
        setDirty(true);
        const r = await api(campaignId, `?tab=${encodeURIComponent(t)}`);
        const d = (await r.json().catch(() => ({}))) as State;
        setHeaders(d.connected?.headers ?? []);
    };

    const save = async () => {
        setBusy("save");
        try {
            const r = await api(campaignId, "", { method: "PUT", body: JSON.stringify({ tab, phoneColumn: phone, columns: cols, writeback: on }) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || `Failed (${r.status})`);
            toast("Google Sheet settings saved", { description: on ? "New calls now update this sheet." : undefined });
            await load();
        } catch (e) {
            fail("Could not save", e);
        } finally {
            setBusy(null);
        }
    };

    const syncPast = async () => {
        setBusy("sync");
        try {
            const r = await api(campaignId, "/sync", { method: "POST" });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || `Failed (${r.status})`);
            toast("Sheet updated", { description: `${d.updated} lead${d.updated === 1 ? "" : "s"} updated, ${d.added} added.` });
            await load(true);
        } catch (e) {
            fail("Could not update the sheet", e);
        } finally {
            setBusy(null);
        }
    };

    const disconnect = async () => {
        if (!(await confirmDialog({ title: "Disconnect this Google Sheet?", description: "Calls stop updating it. The sheet and what is already in it stay as they are. You can also remove ScalePods from its Share list.", confirmLabel: "Disconnect", danger: true }))) return;
        setBusy("disconnect");
        try {
            await api(campaignId, "", { method: "DELETE" });
            setUrl("");
            setCode("");
            await load();
        } finally {
            setBusy(null);
        }
    };

    const removeSheet = async () => {
        if (!(await confirmDialog({ title: "Delete this Google Sheet?", description: "The sheet is moved to the trash for you and everyone it is shared with (Google keeps it there for 30 days). The leads already added to ScalePods are kept. Calls stop writing results to it.", confirmLabel: "Delete sheet", danger: true }))) return;
        setBusy("delete");
        try {
            const r = await api(campaignId, "?delete=1", { method: "DELETE" });
            const d = (await r.json().catch(() => ({}))) as { error?: string };
            if (!r.ok) throw new Error(d.error || `Could not delete the sheet (${r.status})`);
            setUrl("");
            setCode("");
            toast("Google Sheet deleted", { description: "It is in your Google Drive trash for 30 days." });
            await load();
        } catch (e) {
            fail("Could not delete the sheet", e);
        } finally {
            setBusy(null);
        }
    };

    if (!st) return null;
    const c = st.connected;
    const copy = (t: string) => navigator.clipboard?.writeText(t).then(() => toast("Copied"), () => undefined);

    const head = (
        <div id="sheet-card" data-guide="leads-template leads-upload sheet-results">
        <Card title="Google Sheet" description="Import leads from your sheet and see every call's result in it: status, sentiment, notes and more." icon={Sheet} accent="#10B981">
            {!st.configured ? (
                <Callout tone="amber" title="Not available yet">Google Sheets is being set up on this server. It will appear here shortly.</Callout>
            ) : !st.ready ? (
                <Callout tone="amber" title="One database step is missing">Ask your admin to run <b>20261216_campaign_google_sheet.sql</b> in Supabase.</Callout>
            ) : st.pending ? (
                <div className="space-y-3">
                    <Callout tone="blue" title={`Almost done: confirm “${st.pending.title}”`}>
                        We added a tab called <b>ScalePods connection</b> to your sheet. Open it, copy the code and enter it here. This proves the sheet is yours. The tab is removed afterwards.
                    </Callout>
                    <div className="flex flex-wrap items-end gap-3">
                        <Field label="Code from your sheet" className="w-56">
                            <Input mono value={code} onChange={(e) => setCode(e.target.value)} placeholder="SP-XXXXXX" maxLength={12} />
                        </Field>
                        <Button variant="primary" loading={busy === "verify"} disabled={code.trim().length < 6} onClick={() => post("verify", { action: "verify", code }, "Google Sheet connected")}>
                            Confirm
                        </Button>
                        <Button variant="ghost" onClick={() => post("cancel", { action: "cancel" })}>Cancel</Button>
                    </div>
                </div>
            ) : !c && !own ? (
                <div className="space-y-4">
                    <div className="glass-inset rounded-xl p-4">
                        <p className="text-[13.5px] font-semibold text-fg">Get a ready-made Google Sheet</p>
                        <p className="mt-0.5 text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>
                            We create it for this campaign with the right columns (phone, name, company, your agent&apos;s variables) and give you Editor access. Add leads there, and every call&apos;s status, sentiment, length and notes are filled in for you.
                        </p>
                        <div className="mt-3 flex flex-wrap items-end gap-3">
                            <Field label="Your Google account e-mail" hint="The sheet is shared with this address." className="min-w-[260px] flex-1">
                                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@gmail.com" />
                            </Field>
                            <Button
                                variant="primary"
                                icon={Sheet}
                                loading={busy === "create"}
                                disabled={!email.includes("@")}
                                onClick={async () => {
                                    if (await post("create", { action: "create", email }, "Your Google Sheet is ready")) (setOwn(false), guideDid("leads-upload"));
                                }}
                            >
                                Create my Google Sheet
                            </Button>
                        </div>
                    </div>
                    <button type="button" className="text-[12.5px] font-semibold text-violet2 hover:underline" onClick={() => setOwn(true)}>
                        Or use a sheet I already have
                    </button>
                </div>
            ) : !c ? (
                <div className="space-y-4">
                    <button type="button" className="text-[12.5px] font-semibold text-violet2 hover:underline" onClick={() => setOwn(false)}>
                        ← Get a ready-made sheet instead
                    </button>
                    <ol className="space-y-2 text-[13px]" style={{ color: "var(--text-2)" }}>
                        <li>
                            <b className="text-fg">1.</b> In Google Sheets press <b>Share</b> and add this address as <b>Editor</b>:
                            <span className="mt-1.5 flex flex-wrap items-center gap-2">
                                <code className="glass-inset rounded-lg px-2.5 py-1 text-[12px] text-fg">{st.serviceEmail}</code>
                                <Button size="sm" variant="ghost" icon={Copy} onClick={() => copy(st.serviceEmail || "")}>Copy</Button>
                            </span>
                        </li>
                        <li><b className="text-fg">2.</b> Paste the link of that sheet below. ScalePods only sees this one sheet, nothing else in your Google account.</li>
                    </ol>
                    <div className="flex flex-wrap items-end gap-3">
                        <Field label="Google Sheet link" className="min-w-[280px] flex-1">
                            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" />
                        </Field>
                        <Button variant="primary" icon={Sheet} loading={busy === "connect"} disabled={!url.trim()} onClick={async () => { if (await post("connect", { action: "connect", url })) guideDid("leads-upload"); }}>
                            Connect
                        </Button>
                    </div>
                </div>
            ) : (
                <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-success/40 bg-success/10 p-3.5">
                        <div className="flex min-w-0 items-center gap-2.5">
                            <CheckCircle2 size={18} className="shrink-0 text-success" />
                            <div className="min-w-0">
                                <p className="text-[12px] font-semibold text-success">Your Google Sheet is ready</p>
                                <p className="truncate text-[13.5px] font-semibold text-fg">{c.title}</p>
                                <Badge tone={c.writeback ? "green" : "slate"}>{c.writeback ? "Writing results" : "Import only"}</Badge>
                            </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <a href={c.url} target="_blank" rel="noreferrer" data-guide="sheet-fill" onClick={() => guideDid("sheet-fill")}>
                                <Button size="sm" variant="success" icon={ExternalLink}>Open Google Sheet</Button>
                            </a>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-3">
                        <div className="flex flex-wrap gap-1.5">
                            <Button size="sm" variant="ghost" icon={Unplug} loading={busy === "disconnect"} onClick={disconnect}>Disconnect</Button>
                            {c.managed && <Button size="sm" variant="ghost" icon={Trash2} loading={busy === "delete"} onClick={removeSheet}>Delete sheet</Button>}
                        </div>
                    </div>

                    {c.managed && (
                        <Callout tone="blue" title="Your ready-made sheet">
                            <b>How to use it:</b> 1) Add your leads in the blue columns (row 2 is only an example and is never added). 2) Press “Add leads from the sheet” below. 3) Press Launch. ScalePods then fills in the grey columns after every call.<br /> Keep row 1 as it is: columns are found by their names, and you can add your own columns to the right. The sheet is yours to edit; use File → Make a copy if you want one in your own Drive.
                        </Callout>
                    )}
                    {c.problem && <Callout tone="red" title="Can't reach the sheet">{c.problem}</Callout>}
                    {c.error && !c.problem && (
                        <Callout tone="amber" title="The last update to your sheet failed">
                            {c.error} Calls are not affected. Fix it, then press “Update sheet with past calls”.
                        </Callout>
                    )}

                    <div className="grid gap-3 md:grid-cols-2">
                        <Field label="Tab" hint="The tab with your leads and where results are written.">
                            <Select value={tab} onChange={(e) => changeTab(e.target.value)} options={(c.tabs ?? (tab ? [tab] : [])).map((t) => ({ value: t, label: t }))} />
                        </Field>
                        <Field label="Phone number column" hint="Each lead's row is found by its phone number.">
                            <Select
                                value={phone}
                                onChange={(e) => (setPhone(e.target.value), setDirty(true))}
                                options={[{ value: "", label: "— choose a column —" }, ...headers.map((h) => ({ value: h, label: h }))]}
                            />
                        </Field>
                    </div>

                    <Checkbox
                        checked={on}
                        onChange={(v) => (setOn(v), setDirty(true))}
                        label="Write call results to this sheet"
                        description="After every call the lead's row is updated. A lead that is not in the sheet is added as a new row."
                    />

                    {on && (
                        <div className="glass-inset rounded-xl p-4">
                            <p className="text-[12.5px] font-semibold text-fg">What to write, and in which column</p>
                            <p className="mt-0.5 text-[11.5px]" style={{ color: "var(--text-3)" }}>Pick an existing column, or a new one that ScalePods adds to the right of your headers. Leave a result on “don't write” to skip it.</p>
                            <div className="mt-3 grid gap-2.5 md:grid-cols-2">
                                {st.fields.map((f) => {
                                    const taken = new Set(Object.entries(cols).filter(([k, v]) => k !== f.key && v).map(([, v]) => v.toLowerCase()));
                                    const existing = headers.filter((h) => h.toLowerCase() !== phone.toLowerCase() && !taken.has(h.toLowerCase()));
                                    const cur = cols[f.key] ?? "";
                                    const opts = [
                                        { value: "", label: "— don't write —" },
                                        ...existing.map((h) => ({ value: h, label: h })),
                                        ...(!headers.some((h) => h.toLowerCase() === f.header.toLowerCase()) && !taken.has(f.header.toLowerCase()) ? [{ value: f.header, label: `New column “${f.header}”` }] : []),
                                        ...(cur && ![...existing, f.header].some((h) => h.toLowerCase() === cur.toLowerCase()) ? [{ value: cur, label: cur }] : []),
                                    ];
                                    return (
                                        <Field key={f.key} label={f.label}>
                                            <Select value={cur} onChange={(e) => (setCols((m) => ({ ...m, [f.key]: e.target.value })), setDirty(true))} options={opts} />
                                        </Field>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-[11.5px]" style={{ color: "var(--text-3)" }}>
                            {c.syncedAt ? `Last updated ${new Date(c.syncedAt).toLocaleString()}` : "No call has been written to the sheet yet."}
                        </p>
                        <div className="flex flex-wrap gap-2">
                            <span data-guide="sheet-import" className="inline-flex rounded-xl"><Button variant="secondary" icon={Upload} onClick={() => (guideDid("sheet-import"), window.dispatchEvent(new Event("sp:import-sheet")))}>Add leads from the sheet</Button></span>
                            {c.writeback && !dirty && (
                                <Button variant="ghost" icon={RefreshCw} loading={busy === "sync"} onClick={syncPast}>Update sheet with past calls</Button>
                            )}
                            <Button variant="primary" loading={busy === "save"} disabled={!dirty} onClick={save}>Save sheet settings</Button>
                        </div>
                    </div>
                </div>
            )}
        </Card>
        </div>
    );
    return head;
}
