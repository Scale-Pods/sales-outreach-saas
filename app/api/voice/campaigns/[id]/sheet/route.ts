import crypto from "crypto";
import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { getCampaign } from "@/lib/voice/campaigns/campaigns";
import { createLeadSheet, trashSheet, deleteTab, ensureTab, getMeta, getValues, parseSheetUrl, serviceEmail, shareSheet, sheetsConfigured, tabRange, updateCells } from "@/lib/voice/sheets/google";
import { isStandardLeadVar, leadVariables } from "@/lib/voice/agents/agent";
import { recordUsage } from "@/lib/platform/plan";
import { FIELD_KEYS, SHEET_FIELDS, configOf, ensureColumns, readHeaders } from "@/lib/voice/sheets/sync";

type Ctx = { params: Promise<{ id: string }> };

const VERIFY_TAB = "ScalePods connection";
const MIGRATION = "Run supabase/migrations/shared/20261216_campaign_google_sheet.sql in Supabase first.";
const clear = { sheet_id: null, sheet_url: null, sheet_title: null, sheet_tab: null, sheet_phone_col: null, sheet_columns: {}, sheet_writeback: false, sheet_error: null, sheet_synced_at: null, sheet_pending: null, sheet_managed: false };

/** What the screen needs. Never includes the confirmation code. */
export const GET = handle(async (req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const c = await getCampaign(s.workspaceId, (await ctx.params).id);
    const light = new URL(req.url).searchParams.get("light") === "1";
    const out: Record<string, unknown> = {
        configured: sheetsConfigured(),
        serviceEmail: sheetsConfigured() ? serviceEmail() : null,
        ready: "sheet_id" in c,
        fields: SHEET_FIELDS,
        pending: c.sheet_pending ? { title: c.sheet_pending.title } : null,
        accountEmail: s.email,
        connected: null,
    };
    if (c.sheet_id) {
        const conn: Record<string, unknown> = { managed: !!c.sheet_managed, url: c.sheet_url, title: c.sheet_title, tab: c.sheet_tab, phoneColumn: c.sheet_phone_col, columns: c.sheet_columns ?? {}, writeback: !!c.sheet_writeback, error: c.sheet_error, syncedAt: c.sheet_synced_at };
        if (!light) {
            try {
                const meta = await getMeta(c.sheet_id);
                conn.tabs = meta.tabs.map((t) => t.title).filter((t) => t !== VERIFY_TAB && t !== "How to use");
                // ?tab= previews another tab's column names (only a tab of this campaign's own sheet)
                const asked = new URL(req.url).searchParams.get("tab");
                const tab = asked && (conn.tabs as string[]).includes(asked) ? asked : c.sheet_tab;
                conn.headers = tab ? (await readHeaders(c.sheet_id, tab, true)).filter((h) => h.trim()) : [];
            } catch (e) {
                conn.problem = (e as Error).message;
            }
        }
        out.connected = conn;
    }
    return out;
});

/** { action: "connect", url } → adds a tab with a code · { action: "verify", code } → connects · { action: "cancel" } */
export const POST = handle(async (req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const c = await getCampaign(s.workspaceId, (await ctx.params).id);
    if (!("sheet_id" in c)) throw new HttpError(503, MIGRATION);
    if (!sheetsConfigured()) throw new HttpError(503, "Google Sheets is not available yet. Try again later or contact support.");
    const b = (await req.json().catch(() => ({}))) as { action?: string; url?: string; code?: string; email?: string };

    // A ready-made sheet owned by ScalePods with fixed columns; the customer gets Editor access by e-mail.
    // Nothing to prove: we created it, so it can only ever hold this campaign's data.
    if (b.action === "create") {
        if (c.sheet_id) throw new HttpError(409, "This campaign already has a Google Sheet. Disconnect it first.");
        const email = String(b.email || s.email || "").trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Enter the e-mail of your Google account.");
        const since = new Date(Date.now() - 24 * 3600_000).toISOString();
        if ((await db.count(`audit_logs?workspace_id=${eq(s.workspaceId)}&action=eq.voice.sheet_created&created_at=gte.${since}`)) >= 5) {
            throw new HttpError(429, "You created several sheets today. Use one of them, or try again tomorrow.");
        }
        const agent = c.voice_assistant_id
            ? (await db.get<any[]>(`voice_agents?workspace_id=${eq(s.workspaceId)}&vapi_assistant_id=${eq(c.voice_assistant_id)}&select=variables`).catch(() => []))[0]
            : null;
        const custom = leadVariables(agent?.variables ?? []).filter((v) => v !== "call_no" && !isStandardLeadVar(v) && v !== "name");
        const leadHeaders = ["Phone", "First name", "Last name", "Email", "Company", "Job title", ...custom];
        const columns = Object.fromEntries(SHEET_FIELDS.map((f) => [f.key, f.header]));
        const made = await createLeadSheet({ title: `${c.name} · ScalePods leads`, leadHeaders, resultHeaders: SHEET_FIELDS.map((f) => f.header) });
        await shareSheet(made.id, email);
        await db.update(`campaigns?id=${eq(c.id)}`, { sheet_id: made.id, sheet_url: made.url, sheet_title: `${c.name} · ScalePods leads`, sheet_tab: made.tab, sheet_phone_col: "Phone", sheet_columns: columns, sheet_writeback: true, sheet_error: null, sheet_pending: null, sheet_managed: true });
        await recordUsage(s.workspaceId, "voice.sheet_created", s, { campaign_id: c.id });
        return { created: true, url: made.url, sharedWith: email };
    }

    if (b.action === "connect") {
        const { id, gid } = parseSheetUrl(String(b.url || ""));
        const meta = await getMeta(id); // fails with "share it with …" when we have no access
        // Proof that this person can see the sheet: a code is written INTO the sheet and must be typed back here.
        // Otherwise anyone who knew a link to another customer's shared sheet could connect it.
        const code = `SP-${Array.from({ length: 6 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[crypto.randomInt(32)]).join("")}`;
        await ensureTab(id, VERIFY_TAB);
        await updateCells(id, [
            { range: tabRange(VERIFY_TAB, "A1:B3"), values: [["ScalePods connection code", code], ["", ""], ["Type this code in ScalePods to finish connecting. This tab is removed automatically afterwards.", ""]] },
        ]);
        const tab = (gid != null ? meta.tabs.find((t) => t.sheetId === gid)?.title : null) ?? meta.tabs.find((t) => t.title !== VERIFY_TAB)?.title ?? null;
        await db.update(`campaigns?id=${eq(c.id)}`, { sheet_pending: { id, url: String(b.url).trim().slice(0, 500), title: meta.title, tab, code, tries: 0, at: new Date().toISOString() } });
        return { pending: true, title: meta.title };
    }

    if (b.action === "cancel") {
        await dropVerifyTab(c.sheet_pending?.id);
        await db.update(`campaigns?id=${eq(c.id)}`, { sheet_pending: null });
        return { ok: true };
    }

    if (b.action === "verify") {
        const p = c.sheet_pending as { id: string; url: string; title: string; tab: string | null; code: string; tries: number; at: string } | null;
        if (!p) throw new HttpError(400, "Start again: paste your sheet link first.");
        if (Date.now() - new Date(p.at).getTime() > 30 * 60_000) {
            await db.update(`campaigns?id=${eq(c.id)}`, { sheet_pending: null });
            throw new HttpError(400, "That code expired. Paste your sheet link again.");
        }
        if (String(b.code || "").trim().toUpperCase() !== p.code) {
            const tries = (p.tries ?? 0) + 1;
            if (tries >= 5) {
                await dropVerifyTab(p.id);
                await db.update(`campaigns?id=${eq(c.id)}`, { sheet_pending: null });
                throw new HttpError(400, "Too many wrong codes. Paste your sheet link again to get a new one.");
            }
            await db.update(`campaigns?id=${eq(c.id)}`, { sheet_pending: { ...p, tries } });
            throw new HttpError(400, "That is not the code in your sheet. Open the “ScalePods connection” tab and copy it exactly.");
        }
        await dropVerifyTab(p.id);
        let headers: string[] = [];
        if (p.tab) headers = (await readHeaders(p.id, p.tab, true).catch(() => [])).filter((h) => h.trim());
        // a phone column is guessed from the header names; the customer can change it
        const phone = headers.find((h) => /phone|mobile|whatsapp|contact\s*(no|number)/i.test(h)) ?? null;
        await db.update(`campaigns?id=${eq(c.id)}`, { ...clear, sheet_id: p.id, sheet_url: p.url, sheet_title: p.title, sheet_tab: p.tab, sheet_phone_col: phone });
        return { connected: true };
    }
    throw new HttpError(400, "Unknown action");
});

/** Settings: { tab, phoneColumn, columns: { sentiment: "Sentiment", … }, writeback } */
export const PUT = handle(async (req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const c = await getCampaign(s.workspaceId, (await ctx.params).id);
    if (!c.sheet_id) throw new HttpError(400, "Connect a Google Sheet first.");
    const b = (await req.json().catch(() => ({}))) as { tab?: string; phoneColumn?: string; columns?: Record<string, unknown>; writeback?: boolean };

    const meta = await getMeta(c.sheet_id);
    const tab = String(b.tab || c.sheet_tab || "").trim();
    if (!meta.tabs.some((t) => t.title === tab && t.title !== VERIFY_TAB)) throw new HttpError(400, "Pick one of the tabs of your sheet.");
    const headers = (await getValues(c.sheet_id, tabRange(tab, "1:1")))[0] ?? [];

    const phoneColumn = String(b.phoneColumn || "").trim();
    if (phoneColumn && !headers.some((h) => h.trim().toLowerCase() === phoneColumn.toLowerCase())) throw new HttpError(400, `There is no column “${phoneColumn}” in row 1 of “${tab}”.`);

    const columns: Record<string, string> = {};
    const used = new Set<string>(phoneColumn ? [phoneColumn.toLowerCase()] : []);
    for (const [k, v] of Object.entries(b.columns ?? {})) {
        const name = String(v ?? "").trim().slice(0, 60);
        if (!name) continue;
        if (!FIELD_KEYS.includes(k)) throw new HttpError(400, `Unknown result “${k}”.`);
        if (used.has(name.toLowerCase())) throw new HttpError(400, `The column name “${name}” is used twice. Give each result its own column.`);
        used.add(name.toLowerCase());
        columns[k] = name;
    }
    const writeback = !!b.writeback;
    if (writeback && !phoneColumn) throw new HttpError(400, "Choose the column that has your leads' phone numbers. Results are matched by phone number.");
    if (writeback && !Object.keys(columns).length) throw new HttpError(400, "Choose at least one result to write to the sheet.");

    const next = { ...c, sheet_tab: tab, sheet_phone_col: phoneColumn || null, sheet_columns: columns, sheet_writeback: writeback };
    await db.update(`campaigns?id=${eq(c.id)}`, { sheet_tab: tab, sheet_phone_col: phoneColumn || null, sheet_columns: columns, sheet_writeback: writeback, sheet_error: null });
    if (writeback) {
        const cfg = configOf(next);
        if (cfg) await ensureColumns(cfg); // the new column headers appear in the sheet right away
    }
    return { ok: true };
});

/** Disconnects the sheet. With ?delete=1 a ready-made sheet (one ScalePods created) is also moved to Google's trash; a customer's own sheet is never deleted. */
export const DELETE = handle(async (req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const c = await getCampaign(s.workspaceId, (await ctx.params).id);
    if (!("sheet_id" in c)) return { ok: true };
    let deleted = false;
    if (new URL(req.url).searchParams.get("delete") === "1") {
        if (!c.sheet_managed || !c.sheet_id) throw new HttpError(400, "Only a ready-made sheet can be deleted here. Your own sheet stays in your Drive: disconnect it instead.");
        await trashSheet(c.sheet_id); // fails loudly: the link is kept so you can try again
        deleted = true;
    }
    await db.update(`campaigns?id=${eq(c.id)}`, clear);
    return { ok: true, deleted };
});

async function dropVerifyTab(id?: string) {
    if (!id) return;
    try {
        const t = (await getMeta(id)).tabs.find((x) => x.title === VERIFY_TAB);
        if (t) await deleteTab(id, t.sheetId);
    } catch {
        /* best effort: a left-over tab is harmless */
    }
}
