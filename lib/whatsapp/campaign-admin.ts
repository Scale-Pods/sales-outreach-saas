/**
 * Creating and managing WhatsApp campaigns for the API routes: validation, steps, enrolment and counts.
 */
import { z } from "zod";
import { HttpError } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { SALES_TEMPLATE_PREFIX } from "./templates";
import { CampaignAiInput } from "./campaign-ai";
import { CampaignScheduleInput } from "./campaign-schedule";
import { activeConnection } from "./connections";
import { campaignBlockers, joinReasons, trackedButtons, type RawMetaComponent } from "./meta-template";
import { leadsWithoutOptIn, sendingRules } from "./opt-in";
import { checkMissingVariableCoverage } from "./variables";
import { isSendIf, versionB } from "./step-options";
import { screenLeads } from "@/lib/outreach/screen";
import { restStore } from "@/lib/outreach/store";
import { MAX } from "@/lib/validation/limits";

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const Version = {
    template: z.string().min(1).max(512).refine((n) => n.startsWith(SALES_TEMPLATE_PREFIX), "Use one of your sales_ templates."),
    language: z.string().min(2).max(15).default("en"),
    params: z.array(z.string().max(2000)).max(60).default([]),
};
export const StepInput = z.object({
    ...Version,
    /** a second version of the message: about half the people get it, to compare */
    variant_b: z.object(Version).nullable().optional(),
    /** who gets this follow-up; absent means everyone who hasn't replied */
    send_if: z.enum(["always", "read", "not_read", "clicked", "not_clicked"]).nullable().optional(),
    delay_days: z.number().int().min(0).max(60).default(0),
    delay_hours: z.number().int().min(0).max(23).default(0),
    /** absent means after a wait; the other two are the email steps' "window" and "exact" */
    schedule_mode: z.enum(["relative", "window", "exact"]).optional(),
    allowed_days: z.array(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"])).nullable().optional(),
    window_start: HHMM.nullable().optional(),
    window_end: HHMM.nullable().optional(),
    exact_send_at: z.string().refine((t) => !Number.isNaN(Date.parse(t)), "That date isn't valid.").nullable().optional(),
}).superRefine((s, ctx) => {
    const wrong = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    if (s.schedule_mode === "exact" && !s.exact_send_at) wrong("Pick the date and time for each step that goes out on a date.");
    if (s.schedule_mode === "window" && (!s.allowed_days?.length || !s.window_start || !s.window_end || s.window_start === s.window_end)) wrong("Pick the days and hours for each step that has its own.");
});

export const CampaignInput = z.object({
    name: z.string().trim().min(1).max(MAX.name),
    timezone: z.string().min(1).max(64).default("Asia/Kolkata"),
    send_days: z.array(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"])).min(1).default(["mon", "tue", "wed", "thu", "fri"]),
    send_window_start: HHMM.default("10:00"),
    send_window_end: HHMM.default("19:00"),
    stop_on_reply: z.boolean().default(true),
    /** which of the workspace's numbers sends it; null or absent means the default number */
    connection_id: z.string().uuid().nullable().optional(),
    steps: z.array(StepInput).min(1).max(10),
    /** what the AI lines know and how they sound */
    ai: CampaignAiInput.optional(),
    /** each lead's local time, with hours by country */
    schedule: CampaignScheduleInput.optional(),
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

/** Only what the chosen timing uses is kept, so an old date can't come back to life. */
function stepTiming(s: Partial<z.infer<typeof StepInput>>) {
    const mode = s.schedule_mode ?? "relative";
    return {
        schedule_mode: mode,
        delay_days: mode === "exact" ? 0 : (s.delay_days ?? 0),
        delay_hours: mode === "exact" ? 0 : (s.delay_hours ?? 0),
        allowed_days: mode === "window" ? (s.allowed_days ?? null) : null,
        window_start: mode === "window" ? (s.window_start ?? null) : null,
        window_end: mode === "window" ? (s.window_end ?? null) : null,
        exact_send_at: mode === "exact" ? (s.exact_send_at ?? null) : null,
    };
}

export async function replaceSteps(workspaceId: string, campaignId: string, steps: z.infer<typeof StepInput>[]) {
    // the first message goes to everyone; a condition is about what they did with an earlier one
    const conditions = steps.map((s, i) => (i > 0 && isSendIf(s.send_if) ? s.send_if : null));
    const conditional = conditions.some(Boolean);
    // asked before the old steps are removed, so a missing column can't leave the campaign without steps
    if (conditional) {
        await db.get(`campaign_steps?select=whatsapp_send_if&limit=1`).catch(() => {
            throw new HttpError(503, "To choose who gets a follow-up, run 20270110_whatsapp_optin_inbox_clicks.sql in Supabase first.");
        });
    }
    await db.remove(`campaign_steps?campaign_id=${eq(campaignId)}`);
    await db.insert(
        "campaign_steps",
        steps.map((s, i) => ({
            campaign_id: campaignId,
            workspace_id: workspaceId,
            step_order: i + 1,
            channel: "whatsapp",
            // the first message follows the campaign's own start and hours
            ...stepTiming(i === 0 ? { delay_days: 0, delay_hours: 0 } : s),
            whatsapp_template: s.template,
            whatsapp_language: s.language,
            whatsapp_params: s.params,
            variants: s.variant_b ? [s.variant_b] : [],
            ...(conditional ? { whatsapp_send_if: conditions[i] } : {}),
        })),
    );
}

/** Template problems that would stop a launch: missing or not approved on the workspace's number. */
export async function templateProblems(
    workspaceId: string,
    steps: { whatsapp_template: string | null; whatsapp_language: string | null; variants?: unknown }[],
    connectionId?: string | null,
): Promise<string[]> {
    // templates live on the sending number's WhatsApp Business account
    const conn = await activeConnection(workspaceId, connectionId);
    if (!conn) {
        if (connectionId) return ["The number chosen for this campaign isn't live. Pick another number or fix it on the WhatsApp settings page."];
        const any = await db.count(`whatsapp_connections?workspace_id=${eq(workspaceId)}`);
        return any ? ["Your WhatsApp number needs attention on the WhatsApp settings page."] : []; // ScalePods' shared line: its templates are managed by ScalePods
    }
    const rows = await db.get<{ name: string; language: string; status: string; category?: string | null; header_format?: string | null; header_media_path?: string | null; components?: RawMetaComponent[] | null; parameter_format?: string | null; tracked_links?: Record<string, string> | null }[]>(
        `whatsapp_templates?connection_id=${eq(conn.id)}&select=*`,
    );
    const problems: string[] = [];
    const all = steps.flatMap((s) => {
        const b = versionB(s.variants);
        return b ? [s, { whatsapp_template: b.template, whatsapp_language: b.language }] : [s];
    });
    for (const s of all) {
        const t = rows.find((r) => r.name === s.whatsapp_template && (r.language || "en") === (s.whatsapp_language || "en"));
        if (!t) problems.push(`${s.whatsapp_template} isn't on your WhatsApp number yet.`);
        else if (t.status !== "APPROVED") problems.push(`${s.whatsapp_template} is ${t.status.toLowerCase()} at Meta, not approved yet.`);
        else {
            const reasons = campaignBlockers({ components: t.components, category: t.category, parameterFormat: t.parameter_format });
            if (reasons.length) problems.push(`${s.whatsapp_template} can't go in a campaign, because ${joinReasons(reasons)}.`);
            else if (["IMAGE", "VIDEO", "DOCUMENT"].includes(String(t.header_format || "").toUpperCase()) && !t.header_media_path) {
                problems.push(`${s.whatsapp_template} has a ${String(t.header_format).toLowerCase()} header made outside this app, so there's no file to send with it. Build it again in the template builder.`);
            } else if (trackedButtons(t.components).some((i) => !t.tracked_links?.[String(i)])) {
                problems.push(`${s.whatsapp_template} counts clicks, but the page its button opens isn't saved in this app. Build it again in the template builder.`);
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
/** How many leads one request looks through to find them. */
const AUDIENCE_SCAN = 50_000;

/** Every row of a query, past PostgREST's 1,000-row page. `q` must not set its own limit or order. */
async function allRows<T>(q: string, order = "id", max = 100_000): Promise<T[]> {
    const rows: T[] = [];
    for (let offset = 0; offset < max; offset += 1000) {
        const page = await db.get<T[]>(`${q}&order=${order}.asc&limit=${Math.min(1000, max - offset)}&offset=${offset}`);
        rows.push(...page);
        if (page.length < 1000) break;
    }
    return rows;
}

/** Runs a lookup for many values, 200 to a request, so the address never gets too long. */
async function inChunks<T>(values: string[], q: (list: string) => string): Promise<T[]> {
    const rows: T[] = [];
    for (let i = 0; i < values.length; i += 200) rows.push(...(await db.get<T[]>(q(values.slice(i, i + 200).map(encodeURIComponent).join(",")))));
    return rows;
}

/**
 * Enrols leads that have a WhatsApp number and haven't opted out. Already-enrolled leads are skipped,
 * and so is a second lead with a number that is already in, so nobody gets the same message twice.
 * New enrolments are due at once; the tick sends them inside the campaign's hours. At most 5,000 join
 * in one go (`more` says there are others), counted after leaving out those already in.
 */
export async function enrolLeads(workspaceId: string, campaignId: string, src: { lead_ids?: string[]; list_id?: string; all?: boolean }) {
    const ws = eq(workspaceId);
    type Lead = { id: string; phone_e164: string | null; email?: string | null };
    const [blocked, existing] = await Promise.all([
        allRows<{ value: string }>(`global_blocklist?workspace_id=${ws}&type=eq.phone&resubscribed_at=is.null&select=value`),
        allRows<{ lead_id: string }>(`campaign_leads?campaign_id=${eq(campaignId)}&select=lead_id`),
    ]);
    const blockedSet = new Set(blocked.map((b) => b.value));
    const existingSet = new Set(existing.map((e) => e.lead_id));
    const out = { added: 0, no_whatsapp_number: 0, opted_out: 0, already_in: 0, same_number: 0, no_opt_in: 0, already_replied: 0, more: false };
    const candidates: Lead[] = [];
    const consider = (l: Lead) => {
        if (!l.phone_e164) out.no_whatsapp_number++;
        else if (blockedSet.has(l.phone_e164)) out.opted_out++;
        else candidates.push(l);
    };

    if (src.all) {
        for (let offset = 0; offset < AUDIENCE_SCAN; offset += 1000) {
            const page = await db.get<Lead[]>(`leads?workspace_id=${ws}&phone_e164=not.is.null&select=id,phone_e164,email&order=id.asc&limit=1000&offset=${offset}`);
            for (const l of page) existingSet.has(l.id) ? out.already_in++ : consider(l);
            if (page.length < 1000) break;
            if (candidates.length >= AUDIENCE_CAP) {
                out.more = true;
                break;
            }
        }
    } else {
        let ids = [...new Set(src.lead_ids ?? [])];
        if (!ids.length && src.list_id) {
            const [list] = await db.get<{ id: string }[]>(`lead_lists?id=${eq(src.list_id)}&workspace_id=${ws}&select=id&limit=1`);
            if (!list) throw new HttpError(404, "That lead list isn't in this workspace.");
            ids = (await allRows<{ lead_id: string }>(`lead_list_members?list_id=${eq(src.list_id)}&select=lead_id`, "lead_id", AUDIENCE_SCAN)).map((m) => m.lead_id);
        }
        if (!ids.length) throw new HttpError(400, "Pick the leads to add.");
        const wanted = ids.slice(0, AUDIENCE_SCAN).filter((id) => !existingSet.has(id));
        out.already_in = Math.min(ids.length, AUDIENCE_SCAN) - wanted.length;
        for (let i = 0; i < wanted.length; i += 1000) {
            (await inChunks<Lead>(wanted.slice(i, i + 1000), (list) => `leads?workspace_id=${ws}&id=in.(${list})&select=id,phone_e164,email`)).forEach(consider);
            if (candidates.length >= AUDIENCE_CAP && i + 1000 < wanted.length) {
                out.more = true;
                break;
            }
        }
    }
    if (candidates.length > AUDIENCE_CAP) {
        candidates.length = AUDIENCE_CAP;
        out.more = true;
    }

    // someone who opted out on another channel stays out; someone who replied before is counted, so the person knows
    const screened = await screenLeads(restStore, workspaceId, candidates);
    for (let i = candidates.length - 1; i >= 0; i--) {
        if (!screened.blocked.has(candidates[i].id)) continue;
        candidates.splice(i, 1);
        out.opted_out++;
    }

    // numbers already in the campaign under another lead
    const numbersIn = new Set<string>();
    if (existingSet.size && candidates.length) {
        const same = await inChunks<Lead>([...new Set(candidates.map((l) => l.phone_e164!))], (list) => `leads?workspace_id=${ws}&phone_e164=in.(${list})&select=id,phone_e164`);
        for (const l of same) if (existingSet.has(l.id)) numbersIn.add(l.phone_e164!);
    }
    // a running campaign sends at once, so only people with a record that they agreed may join it;
    // a draft or paused one is checked when it starts, where the record can still be added
    const [camp] = await db.get<{ status: string }[]>(`campaigns?id=${eq(campaignId)}&select=status&limit=1`);
    let unrecorded = new Set<string>();
    if (camp?.status === "active" && candidates.length && (await sendingRules(workspaceId)).requireOptIn) {
        unrecorded = await leadsWithoutOptIn(workspaceId, candidates.map((l) => l.id));
    }
    out.no_opt_in = unrecorded.size;

    const now = new Date().toISOString();
    const rows: Record<string, unknown>[] = [];
    for (const l of candidates) {
        if (numbersIn.has(l.phone_e164!) || unrecorded.has(l.id)) continue;
        numbersIn.add(l.phone_e164!);
        rows.push({ workspace_id: workspaceId, campaign_id: campaignId, lead_id: l.id, status: "pending", current_step_order: 1, next_send_at: now });
    }
    for (let i = 0; i < rows.length; i += 500) {
        await db.insert("campaign_leads", rows.slice(i, i + 500), { upsert: "campaign_id,lead_id", ignoreDuplicates: true });
    }
    return { ...out, added: rows.length, same_number: candidates.length - rows.length - out.no_opt_in, already_replied: rows.filter((r) => screened.replied.has(r.lead_id as string)).length };
}

/** People still waiting for their first message. */
async function waitingForFirst(campaignId: string): Promise<string[]> {
    const ids: string[] = [];
    for (let offset = 0; offset < 50_000; offset += 1000) {
        const page = await db.get<{ lead_id: string }[]>(`campaign_leads?campaign_id=${eq(campaignId)}&status=eq.pending&current_step_order=eq.1&select=lead_id&order=id.asc&limit=1000&offset=${offset}`);
        ids.push(...page.map((r) => r.lead_id));
        if (page.length < 1000) break;
    }
    return ids;
}

/**
 * Everything that has to be true before a WhatsApp campaign may start. Throws what's wrong, and returns
 * { ok: false } when the only thing missing is a record that some people agreed.
 */
export async function whatsAppLaunchCheck(workspaceId: string, camp: { id: string; whatsapp_connection_id?: string | null }): Promise<{ ok: true; warnings: string[] } | { ok: false; count: number }> {
    const id = camp.id;
    const steps = await db.get<any[]>(`campaign_steps?campaign_id=${eq(id)}&select=step_order,whatsapp_template,whatsapp_language,whatsapp_params,variants`);
    if (!steps.length) throw new HttpError(409, "Add at least one step first.");
    const problems = await templateProblems(workspaceId, steps, camp.whatsapp_connection_id ?? null);
    if (problems.length) throw new HttpError(409, `Can't start yet: ${problems.join(" ")}`);
    const enrolled = await db.get<{ lead_id: string }[]>(`campaign_leads?campaign_id=${eq(id)}&select=lead_id&limit=1000`);
    if (!enrolled.length) throw new HttpError(409, "Add leads with a WhatsApp number first.");
    const leadRows = await db
        .get<any[]>(
            `leads?workspace_id=${eq(workspaceId)}&id=in.(${[...new Set(enrolled.map((e) => e.lead_id))].slice(0, 200).map(encodeURIComponent).join(",")})&select=first_name,last_name,company,job_title,email,website,city,state,country,custom_fields,custom_variables`,
        )
        .catch(() => []);
    const versions = steps.flatMap((x) => {
        const b = versionB(x.variants);
        return b ? [x, { ...x, whatsapp_template: b.template, whatsapp_language: b.language, whatsapp_params: b.params }] : [x];
    });
    const coverage = checkMissingVariableCoverage(versions, leadRows);
    if (coverage.blocking.length) throw new HttpError(409, `Can't start yet: ${coverage.blocking.join(" ")}`);
    if ((await sendingRules(workspaceId)).requireOptIn) {
        const unrecorded = await leadsWithoutOptIn(workspaceId, await waitingForFirst(id));
        if (unrecorded.size) return { ok: false, count: unrecorded.size };
    }
    return { ok: true, warnings: coverage.warnings };
}
