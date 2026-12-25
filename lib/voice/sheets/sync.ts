/**
 * Writes call results into the customer's Google Sheet (one row per lead, matched by phone number).
 *  - The customer picks which results go in which column; missing columns are added to the right of row 1.
 *  - After each analysed call the lead's row is updated in place (a lead not in the sheet gets a new row).
 *  - The sheet is a copy: if Google is slow or down the call is NOT affected; the problem is shown on the
 *    campaign and "Update sheet with past calls" catches up.
 */
import { db, eq } from "@/lib/supabase/admin";
import { sharedRecordingLink } from "../engine/config";
import { appendRows, colLetter, getValues, serial, tabRange, updateCells } from "./google";

export const SHEET_FIELDS = [
    { key: "status", label: "Lead status", header: "Call status" },
    { key: "sentiment", label: "Sentiment", header: "Sentiment" },
    { key: "notes", label: "AI notes", header: "AI notes" },
    { key: "next_action", label: "Next step", header: "Next step" },
    { key: "interest", label: "Interest score (0–100)", header: "Interest score" },
    { key: "outcome", label: "Call outcome", header: "Call outcome" },
    { key: "duration", label: "Call length (seconds)", header: "Call length (s)" },
    { key: "called_at", label: "Date and time of the call", header: "Last call" },
    { key: "call_no", label: "Call number", header: "Call #" },
    { key: "appointment", label: "Appointment time", header: "Appointment" },
    { key: "recording", label: "Recording link", header: "Recording" },
] as const;
export type SheetField = (typeof SHEET_FIELDS)[number]["key"];
export const FIELD_KEYS: string[] = SHEET_FIELDS.map((f) => f.key);

export type SheetConfig = { id: string; tab: string; phoneColumn: string; columns: Partial<Record<SheetField, string>>; timezone: string };

/** What the sheet needs to know about one lead's latest call. */
export type CallInfo = {
    phone: string;
    status?: string | null;
    sentiment?: string | null;
    note?: string | null;
    next_action?: string | null;
    interest_score?: number | null;
    call_outcome?: string | null;
    duration_seconds?: number | null;
    started_at?: string | null;
    call_no?: number | null;
    appointment_time?: string | null;
    recording_url?: string | null;
};

const norm = (s: string) => s.trim().toLowerCase();
const digits = (s: string) => s.replace(/\D/g, "").replace(/^0+/, "");
/** same number, even if the sheet has no country code (or has one the lead lacks) */
const samePhone = (a: string, b: string) => {
    if (!a || !b) return false;
    if (a === b) return true;
    const [s, l] = a.length < b.length ? [a, b] : [b, a];
    return s.length >= 8 && l.endsWith(s);
};

function when(iso: string | null | undefined, tz: string) {
    if (!iso) return "";
    try {
        return new Date(iso).toLocaleString("sv-SE", { timeZone: tz || "UTC" }).slice(0, 16);
    } catch {
        return String(iso).slice(0, 16).replace("T", " ");
    }
}

function valueFor(field: SheetField, c: CallInfo, tz: string): string {
    switch (field) {
        case "status": return c.status ?? "";
        case "sentiment": return (c.sentiment ?? "").replace(/_/g, " ");
        case "notes": return (c.note ?? "").slice(0, 2000);
        case "next_action": return c.next_action ?? "";
        case "interest": return c.interest_score == null ? "" : String(c.interest_score);
        case "outcome": return (c.call_outcome ?? "").replace(/_/g, " ");
        case "duration": return c.duration_seconds == null ? "" : String(Math.round(Number(c.duration_seconds)));
        case "called_at": return when(c.started_at, tz);
        case "call_no": return c.call_no == null ? "" : String(c.call_no);
        case "appointment": return c.appointment_time ?? "";
        case "recording": return sharedRecordingLink(c.recording_url) ?? "";
    }
}

/** Row 1 of a tab, kept for 5 minutes so each call needs fewer Google requests. */
const headerCache = new Map<string, { at: number; headers: string[] }>();
export async function readHeaders(id: string, tab: string, fresh = false): Promise<string[]> {
    const key = `${id}|${tab}`;
    const hit = headerCache.get(key);
    if (!fresh && hit && Date.now() - hit.at < 5 * 60_000) return hit.headers;
    const headers = (await getValues(id, tabRange(tab, "1:1")))[0] ?? [];
    headerCache.set(key, { at: Date.now(), headers });
    return headers;
}

/** The chosen columns that are not in row 1 yet are added to the right. Returns every header, in order. */
export async function ensureColumns(cfg: SheetConfig): Promise<string[]> {
    return serial(cfg.id, async () => {
        const headers = [...(await readHeaders(cfg.id, cfg.tab, true))];
        const add: string[] = [];
        for (const name of Object.values(cfg.columns)) {
            if (name && ![...headers, ...add].some((h) => norm(h) === norm(name))) add.push(name);
        }
        if (add.length) {
            await updateCells(cfg.id, [{ range: tabRange(cfg.tab, `${colLetter(headers.length)}1`), values: [add] }]);
            headers.push(...add);
            headerCache.set(`${cfg.id}|${cfg.tab}`, { at: Date.now(), headers });
        }
        return headers;
    });
}

/** Writes each lead's latest call (matched by phone) in one go. Leads not found in the sheet are appended. */
export async function writeCalls(cfg: SheetConfig, calls: CallInfo[]): Promise<{ updated: number; added: number }> {
    const fields = (Object.entries(cfg.columns).filter(([, h]) => !!h) as [SheetField, string][]);
    if (!fields.length || !calls.length) return { updated: 0, added: 0 };
    return serial(cfg.id, async () => {
        let headers = await readHeaders(cfg.id, cfg.tab);
        const idx = (name: string) => headers.findIndex((h) => norm(h) === norm(name));
        // header row changed by the customer (a column renamed or removed): look again before giving up
        if (idx(cfg.phoneColumn) < 0 || fields.some(([, h]) => idx(h) < 0)) {
            headers = await readHeaders(cfg.id, cfg.tab, true);
            const missing = fields.filter(([, h]) => idx(h) < 0).map(([, h]) => h);
            if (idx(cfg.phoneColumn) < 0) throw new Error(`The phone column “${cfg.phoneColumn}” is no longer in row 1 of the sheet.`);
            if (missing.length) {
                await updateCells(cfg.id, [{ range: tabRange(cfg.tab, `${colLetter(headers.length)}1`), values: [missing] }]);
                headers = [...headers, ...missing];
                headerCache.set(`${cfg.id}|${cfg.tab}`, { at: Date.now(), headers });
            }
        }
        const pc = idx(cfg.phoneColumn);
        const pl = colLetter(pc);
        const phones = (await getValues(cfg.id, tabRange(cfg.tab, `${pl}2:${pl}`))).map((r) => digits(r[0] ?? ""));

        // the latest call per phone wins
        const byPhone = new Map<string, CallInfo>();
        for (const c of calls) byPhone.set(digits(c.phone), c);

        const cells: { range: string; values: string[][] }[] = [];
        const fresh: string[][] = [];
        let updated = 0;
        for (const [ph, c] of byPhone) {
            const at = phones.findIndex((p) => samePhone(p, ph));
            if (at >= 0) {
                const row = at + 2;
                for (const [f, h] of fields) cells.push({ range: tabRange(cfg.tab, `${colLetter(idx(h))}${row}`), values: [[valueFor(f, c, cfg.timezone)]] });
                updated++;
            } else {
                const row = Array.from({ length: headers.length }, () => "");
                row[pc] = c.phone;
                for (const [f, h] of fields) row[idx(h)] = valueFor(f, c, cfg.timezone);
                fresh.push(row);
            }
        }
        if (cells.length) await updateCells(cfg.id, cells);
        if (fresh.length) await appendRows(cfg.id, cfg.tab, fresh);
        return { updated, added: fresh.length };
    });
}

/** Campaign row → sheet settings (null when the campaign has no sheet or write-back is off). */
export function configOf(c: any): SheetConfig | null {
    if (!c?.sheet_id || !c.sheet_tab || !c.sheet_phone_col) return null;
    return { id: c.sheet_id, tab: c.sheet_tab, phoneColumn: c.sheet_phone_col, columns: c.sheet_columns ?? {}, timezone: c.voice_timezone || c.timezone || "UTC" };
}

const callInfo = (r: any): CallInfo => ({
    phone: r.customer_phone,
    status: r.lead_status,
    sentiment: r.sentiment,
    note: r.note,
    next_action: r.next_action,
    interest_score: r.interest_score,
    call_outcome: r.call_outcome,
    duration_seconds: r.duration_seconds != null ? Number(r.duration_seconds) : null,
    started_at: r.started_at,
    call_no: r.call_no,
    appointment_time: r.appointment_time,
    recording_url: r.recording_url,
});

const note = (campaignId: string, error: string | null) =>
    db
        .update(`campaigns?id=${eq(campaignId)}`, { sheet_error: error, ...(error ? {} : { sheet_synced_at: new Date().toISOString() }) })
        .catch(() => undefined);

/**
 * Called after every analysed call. Never throws: the call is already saved, the sheet is only a copy.
 * The campaign (and so the sheet) always comes from the call's own campaign — never from anything a user typed.
 */
export async function syncCallToSheet(callId: string) {
    try {
        const call = (await db.get<any[]>(`voice_calls?call_id=${eq(callId)}&select=campaign_id,customer_phone,analysis_status,lead_status,sentiment,note,next_action,interest_score,call_outcome,duration_seconds,started_at,call_no,appointment_time,recording_url&limit=1`))[0];
        if (!call?.campaign_id || !call.customer_phone || !["done", "skipped"].includes(call.analysis_status)) return;
        const camp = (await db.get<any[]>(`campaigns?id=${eq(call.campaign_id)}&select=*&limit=1`).catch(() => []))[0];
        if (!camp?.sheet_writeback) return;
        const cfg = configOf(camp);
        if (!cfg) return;
        try {
            await writeCalls(cfg, [callInfo(call)]);
            if (camp.sheet_error) await note(camp.id, null);
            else await db.update(`campaigns?id=${eq(camp.id)}`, { sheet_synced_at: new Date().toISOString() }).catch(() => undefined);
        } catch (e) {
            await note(camp.id, String((e as Error).message || e).slice(0, 300));
        }
    } catch {
        /* the sheet columns may not exist yet (SQL not run): nothing to do */
    }
}

/** "Update sheet with past calls": the latest analysed call of every lead in the campaign. */
export async function backfillSheet(camp: any): Promise<{ updated: number; added: number; leads: number }> {
    const cfg = configOf(camp);
    if (!cfg) return { updated: 0, added: 0, leads: 0 };
    const rows = await db.get<any[]>(
        `voice_calls?campaign_id=${eq(camp.id)}&analysis_status=in.(done,skipped)&customer_phone=not.is.null&order=started_at.asc.nullsfirst&limit=5000&select=customer_phone,lead_status,sentiment,note,next_action,interest_score,call_outcome,duration_seconds,started_at,call_no,appointment_time,recording_url`,
    );
    const r = await writeCalls(cfg, rows.map(callInfo));
    await note(camp.id, null);
    return { ...r, leads: new Set(rows.map((x) => digits(x.customer_phone))).size };
}
