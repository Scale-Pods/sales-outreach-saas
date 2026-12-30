/**
 * An Outreach: one lead list and one set of rules over one campaign per channel. Each campaign is an
 * ordinary email or WhatsApp campaign (with outreach_id set), so it keeps its own editor, timing and
 * reports, and the two engines send it as they send any other. Needs 20270121_outreach.sql.
 */
import { z } from "zod";
import { createAdminClient } from "@/lib/email/supabase/admin";
import { launchCampaign } from "@/lib/email/campaign-launch";
import { validateCampaignSettings } from "@/lib/email/schedule-engine";
import { HttpError, UUID } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { StepInput, connectionPatch, replaceSteps, saveCampaignNumber, whatsAppLaunchCheck } from "@/lib/whatsapp/campaign-admin";
import { templateTexts } from "@/lib/whatsapp/template-texts";
import { addDays, localDate, moment } from "@/lib/whatsapp/timing";
import { readableBody } from "@/lib/whatsapp/chat";
import { orderedLeadPhones } from "@/lib/whatsapp/multi-phone";
import type { OutreachRules } from "./contact";
import { ENROL_LIMIT, enrolIntoCampaign, enrolSummary, type Enrolled, type TargetCampaign } from "./enrol";
import { cleanEmail } from "./person";
import { screenLeads } from "./screen";
import { isNotSetUp, restStore } from "./store";

export type OutreachChannel = "email" | "whatsapp";
export const NOT_SET_UP = "Outreach isn't set up in this database yet. Run supabase/migrations/shared/20270120_contact_events.sql and 20270121_outreach.sql in the Supabase SQL editor.";

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const Day = z.number().int().min(1).max(90);

export const OutreachInput = z.object({
    name: z.string().trim().min(1).max(120),
    lead_ids: z.array(z.string().uuid()).min(1).max(ENROL_LIMIT),
    timezone: z.string().min(1).max(64),
    send_days: z.array(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"])).min(1),
    send_window_start: HHMM,
    send_window_end: HHMM,
    email: z
        .object({
            account_ids: z.array(z.string().uuid()).min(1).max(200),
            // left out: a blank first email, written afterwards in the email editor
            steps: z.array(z.object({ day: Day, subject: z.string().max(300), body: z.string().trim().min(1).max(20_000) })).max(10).default([]),
        })
        .optional(),
    whatsapp: z
        .object({
            connection_id: z.string().uuid().nullable().optional(),
            /** the day its first message goes, when no messages are given here */
            start_day: Day.optional(),
            // left out: chosen afterwards in the WhatsApp editor
            steps: z.array(z.object({ day: Day, template: z.string().min(1), language: z.string().default("en"), params: z.array(z.string().max(2000)).max(60).default([]) })).max(10).default([]),
        })
        .optional(),
    rules: z.object({ daily_limit: z.number().int().min(0).max(5).default(1), whatsapp_if_email_unopened: z.boolean().default(false) }),
});
export type OutreachDraft = z.infer<typeof OutreachInput>;

export type Outreach = {
    id: string;
    workspace_id: string;
    name: string;
    status: "draft" | "active" | "paused" | "completed";
    channels: OutreachChannel[];
    rules: OutreachRules & { start_day?: Partial<Record<OutreachChannel, number>> };
    created_at: string;
};

type Who = { workspaceId: string; userId: string };
const chunks = <T,>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const inIds = (ids: string[]) => `in.(${ids.map(encodeURIComponent).join(",")})`;

async function setUp<T>(run: () => Promise<T>): Promise<T> {
    try {
        return await run();
    } catch (e) {
        if (isNotSetUp(e, "outreach")) throw new HttpError(503, NOT_SET_UP);
        throw e;
    }
}

export async function ownOutreach(workspaceId: string, id: string): Promise<Outreach> {
    if (!UUID.test(id)) throw new HttpError(404, "That outreach isn't in this workspace.");
    const [o] = await setUp(() => db.get<Outreach[]>(`outreaches?id=${eq(id)}&workspace_id=${eq(workspaceId)}&select=*&limit=1`));
    if (!o) throw new HttpError(404, "That outreach isn't in this workspace.");
    return o;
}

const campaignsOf = async (workspaceId: string, outreachId: string) =>
    (await db.get<any[]>(`campaigns?workspace_id=${eq(workspaceId)}&outreach_id=${eq(outreachId)}&select=*`)).map((c) => ({ ...c, channel: c.channel === "whatsapp" ? "whatsapp" : "email" }) as TargetCampaign);

/** Typed text as the email editor keeps it: paragraphs, with line breaks inside them. {{fields}} stay. */
export function textToHtml(text: string): string {
    if (/^\s*<(p|div|html|table|h\d)\b/i.test(text)) return text;
    const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return text
        .replace(/\r/g, "")
        .split(/\n{2,}/)
        .filter((p) => p.trim())
        .map((p) => `<p>${escape(p).replace(/\n/g, "<br/>")}</p>`)
        .join("\n");
}

/** Day numbers must go forward; each step waits the difference from the one before it. */
export function waits(days: number[]): number[] {
    return days.map((day, i) => {
        if (i > 0 && day <= days[i - 1]) throw new HttpError(400, "Each follow-up needs a later day than the message before it.");
        return day - (i === 0 ? 1 : days[i - 1]);
    });
}

async function markLeads(workspaceId: string, outreachId: string, leadIds: string[]) {
    for (const part of chunks(leadIds, 500)) {
        await db.insert("outreach_leads", part.map((lead_id) => ({ outreach_id: outreachId, lead_id, workspace_id: workspaceId })), { upsert: "outreach_id,lead_id", ignoreDuplicates: true });
    }
}

/** Only this workspace's leads, whatever ids were sent. */
async function ownLeads(workspaceId: string, ids: string[]): Promise<string[]> {
    const out: string[] = [];
    for (const part of chunks([...new Set(ids)], 200)) out.push(...(await db.get<{ id: string }[]>(`leads?workspace_id=${eq(workspaceId)}&id=${inIds(part)}&select=id`)).map((r) => r.id));
    return out;
}

/** Which of these leads have an email address, and which a phone number. */
async function addressesOf(workspaceId: string, ids: string[]): Promise<{ id: string; email: boolean; phone: boolean }[]> {
    const out: { id: string; email: boolean; phone: boolean }[] = [];
    for (const part of chunks(ids, 200)) {
        const rows = await db.get<{ id: string; email: string | null; phone_e164: string | null }[]>(`leads?workspace_id=${eq(workspaceId)}&id=${inIds(part)}&select=id,email,phone_e164`);
        out.push(...rows.map((l) => ({ id: l.id, email: Boolean(cleanEmail(l.email)), phone: Boolean(l.phone_e164) })));
    }
    return out;
}

/**
 * The status to show. A running outreach whose every channel is paused (or done) is not sending,
 * whatever its own switch says; `paused` names the channels held while others run.
 */
export function shownStatus(status: Outreach["status"], campaigns: { channel: OutreachChannel; status: string }[]): { status: Outreach["status"]; paused: OutreachChannel[] } {
    const paused = campaigns.filter((c) => c.status === "paused").map((c) => c.channel);
    if (status !== "active" || !campaigns.length || campaigns.some((c) => c.status === "active")) return { status, paused: status === "active" ? paused : [] };
    return { status: paused.length ? "paused" : "completed", paused };
}

export async function createOutreach(who: Who, input: OutreachDraft) {
    const ws = who.workspaceId;
    await setUp(() => db.get(`outreaches?workspace_id=${eq(ws)}&select=id&limit=1`));
    const channels: OutreachChannel[] = [...(input.email ? ["email" as const] : []), ...(input.whatsapp ? ["whatsapp" as const] : [])];
    if (!channels.length) throw new HttpError(400, "Tick email, WhatsApp or both.");
    const hours = { timezone: input.timezone, send_days: input.send_days, send_window_start: input.send_window_start, send_window_end: input.send_window_end };
    const valid = validateCampaignSettings({ ...hours, min_delay_seconds: 120, max_delay_seconds: 300 } as any);
    if (!valid.valid) throw new HttpError(400, String(valid.error || "Check the sending days and hours."));
    const emailSteps = !input.email ? [] : input.email.steps.length ? input.email.steps : [{ day: 1, subject: "", body: "" }];
    const emailWaits = waits(emailSteps.map((s) => s.day));
    const waWaits = input.whatsapp ? waits(input.whatsapp.steps.map((s) => s.day)) : [];
    if (input.email?.steps.length && !input.email.steps[0].subject.trim()) throw new HttpError(400, "The first email needs a subject.");
    if (input.email) {
        const mine = await db.get<{ id: string }[]>(`email_accounts?workspace_id=${eq(ws)}&id=${inIds(input.email.account_ids)}&select=id`);
        if (mine.length !== new Set(input.email.account_ids).size) throw new HttpError(400, "One of those inboxes isn't in this workspace.");
    }
    // checked before anything is created: a template that isn't ours is refused
    const waSteps = input.whatsapp?.steps.map((s, i) => {
        const step = StepInput.safeParse({ template: s.template, language: s.language, params: s.params, delay_days: i === 0 ? 0 : waWaits[i] });
        if (!step.success) throw new HttpError(400, step.error.issues[0]?.message || "Check the WhatsApp messages.");
        return step.data;
    });
    const numberPatch = await connectionPatch(ws, input.whatsapp?.connection_id);
    const leadIds = await ownLeads(ws, input.lead_ids);
    if (!leadIds.length) throw new HttpError(400, "Pick the leads for this outreach.");
    const reach = await addressesOf(ws, leadIds);
    if (input.email && !reach.some((l) => l.email)) throw new HttpError(400, "None of these leads has an email address. Untick email, or upload leads that have one.");
    if (input.whatsapp && !reach.some((l) => l.phone)) throw new HttpError(400, "None of these leads has a phone number. Untick WhatsApp, or upload leads that have one.");

    const rules: Outreach["rules"] = {
        daily_limit: input.rules.daily_limit,
        whatsapp_if_email_unopened: channels.length === 2 && input.rules.whatsapp_if_email_unopened,
        start_day: { ...(input.email ? { email: emailSteps[0].day } : {}), ...(input.whatsapp ? { whatsapp: input.whatsapp.steps[0]?.day ?? input.whatsapp.start_day ?? 1 } : {}) },
    };
    const [outreach] = await db.insert<Outreach[]>("outreaches", { workspace_id: ws, name: input.name, status: "draft", channels, rules, created_by: who.userId });
    const made: string[] = [];
    try {
        const base = { workspace_id: ws, created_by: who.userId, status: "draft", stop_on_reply: true, outreach_id: outreach.id, ...hours };
        const added: Partial<Record<OutreachChannel, Enrolled>> = {};
        if (input.email) {
            const [c] = await db.insert<any[]>("campaigns", {
                ...base,
                name: `${input.name} · Email`,
                channel: "email",
                // an open can only be seen with tracking on, which a plain-text first email can't carry
                track_opens: rules.whatsapp_if_email_unopened,
                text_only_first_touch: !rules.whatsapp_if_email_unopened,
                insert_unsubscribe_header: true,
                append_unsubscribe_footer: true,
            });
            made.push(c.id);
            await db.insert(
                "campaign_steps",
                emailSteps.map((s, i) => ({
                    campaign_id: c.id,
                    workspace_id: ws,
                    step_order: i + 1,
                    schedule_mode: "relative",
                    delay_days: emailWaits[i],
                    delay_hours: 0,
                    text_only: false,
                    variants: [{ id: "var_1", subject: s.subject.trim(), body: textToHtml(s.body), weight: 100 }],
                })),
            );
            await db.insert("campaign_accounts", [...new Set(input.email.account_ids)].map((id) => ({ campaign_id: c.id, email_account_id: id, workspace_id: ws })));
            added.email = await enrolIntoCampaign(ws, { ...c, channel: "email" }, leadIds);
        }
        if (input.whatsapp && waSteps) {
            const [c] = await db.insert<any[]>("campaigns", { ...base, name: `${input.name} · WhatsApp`, channel: "whatsapp" });
            made.push(c.id);
            if (waSteps.length) await replaceSteps(ws, c.id, waSteps);
            await saveCampaignNumber(c.id, numberPatch);
            added.whatsapp = await enrolIntoCampaign(ws, { ...c, channel: "whatsapp" }, leadIds);
        }
        await markLeads(ws, outreach.id, leadIds);
        return { outreach, added: summaries(added) };
    } catch (e) {
        // half an outreach is worse than none
        for (const id of made) await db.remove(`campaigns?id=${eq(id)}&workspace_id=${eq(ws)}&status=eq.draft`).catch(() => undefined);
        await db.remove(`outreaches?id=${eq(outreach.id)}&workspace_id=${eq(ws)}`).catch(() => undefined);
        throw e;
    }
}

const summaries = (added: Partial<Record<OutreachChannel, Enrolled>>) =>
    Object.entries(added).map(([channel, e]) => ({ channel: channel as OutreachChannel, added: e.added, message: enrolSummary(e, channel as OutreachChannel) }));

/** New enrolments on a channel that starts later than day 1 wait until that day. */
async function holdUntilStartDay(campaign: { id: string; timezone?: string | null; send_window_start?: string | null }, day: number, leadIds?: string[]) {
    if (day <= 1) return;
    // the moment that day's sending hours open, on the campaign's clock
    const zone = campaign.timezone || "UTC";
    const at = moment(addDays(localDate(zone, new Date()), day - 1), campaign.send_window_start || "00:00", zone).toISOString();
    const rows = `campaign_leads?campaign_id=${eq(campaign.id)}&status=eq.pending&current_step_order=eq.1`;
    for (const part of leadIds ? chunks(leadIds, 200) : [null]) await db.update(part ? `${rows}&lead_id=${inIds(part)}` : rows, { next_send_at: at });
}

export type StartResult = { ok: true; warnings: string[] };

type StepRow = { step_order: number; delay_days: number | null; delay_hours: number | null; variants: any; whatsapp_template?: string | null };
const stepsOf = (campaignId: string) => db.get<StepRow[]>(`campaign_steps?campaign_id=${eq(campaignId)}&select=*&order=step_order.asc`);

/** What still has to be written before this channel can start; null when nothing does. */
export function missingIn(channel: OutreachChannel, steps: StepRow[]): string | null {
    if (channel === "whatsapp") return steps.length && steps.every((s) => s.whatsapp_template) ? null : "Choose a template for each WhatsApp message first.";
    if (!steps.length) return "Write the first email first.";
    const versions = (s: StepRow) => (Array.isArray(s.variants) ? s.variants : []) as { subject?: string; body?: string }[];
    const blank = (body?: string) => !String(body || "").replace(/<[^>]*>|&nbsp;/g, "").trim() && !/<img\b/i.test(String(body || ""));
    if (!versions(steps[0]).some((v) => v.subject?.trim())) return "Give the first email a subject first.";
    const empty = steps.findIndex((s) => !versions(s).length || versions(s).some((v) => blank(v.body)));
    return empty < 0 ? null : `Write email ${empty + 1} first: it has no text.`;
}
const unwritten = async (c: TargetCampaign) => missingIn(c.channel, await stepsOf(c.id));

/** Renames the outreach, and with it the two campaigns that still carry its old name. */
export async function renameOutreach(who: Who, id: string, name: string) {
    const o = await ownOutreach(who.workspaceId, id);
    const now = new Date().toISOString();
    await db.update(`outreaches?id=${eq(id)}&workspace_id=${eq(who.workspaceId)}`, { name, updated_at: now });
    for (const c of await campaignsOf(who.workspaceId, id)) {
        const label = c.channel === "email" ? "Email" : "WhatsApp";
        if (c.name === `${o.name} · ${label}`) await db.update(`campaigns?id=${eq(c.id)}&workspace_id=${eq(who.workspaceId)}`, { name: `${name} · ${label}`, updated_at: now });
    }
    return { ok: true };
}

export const RulesInput = z.object({
    daily_limit: z.number().int().min(0).max(5),
    whatsapp_if_email_unopened: z.boolean(),
    /** the day WhatsApp begins, counted from the day the outreach starts */
    whatsapp_start_day: z.number().int().min(1).max(90).optional(),
});

/** The rules that belong to the outreach as a whole; each channel keeps its own hours and messages. */
export async function updateRules(who: Who, id: string, input: z.infer<typeof RulesInput>) {
    const o = await ownOutreach(who.workspaceId, id);
    const unopened = o.channels.length === 2 && input.whatsapp_if_email_unopened;
    const rules: Outreach["rules"] = {
        ...o.rules,
        daily_limit: input.daily_limit,
        whatsapp_if_email_unopened: unopened,
        start_day: { ...o.rules.start_day, ...(input.whatsapp_start_day && o.channels.includes("whatsapp") ? { whatsapp: input.whatsapp_start_day } : {}) },
    };
    await db.update(`outreaches?id=${eq(id)}&workspace_id=${eq(who.workspaceId)}`, { rules, updated_at: new Date().toISOString() });
    // an open can only be seen with tracking on, which a plain-text first email can't carry
    if (unopened) await db.update(`campaigns?outreach_id=${eq(id)}&workspace_id=${eq(who.workspaceId)}&channel=eq.email`, { track_opens: true, text_only_first_touch: false });
    return { ok: true };
}

/** Starts, or resumes, every channel that has someone to send to (or just one). Nothing starts unless all of them can. */
export async function startOutreach(who: Who, id: string, only?: OutreachChannel): Promise<StartResult> {
    const outreach = await ownOutreach(who.workspaceId, id);
    const ws = who.workspaceId;
    const campaigns = (await campaignsOf(ws, id)).filter((c) => !only || c.channel === only);
    if (only && outreach.status === "draft") throw new HttpError(409, "Start the outreach first.");
    const waiting = new Map<string, number>();
    for (const c of campaigns) waiting.set(c.id, await db.count(`campaign_leads?campaign_id=${eq(c.id)}&status=in.(pending,queued,sent)&next_send_at=not.is.null`) + (await db.count(`campaign_leads?campaign_id=${eq(c.id)}&status=eq.pending&next_send_at=is.null`)));
    const live = campaigns.filter((c) => waiting.get(c.id)! > 0 && c.status !== "active");
    if (!live.length) {
        if (!campaigns.some((c) => c.status === "active")) throw new HttpError(409, "Nobody is waiting to be messaged. Add leads first.");
    }
    const warnings: string[] = [];
    for (const c of live) {
        const missing = await unwritten(c);
        if (missing) throw new HttpError(409, missing);
    }
    const whatsapp = live.find((c) => c.channel === "whatsapp");
    if (whatsapp) {
        warnings.push(...(await whatsAppLaunchCheck(ws, whatsapp as any)).warnings);
    }
    const email = live.find((c) => c.channel === "email");
    if (email) {
        const launched = await launchCampaign(createAdminClient(), ws, email.id, { requireUsableInbox: true, requireLeads: true, scopeAccountsToWorkspace: true });
        if (!launched.ok) throw new HttpError(launched.status, `Email can't start yet: ${launched.error}`);
    }
    if (whatsapp) {
        if (outreach.status === "draft") await holdUntilStartDay(whatsapp as any, outreach.rules.start_day?.whatsapp ?? 1);
        await db.update(`campaigns?id=${eq(whatsapp.id)}&workspace_id=${eq(ws)}`, { status: "active", updated_at: new Date().toISOString() });
    }
    const skipped = campaigns.filter((c) => !waiting.get(c.id));
    for (const c of skipped) warnings.push(`Nobody is waiting on ${c.channel === "email" ? "email" : "WhatsApp"}, so it didn't start.`);
    await db.update(`outreaches?id=${eq(id)}&workspace_id=${eq(ws)}`, { status: "active", updated_at: new Date().toISOString() });
    return { ok: true, warnings };
}

export async function pauseOutreach(who: Who, id: string, only?: OutreachChannel) {
    await ownOutreach(who.workspaceId, id);
    const now = new Date().toISOString();
    if (only) {
        for (const c of (await campaignsOf(who.workspaceId, id)).filter((x) => x.channel === only && x.status === "active")) {
            await db.update(`campaigns?id=${eq(c.id)}&workspace_id=${eq(who.workspaceId)}`, { status: "paused", updated_at: now });
        }
        return;
    }
    // the outreach first: its senders check it, so nothing more goes even if a campaign update fails
    await db.update(`outreaches?id=${eq(id)}&workspace_id=${eq(who.workspaceId)}`, { status: "paused", updated_at: now });
    await db.update(`campaigns?outreach_id=${eq(id)}&workspace_id=${eq(who.workspaceId)}&status=eq.active`, { status: "paused", updated_at: now });
}

/** Only a draft can be deleted: once it has sent, its campaigns are the record of what was sent. */
export async function deleteOutreach(who: Who, id: string) {
    const o = await ownOutreach(who.workspaceId, id);
    const campaigns = await campaignsOf(who.workspaceId, id);
    if (o.status !== "draft" || campaigns.some((c) => c.status !== "draft")) throw new HttpError(409, "Only an outreach that hasn't started can be deleted. Pause it instead.");
    for (const c of campaigns) await db.remove(`campaigns?id=${eq(c.id)}&workspace_id=${eq(who.workspaceId)}`);
    await db.remove(`outreaches?id=${eq(id)}&workspace_id=${eq(who.workspaceId)}`);
}

export async function addLeads(who: Who, id: string, ids: string[]) {
    const outreach = await ownOutreach(who.workspaceId, id);
    const ws = who.workspaceId;
    const leadIds = await ownLeads(ws, ids);
    if (!leadIds.length) throw new HttpError(400, "Pick the leads to add.");
    const added: Partial<Record<OutreachChannel, Enrolled>> = {};
    for (const c of await campaignsOf(ws, id)) {
        added[c.channel] = await enrolIntoCampaign(ws, c, leadIds);
        if (outreach.status === "draft" || !added[c.channel]!.added) continue;
        if (c.channel === "whatsapp") await holdUntilStartDay(c as any, outreach.rules.start_day?.whatsapp ?? 1, leadIds);
        // a channel that had finished has work again
        if (outreach.status === "active" && c.status === "completed") await db.update(`campaigns?id=${eq(c.id)}`, { status: "active", updated_at: new Date().toISOString() });
    }
    await markLeads(ws, id, leadIds);
    return { added: summaries(added) };
}

export async function setLeadPaused(who: Who, id: string, leadId: string, paused: boolean) {
    await ownOutreach(who.workspaceId, id);
    const rows = await db.update<unknown[]>(`outreach_leads?outreach_id=${eq(id)}&lead_id=${eq(leadId)}&workspace_id=${eq(who.workspaceId)}`, { paused });
    if (!rows.length) throw new HttpError(404, "That lead isn't in this outreach.");
}

type ListRow = { campaign_id: string; lead_id: string; status: string; sent_at: string | null; replied_at: string | null };

/** People, not rows: someone on both channels counts once. */
export function outreachProgress(rows: Pick<ListRow, "lead_id" | "status" | "sent_at" | "replied_at">[]) {
    const reached = new Set<string>();
    const replied = new Set<string>();
    const optedOut = new Set<string>();
    for (const r of rows) {
        // only a message that went out: a reply on one channel also marks the other, which may have sent nothing
        if (r.sent_at) reached.add(r.lead_id);
        if (r.status === "replied" || r.replied_at) replied.add(r.lead_id);
        if (r.status === "unsubscribed") optedOut.add(r.lead_id);
    }
    // Only count replies from people this outreach actually reached on at least one channel.
    let reachedReplies = 0;
    for (const id of replied) {
        if (reached.has(id)) reachedReplies++;
    }
    return { reached: reached.size, replied: reachedReplies, opted_out: optedOut.size };
}

/** Every enrolment of these campaigns. null when there are too many to count here. */
async function enrolmentsOf(workspaceId: string, campaignIds: string[]): Promise<ListRow[] | null> {
    const rows: ListRow[] = [];
    if (!campaignIds.length) return rows;
    for (let offset = 0; offset < 100_000; offset += 1000) {
        const part = await db.get<ListRow[]>(`campaign_leads?workspace_id=${eq(workspaceId)}&campaign_id=${inIds(campaignIds)}&select=campaign_id,lead_id,status,sent_at,replied_at&order=id.asc&limit=1000&offset=${offset}`);
        rows.push(...part);
        if (part.length < 1000) return rows;
    }
    return null;
}

export async function listOutreaches(workspaceId: string) {
    const rows = await setUp(() => db.get<Outreach[]>(`outreaches?workspace_id=${eq(workspaceId)}&select=*&order=created_at.desc&limit=100`));
    const listed = await Promise.all(rows.map(async (o) => ({ o, campaigns: await campaignsOf(workspaceId, o.id) })));
    const enrolments = await enrolmentsOf(workspaceId, listed.flatMap((l) => l.campaigns.map((c) => c.id)));
    return Promise.all(
        listed.map(async ({ o, campaigns }) => {
            const shown = shownStatus(o.status, campaigns as any);
            const ids = new Set(campaigns.map((c) => c.id));
            return {
                ...o,
                status: shown.status,
                paused_channels: shown.paused,
                leads: await db.count(`outreach_leads?outreach_id=${eq(o.id)}&select=lead_id`),
                progress: enrolments ? outreachProgress(enrolments.filter((e) => ids.has(e.campaign_id))) : null,
            };
        }),
    );
}

const PAGE = 50;

export async function outreachDetail(workspaceId: string, id: string, page = 0) {
    const outreach = await ownOutreach(workspaceId, id);
    const campaigns = await campaignsOf(workspaceId, id);
    const campaignIds = campaigns.map((c) => c.id);
    const [members, total] = await Promise.all([
        db.get<{ lead_id: string; paused: boolean }[]>(`outreach_leads?outreach_id=${eq(id)}&select=lead_id,paused&order=created_at.asc,lead_id.asc&limit=${PAGE}&offset=${page * PAGE}`),
        db.count(`outreach_leads?outreach_id=${eq(id)}&select=lead_id`),
    ]);
    const leadIds = members.map((m) => m.lead_id);
    const [leads, enrolments, counts] = await Promise.all([
        leadIds.length ? db.get<any[]>(`leads?workspace_id=${eq(workspaceId)}&id=${inIds(leadIds)}&select=*`) : Promise.resolve([]),
        leadIds.length && campaignIds.length ? db.get<any[]>(`campaign_leads?campaign_id=${inIds(campaignIds)}&lead_id=${inIds(leadIds)}&select=*`) : Promise.resolve([]),
        Promise.all(
            campaigns.map(async (c) => {
                const n = (status: string) => db.count(`campaign_leads?campaign_id=${eq(c.id)}&status=${status}`);
                const [all, waiting, replied, unsubscribed, failed] = await Promise.all([n("not.is.null"), n("in.(pending,queued)"), n("eq.replied"), n("eq.unsubscribed"), n("eq.failed")]);
                const steps = await stepsOf(c.id);
                return {
                    id: c.id,
                    name: c.name,
                    channel: c.channel,
                    status: c.status,
                    total: all,
                    waiting,
                    replied,
                    unsubscribed,
                    failed,
                    missing: missingIn(c.channel, steps),
                    steps: steps.map((s) => ({
                        delay_days: s.delay_days ?? 0,
                        delay_hours: s.delay_hours ?? 0,
                        title: c.channel === "whatsapp" ? (s.whatsapp_template ?? "") : String(s.variants?.[0]?.subject || ""),
                    })),
                };
            }),
        ),
    ]);
    const byId = new Map(leads.map((l) => [l.id, l]));
    // how many of everyone have no address for a channel, only worked out when somebody is missing from one
    const without = { email: 0, whatsapp: 0 };
    if (counts.some((c) => c.total < total)) {
        const everyone: string[] = [];
        for (let offset = 0; offset < ENROL_LIMIT; offset += 1000) {
            const part = await db.get<{ lead_id: string }[]>(`outreach_leads?outreach_id=${eq(id)}&select=lead_id&order=lead_id.asc&limit=1000&offset=${offset}`);
            everyone.push(...part.map((r) => r.lead_id));
            if (part.length < 1000) break;
        }
        const reach = await addressesOf(workspaceId, everyone);
        without.email = reach.filter((l) => !l.email).length;
        without.whatsapp = reach.filter((l) => !l.phone).length;
    }
    const shown = shownStatus(outreach.status, counts as any);
    return {
        outreach: { ...outreach, status: shown.status, paused_channels: shown.paused },
        campaigns: counts.map((c) => ({ ...c, no_address: without[c.channel as OutreachChannel] })),
        total,
        page,
        page_size: PAGE,
        leads: members.flatMap((m) => {
            const lead = byId.get(m.lead_id);
            if (!lead) return [];
            return [
                {
                    id: m.lead_id,
                    name: [lead.first_name, lead.last_name].filter(Boolean).join(" ") || cleanEmail(lead.email) || lead.phone_e164 || "",
                    company: lead.company ?? null,
                    paused: m.paused,
                    has_email: Boolean(cleanEmail(lead.email)),
                    has_phone: Boolean(lead.phone_e164),
                    email: cleanEmail(lead.email),
                    phone: lead.phone_e164 ?? null,
                    channels: Object.fromEntries(
                        campaigns.map((c) => {
                            const en = enrolments.find((e) => e.campaign_id === c.id && e.lead_id === m.lead_id);
                            return [c.channel, en ? { status: en.status, step: en.current_step_order, next_send_at: en.next_send_at ?? null, note: en.last_error ?? null } : null];
                        }),
                    ) as Partial<Record<OutreachChannel, { status: string; step: number; next_send_at: string | null; note: string | null } | null>>,
                },
            ];
        }),
    };
}

export type TimelineItem = { at: string; channel: OutreachChannel; direction: "outbound" | "inbound"; title: string | null; text: string; status: string | null };

/** Every message to and from one person, on both channels, oldest first. */
export async function leadTimeline(workspaceId: string, id: string, leadId: string) {
    await ownOutreach(workspaceId, id);
    const [member] = await db.get<any[]>(`outreach_leads?outreach_id=${eq(id)}&lead_id=${eq(leadId)}&workspace_id=${eq(workspaceId)}&select=lead_id,paused&limit=1`);
    const [lead] = await db.get<any[]>(`leads?workspace_id=${eq(workspaceId)}&id=${eq(leadId)}&select=*&limit=1`);
    if (!member || !lead) throw new HttpError(404, "That lead isn't in this outreach.");
    const phones = orderedLeadPhones(lead);
    const either = phones.length ? `or=(lead_id.eq.${encodeURIComponent(leadId)},contact.in.(${phones.map((p) => `"${encodeURIComponent(p)}"`).join(",")}))` : `lead_id=${eq(leadId)}`;
    const [emails, whatsapps] = await Promise.all([
        db.get<any[]>(`messages?workspace_id=${eq(workspaceId)}&lead_id=${eq(leadId)}&select=direction,subject,body_text,body_html,received_at&order=received_at.desc&limit=100`),
        db.get<any[]>(`channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&${either}&select=direction,body,status,error,sent_at&order=sent_at.desc&limit=100`),
    ]);
    const texts = await templateTexts(workspaceId, whatsapps.map((m) => m.body));
    const plain = (m: any) => String(m.body_text || String(m.body_html || "").replace(/<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]+>/g, "")).trim().slice(0, 2000);
    const items: TimelineItem[] = [
        ...emails.map((m) => ({ at: m.received_at, channel: "email" as const, direction: m.direction, title: m.subject ?? null, text: plain(m), status: null })),
        ...whatsapps.map((m) => ({ at: m.sent_at, channel: "whatsapp" as const, direction: m.direction, title: null, text: String(readableBody(m.body, texts) ?? ""), status: m.direction === "outbound" ? (m.error ? `failed: ${m.error}` : m.status) : null })),
    ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    return { name: [lead.first_name, lead.last_name].filter(Boolean).join(" "), email: cleanEmail(lead.email), phone: lead.phone_e164 ?? null, paused: member.paused, items };
}

/** What the setup shows about the picked leads before anything is created. */
export async function previewLeads(workspaceId: string, ids: string[]) {
    const leads: any[] = [];
    for (const part of chunks([...new Set(ids)].slice(0, ENROL_LIMIT), 200)) leads.push(...(await db.get<any[]>(`leads?workspace_id=${eq(workspaceId)}&id=${inIds(part)}&select=*`)));
    const screened = await screenLeads(restStore, workspaceId, leads);
    const email = leads.filter((l) => cleanEmail(l.email));
    const phone = leads.filter((l) => l.phone_e164);
    return {
        total: leads.length,
        email: email.length,
        phone: phone.length,
        both: leads.filter((l) => cleanEmail(l.email) && l.phone_e164).length,
        blocked: screened.blocked.size,
        replied: screened.replied.size,
        shared_numbers: screened.sharedPhones.size,
    };
}
