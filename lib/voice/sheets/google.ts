/**
 * Google Sheets access for the voice campaigns, through ONE ScalePods service account.
 * A customer shares a single sheet with the service account's e-mail (Editor); we can only ever see the
 * sheets that were shared that way. No customer password or token is stored anywhere.
 *
 * Env: GOOGLE_SHEETS_CLIENT_EMAIL, GOOGLE_SHEETS_PRIVATE_KEY (from the service account's JSON key;
 * the key may hold real line breaks or the literal \n that Vercel / .env files use).
 * No SDK: a signed JWT is exchanged for a token and the REST API is called directly.
 *
 * Service accounts have no Drive storage of their own, so ready-made sheets are created in one of two ways
 * (set one): GOOGLE_SHEETS_DRIVE_ID = a Shared Drive the service account is a Content manager of, or
 * GOOGLE_SHEETS_OWNER = a Google Workspace user to act as (domain-wide delegation, scope drive.file).
 */
import crypto from "crypto";
import { HttpError } from "@/lib/platform/api";

const SCOPE = "https://www.googleapis.com/auth/spreadsheets";
/** only files this service account created (used to share the ready-made sheets) */
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
/** moving a sheet to the trash (the service account only ever sees what was shared with it) */
const DRIVE_FULL_SCOPE = "https://www.googleapis.com/auth/drive";
const API = "https://sheets.googleapis.com/v4/spreadsheets";
const DRIVE = "https://www.googleapis.com/drive/v3/files";

/** the fake number in the example row of every ready-made sheet */
export const EXAMPLE_PHONE_DIGITS = "14155550123";
export const serviceEmail = () => (process.env.GOOGLE_SHEETS_CLIENT_EMAIL || "").trim();
/** the Shared Drive id; a pasted drive.google.com/drive/folders/<id> link works too */
const sharedDriveId = () => {
    const v = (process.env.GOOGLE_SHEETS_DRIVE_ID || "").trim().replace(/^["']|["']$/g, "");
    return v.match(/\/folders\/([A-Za-z0-9_-]+)/)?.[1] ?? v;
};
const ownerUser = () => (process.env.GOOGLE_SHEETS_OWNER || "").trim();
export const canCreateSheets = () => !!(sharedDriveId() || ownerUser());
const privateKey = () =>
    (process.env.GOOGLE_SHEETS_PRIVATE_KEY || "")
        .trim()
        .replace(/^["']|["']$/g, "")
        .replace(/\\n/g, "\n");
export const sheetsConfigured = () => !!serviceEmail() && privateKey().includes("BEGIN PRIVATE KEY");

const b64 = (v: string | Buffer) => Buffer.from(v).toString("base64url");

const cached = new Map<string, { value: string; exp: number }>();
async function accessToken(scope = SCOPE, sub = ""): Promise<string> {
    if (!sheetsConfigured()) throw new HttpError(503, "Google Sheets is not set up on this server yet.");
    const ck = `${scope}|${sub}`;
    const hit = cached.get(ck);
    if (hit && hit.exp > Date.now() + 60_000) return hit.value;
    const iat = Math.floor(Date.now() / 1000);
    const claims = { iss: serviceEmail(), ...(sub ? { sub } : {}), scope, aud: "https://oauth2.googleapis.com/token", iat, exp: iat + 3600 };
    const unsigned = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64(JSON.stringify(claims))}`;
    let signature: string;
    try {
        signature = crypto.createSign("RSA-SHA256").update(unsigned).sign(privateKey()).toString("base64url");
    } catch {
        throw new HttpError(503, "The Google Sheets key on this server is not valid. Re-paste GOOGLE_SHEETS_PRIVATE_KEY.");
    }
    const r = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
        signal: AbortSignal.timeout(15_000),
    });
    const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
    if (!r.ok || !j.access_token) throw new HttpError(503, sub ? `Google would not let ScalePods act as ${sub} (${j.error_description || r.status}). Allow the service account under Workspace admin → Domain-wide delegation with the scope ${DRIVE_SCOPE}.` : `Google rejected the service account (${j.error_description || r.status}).`);
    cached.set(ck, { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 });
    return j.access_token;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One Sheets API call. Retries Google's "slow down" answers; turns the others into plain messages. */
async function call<T = any>(path: string, init: { method?: string; body?: unknown; drive?: boolean; sub?: string; raw?: boolean; scope?: string } = {}): Promise<T> {
    for (let attempt = 0; ; attempt++) {
        const r = await fetch(`${init.drive ? DRIVE : API}${path}`, {
            method: init.method || "GET",
            headers: { Authorization: `Bearer ${await accessToken(init.scope ?? (init.drive ? DRIVE_SCOPE : SCOPE), init.sub)}`, ...(init.body ? { "content-type": "application/json" } : {}) },
            body: init.body ? JSON.stringify(init.body) : undefined,
            signal: AbortSignal.timeout(30_000),
        });
        if (r.ok) return (await r.json().catch(() => ({}))) as T;
        if ((r.status === 429 || r.status >= 500) && attempt < 3) {
            await sleep(800 * 2 ** attempt + Math.random() * 400);
            continue;
        }
        const j = (await r.json().catch(() => ({}))) as { error?: { message?: string } };
        const msg = j.error?.message || "";
        if (r.status === 401) cached.clear();
        if (init.raw) {
            if (/has not been used|is disabled|accessNotConfigured/i.test(msg)) throw new HttpError(503, "The Google Drive API is not enabled for ScalePods' Google project yet.");
            if (/storage quota/i.test(msg)) throw new HttpError(503, "The service account has no storage. Set GOOGLE_SHEETS_DRIVE_ID (a Shared Drive) or GOOGLE_SHEETS_OWNER (a Workspace user) on the server.");
            if (/unauthorized_client|not authorized|delegation/i.test(msg)) throw new HttpError(503, "Google has not allowed ScalePods to act as the sheet owner. Add the service account in Workspace admin → Domain-wide delegation.");
            throw new HttpError(502, `Google Drive: ${msg || r.status}`);
        }
        if (/has not been used|is disabled|accessNotConfigured/i.test(msg)) {
            throw new HttpError(503, `The Google ${/drive/i.test(msg) ? "Drive" : "Sheets"} API is not enabled for ScalePods' Google project yet.`);
        }
        if (init.drive && r.status >= 400 && r.status < 500) {
            throw new HttpError(400, "Google would not share the sheet with that address. Use the e-mail of your Google account (Gmail or Google Workspace).");
        }
        if (!init.drive && r.status === 403 && init.method === "POST" && path === "") {
            throw new HttpError(503, "Google would not let ScalePods create the sheet. Check that the Google Drive API is enabled for its Google project.");
        }
        if (r.status === 403 || r.status === 404) {
            throw new HttpError(404, `ScalePods can't open this sheet. Share it with ${serviceEmail()} as Editor and check the link.`);
        }
        if (/not supported for this document/i.test(msg)) throw new HttpError(400, "That file is an Excel file stored in Drive, not a Google Sheet. Open it and use File → Save as Google Sheets, then use the new link.");
        if (r.status === 429) throw new HttpError(429, "Google is busy right now. Try again in a minute.");
        if (r.status === 400 && /Unable to parse range|Range .* exceeds/i.test(msg)) throw new HttpError(400, "That tab or range does not exist in the sheet.");
        throw new HttpError(502, `Google Sheets: ${msg || r.status}`);
    }
}

/** docs.google.com/spreadsheets/d/<id>/edit#gid=<tab>  →  { id, gid } */
export function parseSheetUrl(raw: string): { id: string; gid: number | null } {
    let u: URL;
    try {
        u = new URL(String(raw || "").trim());
    } catch {
        throw new HttpError(400, "Paste the full link of your Google Sheet (docs.google.com/spreadsheets/…).");
    }
    const m = u.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/);
    if (u.protocol !== "https:" || u.hostname !== "docs.google.com" || !m) throw new HttpError(400, "Paste the full link of your Google Sheet (docs.google.com/spreadsheets/…).");
    const g = (u.hash.match(/gid=(\d+)/) || u.search.match(/gid=(\d+)/))?.[1];
    return { id: m[1], gid: g != null ? Number(g) : null };
}

export type TabInfo = { sheetId: number; title: string; index: number };
export async function getMeta(id: string): Promise<{ title: string; tabs: TabInfo[] }> {
    const m = await call<any>(`/${id}?fields=properties.title,sheets.properties(sheetId,title,index)`);
    return { title: m.properties?.title || "Google Sheet", tabs: (m.sheets ?? []).map((s: any) => ({ sheetId: s.properties.sheetId, title: s.properties.title, index: s.properties.index })) };
}

const q = (tab: string) => `'${tab.replace(/'/g, "''")}'`;
export const colLetter = (i: number) => {
    let s = "";
    for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
};

export async function getValues(id: string, range: string): Promise<string[][]> {
    const r = await call<{ values?: unknown[][] }>(`/${id}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS`);
    return (r.values ?? []).map((row) => row.map((c) => String(c ?? "")));
}

export const tabRange = (tab: string, a1: string) => `${q(tab)}!${a1}`;

/** Writes cells exactly as given (RAW: nothing is turned into a formula or a date). */
export async function updateCells(id: string, data: { range: string; values: string[][] }[]) {
    for (let i = 0; i < data.length; i += 400) {
        await call(`/${id}/values:batchUpdate`, { method: "POST", body: { valueInputOption: "RAW", data: data.slice(i, i + 400) } });
    }
}

export async function appendRows(id: string, tab: string, rows: string[][]) {
    for (let i = 0; i < rows.length; i += 400) {
        await call(`/${id}/values/${encodeURIComponent(tabRange(tab, "A1"))}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { method: "POST", body: { values: rows.slice(i, i + 400) } });
    }
}

/** Adds a tab (or returns the existing one with that name). */
export async function ensureTab(id: string, title: string): Promise<number> {
    const meta = await getMeta(id);
    const have = meta.tabs.find((t) => t.title === title);
    if (have) return have.sheetId;
    const r = await call<any>(`/${id}:batchUpdate`, { method: "POST", body: { requests: [{ addSheet: { properties: { title } } }] } });
    return r.replies?.[0]?.addSheet?.properties?.sheetId;
}

export async function deleteTab(id: string, sheetId: number) {
    await call(`/${id}:batchUpdate`, { method: "POST", body: { requests: [{ deleteSheet: { sheetId } }] } });
}

/** Runs sheet jobs for the same spreadsheet one after another (no two writers racing for the same row). */
const chains = new Map<string, Promise<unknown>>();
export function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const next = (chains.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
    chains.set(key, next);
    next.finally(() => chains.get(key) === next && chains.delete(key)).catch(() => undefined);
    return next;
}

/**
 * A ready-made lead sheet for a campaign: a "Leads" tab with fixed columns (lead details, the agent's own
 * variables, then the result columns ScalePods fills in) and a short "How to use" tab. Created in ScalePods' own Drive, so nothing from the customer's Drive is involved; they get Editor access by e-mail.
 */
export async function createLeadSheet(opts: { title: string; leadHeaders: string[]; resultHeaders: string[] }): Promise<{ id: string; url: string; tab: string }> {
    const tab = "Leads";
    if (!canCreateSheets()) {
        throw new HttpError(503, "Ready-made sheets are not switched on for this server yet (Google service accounts have no storage). Use your own sheet for now.");
    }
    // a Drive file in the Shared Drive, or in the owner's Drive; the Sheets API then fills it in
    const delegated = !sharedDriveId();
    const file = await call<{ id: string }>("?supportsAllDrives=true&fields=id", {
        method: "POST",
        drive: true,
        raw: true,
        sub: delegated ? ownerUser() : undefined,
        body: { name: opts.title, mimeType: "application/vnd.google-apps.spreadsheet", ...(delegated ? {} : { parents: [sharedDriveId()] }) },
    });
    const id = file.id;
    if (delegated) {
        // the service account needs Editor access to write the results later
        await call(`/${id}/permissions?sendNotificationEmail=false&supportsAllDrives=true`, { method: "POST", drive: true, raw: true, sub: ownerUser(), body: { type: "user", role: "writer", emailAddress: serviceEmail() } });
        await sleep(1200);
    }
    const meta0 = await call<any>(`/${id}?fields=sheets.properties(sheetId,title)`);
    const leadsId = meta0.sheets[0].properties.sheetId as number;
    await call(`/${id}:batchUpdate`, {
        method: "POST",
        body: {
            requests: [
                { updateSheetProperties: { properties: { sheetId: leadsId, title: tab, gridProperties: { frozenRowCount: 1, rowCount: 2000, columnCount: Math.max(12, opts.leadHeaders.length + opts.resultHeaders.length) } }, fields: "title,gridProperties(frozenRowCount,rowCount,columnCount)" } },
                { addSheet: { properties: { title: "How to use" } } },
            ],
        },
    });
    const headers = [...opts.leadHeaders, ...opts.resultHeaders];
    const resultStart = opts.leadHeaders.length;
    // one example row, so it is clear what a lead looks like (never imported: see EXAMPLE_PHONE_DIGITS)
    const example = opts.leadHeaders.map((h) => ({ phone: "+14155550123", "first name": "Example", "last name": "Person", email: "example@example.com", company: "Example Co", "job title": "Delete this row" })[h.trim().toLowerCase()] ?? "");
    await updateCells(id, [
        { range: tabRange(tab, "A1"), values: [headers] },
        { range: tabRange(tab, "A2"), values: [example] },
        {
            range: tabRange("How to use", "A1"),
            values: [
                ["Your ScalePods lead sheet"],
                [""],
                ["1. Add one lead per row in the “Leads” tab. Phone is required: type it with + and the country code, for example +14155550123."],
                ["2. In ScalePods press “Add leads from the sheet” on your campaign to add the new rows as leads."],
                ["   Row 2 is only an example (a fake +1 415 555 0123 number): it is never imported, so overwrite or delete it."],
                ["3. After every call ScalePods fills in the grey columns (status, sentiment, notes, length…) in that lead’s row."],
                ["4. Keep row 1 as it is: ScalePods finds the columns by their names. You can add your own columns to the right and move rows around."],
                ["5. Do not rename or delete this sheet’s “Leads” tab."],
            ],
        },
    ]);
    const grey = { red: 0.9, green: 0.92, blue: 0.95 };
    const blue = { red: 0.85, green: 0.9, blue: 1 };
    await call(`/${id}:batchUpdate`, {
        method: "POST",
        body: {
            requests: [
                // lead columns: blue header; result columns: grey header (filled in by ScalePods)
                { repeatCell: { range: { sheetId: leadsId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: resultStart }, cell: { userEnteredFormat: { backgroundColor: blue, textFormat: { bold: true } } }, fields: "userEnteredFormat(backgroundColor,textFormat)" } },
                { repeatCell: { range: { sheetId: leadsId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: resultStart, endColumnIndex: headers.length }, cell: { userEnteredFormat: { backgroundColor: grey, textFormat: { bold: true } } }, fields: "userEnteredFormat(backgroundColor,textFormat)" } },
                // phone column stays plain text, so +91… is never turned into a number
                { repeatCell: { range: { sheetId: leadsId, startRowIndex: 1, endRowIndex: 2000, startColumnIndex: 0, endColumnIndex: 1 }, cell: { userEnteredFormat: { numberFormat: { type: "TEXT" } } }, fields: "userEnteredFormat.numberFormat" } },
                // the example row looks like an example: grey italic text
                { repeatCell: { range: { sheetId: leadsId, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: resultStart }, cell: { userEnteredFormat: { textFormat: { italic: true, foregroundColor: { red: 0.5, green: 0.5, blue: 0.55 } } } }, fields: "userEnteredFormat.textFormat" } },
                { updateDimensionProperties: { range: { sheetId: leadsId, dimension: "COLUMNS", startIndex: 0, endIndex: headers.length }, properties: { pixelSize: 150 }, fields: "pixelSize" } },
            ],
        },
    });
    return { id, url: `https://docs.google.com/spreadsheets/d/${id}/edit`, tab };
}

/**
 * Moves a ready-made sheet to the trash (Google keeps it there for 30 days). Only for sheets ScalePods created:
 * a customer's own sheet is never touched. Already gone counts as done.
 */
export async function trashSheet(id: string) {
    const delegated = !sharedDriveId() && !!ownerUser();
    try {
        await call(`/${id}?supportsAllDrives=true`, { method: "PATCH", drive: true, raw: true, sub: delegated ? ownerUser() : undefined, scope: delegated ? DRIVE_SCOPE : DRIVE_FULL_SCOPE, body: { trashed: true } });
    } catch (e) {
        if (/not found|404/i.test((e as Error).message)) return;
        throw e;
    }
}

/** Gives a Google account Editor access to a sheet this service account owns. No e-mail is sent (the link is shown in the app). */
export async function shareSheet(id: string, email: string) {
    const delegated = !sharedDriveId() && !!ownerUser();
    await call(`/${id}/permissions?sendNotificationEmail=false&supportsAllDrives=true`, { method: "POST", drive: true, sub: delegated ? ownerUser() : undefined, body: { type: "user", role: "writer", emailAddress: email } });
}
