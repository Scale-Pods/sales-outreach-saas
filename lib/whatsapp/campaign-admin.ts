/**
 * Creating and managing WhatsApp campaigns for the API routes: validation, steps, enrolment and counts.
 */
import { z } from "zod";
import { HttpError } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { SALES_TEMPLATE_PREFIX } from "./templates";
import { activeConnection } from "./connections";
import { joinReasons, sendBlockers, type RawMetaComponent } from "./meta-template";

export const StepInput = z.object({
    template: z.string().min(1).max(512).refine((n) => n.startsWith(SALES_TEMPLATE_PREFIX), "Use one of your sales_ templates."),
    language: z.string().min(2).max(15).default("en"),
    params: z.array(z.string().max(1000)).max(10).default([]),
    delay_days: z.number().int().min(0).max(60).default(0),
    delay_hours: z.number().int().min(0).max(23).default(0),
});

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const CampaignInput = z.object({
    name: z.string().trim().min(1).max(120),
    timezone: z.string().min(1).max(64).default("Asia/Kolkata"),
    send_days: z.array(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"])).min(1).default(["mon", "tue", "wed", "thu", "fri"]),
    send_window_start: HHMM.default("10:00"),
    send_window_end: HHMM.default("19:00"),
    stop_on_reply: z.boolean().default(true),
    /** which of the workspace's numbers sends it; null or absent means the default number */
    connection_id: z.string().uuid().nullable().optional(),
    steps: z.array(StepInput).min(1).max(10),
});

/**
 * The campaign's number, checked to belong to this workspace. Saved in campaigns.whatsapp_connection_id
 * (9_multiple_numbers.sql); returns the patch to merge, empty when nothing to save.
 */
export async function connectionPatch(workspaceId: string, connectionId: string | null | undefined): Promise<Record<string, unknown>> {
    if (connectionId === undefined) return {};
    if (connectionId) {
        const [own] = await db.get<{ id: string }[]>(`whatsapp_connections?workspace_id=${eq(workspaceId)}&id=${eq(connectionId)}&select=id&limit=1`);
        if (!own) throw new HttpError(400, "That WhatsApp number isn't in this workspace.");
    }
    return { whatsapp_connection_id: connectionId };
}

/** Saves the number choice on its own, so a missing column (SQL not run yet) never blocks saving the rest. */
export async function saveCampaignNumber(campaignId: string, patch: Record<string, unknown>) {
    if (!Object.keys(patch).length) return;
    await db.update(`campaigns?id=${eq(campaignId)}`, patch).catch((e) => {
        if (/whatsapp_connection_id|column/i.test(String(e?.message))) throw new HttpError(503, "To pick a number per campaign, run 9_multiple_numbers.sql in Supabase first.");
        throw e;
    });
}

export function validTimezone(tz: string) {
    try {
        new Intl.DateTimeFormat("en-GB", { timeZone: tz });
        return true;
    } catch {
        return false;
    }
}

export async function ownCampaign(workspaceId: string, id: string) {
    const [c] = await db.get<any[]>(`campaigns?id=${eq(id)}&workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&limit=1`);
    if (!c) throw new HttpError(404, "That WhatsApp campaign isn't in this workspace.");
    return c;
}

export async function replaceSteps(workspaceId: string, campaignId: string, steps: z.infer<typeof StepInput>[]) {
    await db.remove(`campaign_steps?campaign_id=${eq(campaignId)}`);
    await db.insert(
        "campaign_steps",
        steps.map((s, i) => ({
            campaign_id: campaignId,
            workspace_id: workspaceId,
            step_order: i + 1,
            channel: "whatsapp",
            schedule_mode: "relative",
            delay_days: i === 0 ? 0 : s.delay_days,
            delay_hours: i === 0 ? 0 : s.delay_hours,
            whatsapp_template: s.template,
            whatsapp_language: s.language,
            whatsapp_params: s.params,
            variants: [],
        })),
    );
}

/** Template problems that would stop a launch: missing or not approved on the workspace's number. */
export async function templateProblems(
    workspaceId: string,
    steps: { whatsapp_template: string | null; whatsapp_language: string | null }[],
    connectionId?: string | null,
): Promise<string[]> {
    // templates live on the sending number's WhatsApp Business account
    const conn = await activeConnection(workspaceId, connectionId);
    if (!conn) {
        if (connectionId) return ["The number chosen for this campaign isn't live. Pick another number or fix it on the WhatsApp settings page."];
        const any = await db.count(`whatsapp_connections?workspace_id=${eq(workspaceId)}`);
        return any ? ["Your WhatsApp number needs attention on the WhatsApp settings page."] : []; // ScalePods' shared line: its templates are managed by ScalePods
    }
    const rows = await db.get<{ name: string; language: string; status: string; category?: string | null; header_format?: string | null; header_media_path?: string | null; components?: RawMetaComponent[] | null; parameter_format?: string | null }[]>(
        `whatsapp_templates?connection_id=${eq(conn.id)}&select=*`,
    );
    const problems: string[] = [];
    for (const s of steps) {
        const t = rows.find((r) => r.name === s.whatsapp_template && (r.language || "en") === (s.whatsapp_language || "en"));
        if (!t) problems.push(`${s.whatsapp_template} isn't on your WhatsApp number yet.`);
        else if (t.status !== "APPROVED") problems.push(`${s.whatsapp_template} is ${t.status.toLowerCase()} at Meta, not approved yet.`);
        else {
            const reasons = sendBlockers({ components: t.components, category: t.category, parameterFormat: t.parameter_format });
            if (reasons.length) problems.push(`${s.whatsapp_template} can't be sent from this app yet, because ${joinReasons(reasons)}.`);
            else if (["IMAGE", "VIDEO", "DOCUMENT"].includes(String(t.header_format || "").toUpperCase()) && !t.header_media_path) {
                problems.push(`${s.whatsapp_template} has a ${String(t.header_format).toLowerCase()} header made outside this app, so there's no file to send with it. Build it again in the template builder.`);
            }
        }
    }
    return problems;
}

export const STATUS_KEYS = ["pending", "queued", "sent", "replied", "unsubscribed", "failed"] as const;

export type EnrolmentCountRow = { campaign_id: string; status: string; next_send_at: string | null };
export type EnrolmentCountSummary = Record<string, number> & { total: number; finished: number };

/** Pure aggregator for enrolment counts across many campaigns in a single pass. */
export function aggregateEnrolmentCounts(campaignIds: string[], rows: EnrolmentCountRow[]): Record<string, EnrolmentCountSummary> {
    const out: Record<string, EnrolmentCountSummary> = {};
    for (const id of campaignIds) {
        const empty: any = { total: 0, finished: 0 };
        for (const st of STATUS_KEYS) empty[st] = 0;
        out[id] = empty;
    }
    const statusSet = new Set<string>(STATUS_KEYS);
    for (const r of rows) {
        const bucket = out[r.campaign_id];
        if (!bucket) continue;
        if (statusSet.has(r.status)) {
            bucket[r.status] = (bucket[r.status] ?? 0) + 1;
            bucket.total += 1;
        }
        if (r.status === "sent" && (r.next_send_at === null || r.next_send_at === undefined)) {
            bucket.finished += 1;
        }
    }
    return out;
}

const COUNTS_PAGE_SIZE = 1000;
const COUNTS_MAX_PAGES = 20;

/**
 * Enrolment counts per campaign in O(1) batched queries instead of 7×N per-campaign count queries.
 * Pages past PostgREST's 1,000-row cap only when needed, so small workspaces run a single query.
 */
export async function enrolmentCounts(campaignIds: string[]): Promise<Record<string, EnrolmentCountSummary>> {
    if (!campaignIds.length) return {};
    const rows: EnrolmentCountRow[] = [];
    for (let i = 0; i < campaignIds.length; i += 200) {
        const chunk = campaignIds.slice(i, i + 200);
        const inList = chunk.map(encodeURIComponent).join(",");
        for (let page = 0; page < COUNTS_MAX_PAGES; page++) {
            const offset = page * COUNTS_PAGE_SIZE;
            const batch = await db.get<EnrolmentCountRow[]>(
                `campaign_leads?campaign_id=in.(${inList})&select=campaign_id,status,next_send_at&order=id.asc&limit=${COUNTS_PAGE_SIZE}&offset=${offset}`,
            );
            rows.push(...batch);
            if (batch.length < COUNTS_PAGE_SIZE) break;
        }
    }
    return aggregateEnrolmentCounts(campaignIds, rows);
}

const AUDIENCE_CAP = 5000;

/**
 * Enrols leads that have a WhatsApp number and haven't opted out. Already-enrolled leads are skipped.
 * New enrolments are due at once; the tick sends them inside the campaign's hours.
 */
export async function enrolLeads(workspaceId: string, campaignId: string, src: { lead_ids?: string[]; list_id?: string; all?: boolean }) {
    let ids: string[] = [];
    if (src.lead_ids?.length) ids = src.lead_ids.slice(0, AUDIENCE_CAP);
    else if (src.list_id) {
        const [list] = await db.get<{ id: string }[]>(`lead_lists?id=${eq(src.list_id)}&workspace_id=${eq(workspaceId)}&select=id&limit=1`);
        if (!list) throw new HttpError(404, "That lead list isn't in this workspace.");
        const members = await db.get<{ lead_id: string }[]>(`lead_list_members?list_id=${eq(src.list_id)}&select=lead_id&limit=${AUDIENCE_CAP}`);
        ids = members.map((m) => m.lead_id);
    }
    const filter = src.all
        ? `leads?workspace_id=${eq(workspaceId)}&phone_e164=not.is.null&select=id,phone_e164&limit=${AUDIENCE_CAP}`
        : ids.length
          ? `leads?workspace_id=${eq(workspaceId)}&id=in.(${ids.map(encodeURIComponent).join(",")})&select=id,phone_e164`
          : null;
    if (!filter) throw new HttpError(400, "Pick the leads to add.");
    const leads = await db.get<{ id: string; phone_e164: string | null }[]>(filter);
    const withPhone = leads.filter((l) => l.phone_e164);
    const [blocked, existing] = await Promise.all([
        db.get<{ value: string }[]>(`global_blocklist?workspace_id=${eq(workspaceId)}&type=eq.phone&resubscribed_at=is.null&select=value&limit=20000`),
        db.get<{ lead_id: string }[]>(`campaign_leads?campaign_id=${eq(campaignId)}&select=lead_id&limit=20000`),
    ]);
    const blockedSet = new Set(blocked.map((b) => b.value));
    const existingSet = new Set(existing.map((e) => e.lead_id));
    const now = new Date().toISOString();
    const rows = withPhone
        .filter((l) => !blockedSet.has(l.phone_e164!) && !existingSet.has(l.id))
        .map((l) => ({ workspace_id: workspaceId, campaign_id: campaignId, lead_id: l.id, status: "pending", current_step_order: 1, next_send_at: now }));
    for (let i = 0; i < rows.length; i += 500) {
        await db.insert("campaign_leads", rows.slice(i, i + 500), { upsert: "campaign_id,lead_id", ignoreDuplicates: true });
    }
    return {
        added: rows.length,
        no_whatsapp_number: leads.length - withPhone.length,
        opted_out: withPhone.filter((l) => blockedSet.has(l.phone_e164!)).length,
        already_in: withPhone.filter((l) => existingSet.has(l.id)).length,
    };
}
