/**
 * WhatsApp sequences, on the shared campaign tables (campaigns.channel = 'whatsapp').
 *
 * A step is an approved template plus the values for its {{1}}…{{n}} placeholders, which may use the
 * lead's fields ({{first_name}}, {{company}}…). Each enrolment (campaign_leads) carries the step it is
 * on and when it is due (next_send_at); null next_send_at means it has nothing more to send.
 *
 * runWhatsAppCampaignPass() is called by the scheduled tick. It sends due steps inside each campaign's
 * days and hours, with its waits between messages and its own limit, never more than the business's daily
 * Meta limit (slower, or not at all, while Meta rates the number poorly), claims each enrolment before sending
 * so two ticks can't send it twice, and leaves replies, opt-outs and stop-on-reply to the webhook,
 * which already sets those enrolments to replied or unsubscribed.
 */
import { isAiParam, resolveParamValue } from "./variables";
import { deadNumbers, noNumberLeft } from "./dead-numbers";
import { nextPhoneToTry, orderedLeadPhones, shouldTryNextPhone, type AlternatePhone } from "./multi-phone";
import { stepValuesForLead } from "./ai-variables";
import { takeAiTurn } from "./ai-limits";
import { loadAiSetup } from "./ai-reply";
import { applyCampaignAi, loadCampaignAi } from "./campaign-ai";
import { loadCampaignSchedule } from "./campaign-schedule";
import { leadClock } from "./lead-hours";
import { CAMPAIGN_TIME, hoursFor, inHours, type CampaignSchedule } from "./country-hours";
import { FAST, turn, windowMinutes, type Limit } from "./pacing";
import { endMoment, sendingDayStart, startMoment, stepDueAt, stepHours, type StepTiming } from "./timing";
import { db, eq } from "@/lib/supabase/admin";
import { sendWhatsApp } from "./send";
import { defaultOf, type WhatsAppConnectionRow } from "./connections";
import { describeFailure, type FailureInfo } from "./failures";
import { dailyLimitForTier, ratingOf, roomLeft, sharedLimit, sharingLimit } from "./protection";
import { sendingRules, type SendingRules } from "./opt-in";
import { isSendIf, meetsCondition, versionB, versionFor } from "./step-options";
import { activeHolds } from "./holds";
import { mayContact, type MayContact } from "@/lib/outreach/contact";
import { restStore } from "@/lib/outreach/store";

/** Automatic retries per step for failures Meta says can pass (rate limits, outages…). */
export const MAX_AUTO_RETRIES = 3;
const NEW_COLUMNS = ["retry_count", "failure_code", "failure_category", "tried_phones", "delivered_phone"];

/** Updates an enrolment; before the failure-handling migration runs, the new columns are left out. */
export async function updateEnrolment(filter: string, patch: Record<string, unknown>) {
    try {
        return await db.update<{ id: string }[]>(`campaign_leads?${filter}`, patch);
    } catch (e: any) {
        if (!/retry_count|failure_code|failure_category|tried_phones|delivered_phone/.test(String(e?.message))) throw e;
        const rest = Object.fromEntries(Object.entries(patch).filter(([k]) => !NEW_COLUMNS.includes(k)));
        return db.update<{ id: string }[]>(`campaign_leads?${filter}`, rest);
    }
}

/**
 * What happens to an enrolment whose step failed: try the same step again later when Meta says a
 * retry can work (up to MAX_AUTO_RETRIES), otherwise mark it failed with the reason for the person.
 */
export function failurePatch(info: FailureInfo, en: { status: string; retry_count?: number | null; current_step_order: number }, now = Date.now()) {
    const retries = en.retry_count ?? 0;
    const base = { failure_code: info.code, failure_category: info.category, last_error: info.reason.slice(0, 500), current_step_order: en.current_step_order, updated_at: new Date(now).toISOString() };
    if (info.retryAfterHours !== null && retries < MAX_AUTO_RETRIES) {
        return {
            ...base,
            status: en.current_step_order > 1 ? "sent" : "pending",
            retry_count: retries + 1,
            next_send_at: new Date(now + info.retryAfterHours * 3600_000).toISOString(),
        };
    }
    return { ...base, status: "failed", next_send_at: null };
}

export type WhatsAppStep = StepTiming & {
    id: string;
    campaign_id: string;
    step_order: number;
    delay_days: number;
    delay_hours: number;
    whatsapp_template: string | null;
    whatsapp_language: string | null;
    whatsapp_params: string[] | null;
    /** [second version] when the step compares two messages */
    variants?: unknown;
    /** who gets it; null means everyone who is still in the sequence */
    whatsapp_send_if?: string | null;
};

export type WhatsAppCampaign = {
    id: string;
    workspace_id: string;
    name: string;
    status: string;
    timezone: string | null;
    send_days: string[] | null;
    send_window_start: string | null;
    send_window_end: string | null;
    /** the number this campaign sends from (9_multiple_numbers.sql); null means the default number */
    whatsapp_connection_id?: string | null;
    stop_on_reply?: boolean | null;
    /** set when this campaign is one channel of an Outreach (20270121_outreach.sql) */
    outreach_id?: string | null;
};

type LeadRow = {
    id: string;
    first_name: string | null;
    last_name: string | null;
    company: string | null;
    job_title: string | null;
    email: string | null;
    phone_e164: string | null;
    phone_numbers?: Array<AlternatePhone | string> | null;
    whatsapp_status?: string | null;
    custom_fields: Record<string, unknown> | null;
};

export const MERGE_FIELDS = ["first_name", "last_name", "full_name", "company", "job_title", "email"] as const;

/** Fills {{first_name}}-style tags (and upload columns, by any name) from the lead without a hidden "there" word. */
export function renderParam(template: string, lead: Partial<LeadRow>): string {
    const res = resolveParamValue(template, lead);
    return res.ok ? res.value : "";
}

/** Is the campaign allowed to send now, by its own time zone, days and hours? */
export function inSendWindow(c: Pick<WhatsAppCampaign, "timezone" | "send_days" | "send_window_start" | "send_window_end">, now = new Date()): boolean {
    return inHours(hoursFor(CAMPAIGN_TIME, c, null), [c.timezone || "UTC"], now);
}

export { dailyLimitForTier };

/** How long a sent message may be on its way before it no longer holds a place in a limit on delivered ones. */
const ARRIVING_MS = 15 * 60_000;

/** What is left of a campaign's own limit, for its sending day or the last hour. */
async function limitLeft(campaign: WhatsAppCampaign, limit: Limit, now: Date): Promise<number> {
    const since = limit.per === "hour" ? new Date(now.getTime() - 3600_000) : sendingDayStart(campaign.timezone || "UTC", hoursFor(CAMPAIGN_TIME, campaign, null), now);
    const sent = (filter: string, from: Date) => db.count(`channel_messages?workspace_id=${eq(campaign.workspace_id)}&campaign_id=${eq(campaign.id)}&channel=eq.whatsapp&direction=eq.outbound&message_type=eq.template&${filter}&sent_at=gte.${encodeURIComponent(from.toISOString())}`);
    if (limit.count === "sent") return Math.max(0, limit.max - (await sent("status=neq.failed", since)));
    // one still on its way may arrive: it counts for a while, so the limit isn't passed by those
    const [arrived, onTheWay] = await Promise.all([sent("status=in.(delivered,read,replied)", since), sent("status=in.(queued,sent)", new Date(Math.max(since.getTime(), now.getTime() - ARRIVING_MS)))]);
    return Math.max(0, limit.max - arrived - onTheWay);
}

/** When the campaign's last message went out, whatever came of it. */
async function lastSentAt(campaign: WhatsAppCampaign): Promise<string | null> {
    const [m] = await db.get<{ sent_at: string }[]>(`channel_messages?workspace_id=${eq(campaign.workspace_id)}&campaign_id=${eq(campaign.id)}&channel=eq.whatsapp&direction=eq.outbound&message_type=eq.template&select=sent_at&order=sent_at.desc&limit=1`);
    return m?.sent_at ?? null;
}

export type CampaignPassResult = { campaigns: number; sent: number; failed: number; held: number; completed: number; skipped: string[]; retrying?: number; paused?: string[]; /** steps passed over because of their "only send if" rule */ notNeeded?: number };

/** The different people a business already wrote to first in the last 24 hours, up to its limit. */
async function writtenTo(scope: string, limit: number): Promise<Set<string>> {
    const people = new Set<string>();
    // without a limit there is nothing to count
    if (limit >= 100_000) return people;
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    for (let offset = 0; offset < 100_000 && people.size < limit; offset += 1000) {
        const rows = await db.get<{ contact: string | null; id?: string }[]>(
            `channel_messages?${scope}&channel=eq.whatsapp&direction=eq.outbound&message_type=eq.template&status=neq.failed&sent_at=gte.${encodeURIComponent(since)}&select=id,contact&order=sent_at.desc&limit=1000&offset=${offset}`,
        );
        for (const r of rows) people.add(r.contact ?? r.id ?? String(people.size));
        if (rows.length < 1000) break;
    }
    return people;
}

/** What a person did with the campaign messages they got: read the last one, clicked any of them. */
async function theyDid(enrolmentId: string, needClicks: boolean): Promise<{ read: boolean; clicked: boolean }> {
    const [last, click] = await Promise.all([
        db.get<{ status: string | null }[]>(`channel_messages?campaign_lead_id=${eq(enrolmentId)}&channel=eq.whatsapp&direction=eq.outbound&message_type=eq.template&status=neq.failed&select=status&order=sent_at.desc&limit=1`),
        needClicks ? db.get<{ token: string }[]>(`whatsapp_links?campaign_lead_id=${eq(enrolmentId)}&clicks=gt.0&select=token&limit=1`) : Promise.resolve([]),
    ]);
    return { read: last[0]?.status === "read" || last[0]?.status === "replied", clicked: click.length > 0 };
}

/** Failures that would hit every lead the same way: the campaign pauses instead. */
export const CAMPAIGN_WIDE = new Set(["account", "billing", "template"]);

export async function runWhatsAppCampaignPass(opts: { deadlineMs?: number; maxSends?: number; workspaceId?: string } = {}): Promise<CampaignPassResult> {
    const result: CampaignPassResult = { campaigns: 0, sent: 0, failed: 0, held: 0, completed: 0, skipped: [] };
    const deadline = opts.deadlineMs ?? Date.now() + 60_000;
    let budget = opts.maxSends ?? 300;

    const campaigns = await db
        .get<WhatsAppCampaign[]>(
            `campaigns?channel=eq.whatsapp&status=eq.active${opts.workspaceId ? `&workspace_id=${eq(opts.workspaceId)}` : ""}&select=*&limit=500`,
        )
        .catch((e) => {
            // before the migration runs there is no channel column: nothing to send
            if (/channel/.test(String(e?.message))) return [] as WhatsAppCampaign[];
            throw e;
        });
    result.campaigns = campaigns.length;
    if (campaigns.length) await releaseStuckClaims(campaigns.map((c) => c.id));

    // Meta's daily limit belongs to the business portfolio: its numbers share it, so what they sent in the
    // last 24 hours is counted together and carried across campaigns
    const connsByWorkspace = new Map<string, WhatsAppConnectionRow[]>();
    const sentToByPortfolio = new Map<string, Set<string>>();
    const rulesByWorkspace = new Map<string, SendingRules>();
    const numberFor = async (c: WhatsAppCampaign) => {
        if (!connsByWorkspace.has(c.workspace_id)) {
            connsByWorkspace.set(c.workspace_id, await db.get<WhatsAppConnectionRow[]>(`whatsapp_connections?workspace_id=${eq(c.workspace_id)}&select=*&order=connected_at.desc`).catch(() => []));
        }
        const all = connsByWorkspace.get(c.workspace_id)!;
        const live = all.filter((x) => x.status === "active");
        const conn = c.whatsapp_connection_id ? (live.find((x) => x.id === c.whatsapp_connection_id) ?? null) : defaultOf(live);
        return { conn, all };
    };
    const roomFor = async (conn: WhatsAppConnectionRow | null, all: WhatsAppConnectionRow[], workspaceId: string, rules: SendingRules) => {
        const sharing = conn ? sharingLimit(conn, all) : [];
        const key = conn ? sharing.map((n) => n.id).sort().join(",") : `shared:${workspaceId}`;
        const limit = conn ? sharedLimit(sharing) : dailyLimitForTier(null);
        let people = sentToByPortfolio.get(key);
        if (!people) {
            const scope = conn ? `connection_id=in.(${sharing.map((n) => encodeURIComponent(n.id)).join(",")})` : `workspace_id=${eq(workspaceId)}`;
            people = await writtenTo(scope, limit);
            sentToByPortfolio.set(key, people);
        }
        return { people, ...roomLeft({ limit, used: people.size, rating: ratingOf(conn?.quality_rating), protect: rules.protectRating }) };
    };

    for (const campaign of campaigns) {
        if (Date.now() > deadline || budget <= 0) break;
        let schedule: CampaignSchedule;
        try {
            schedule = await loadCampaignSchedule(campaign.workspace_id, campaign.id);
        } catch (e: any) {
            // without its hours nothing goes out: the next run tries again
            console.error("[whatsapp] campaign hours:", e?.message);
            result.skipped.push(`${campaign.id}:hours_unavailable`);
            continue;
        }
        const clockNow = new Date();
        const zone = campaign.timezone || "UTC";
        const hours = hoursFor(CAMPAIGN_TIME, campaign, null);
        if (schedule.end_date && clockNow >= endMoment(schedule.end_date, zone, hours)) {
            result.skipped.push(`${campaign.id}:ended`);
            continue;
        }
        // on local time each lead's own start is worked out below
        if (!schedule.lead_time && schedule.start_date && clockNow < startMoment(schedule.start_date, zone, hours)) {
            result.skipped.push(`${campaign.id}:starts_later`);
            continue;
        }
        if (!schedule.lead_time && !inSendWindow(campaign)) {
            result.skipped.push(`${campaign.id}:outside_window`);
            continue;
        }
        const { conn: number, all: numbers } = await numberFor(campaign);
        if (campaign.whatsapp_connection_id && !number) {
            await db.update(`campaigns?id=${eq(campaign.id)}`, { status: "paused", updated_at: new Date().toISOString() }).catch(() => undefined);
            result.paused = [...(result.paused ?? []), campaign.id];
            result.skipped.push(`${campaign.id}:number_unavailable`);
            continue;
        }
        let rules = rulesByWorkspace.get(campaign.workspace_id);
        let room: Awaited<ReturnType<typeof roomFor>>;
        try {
            if (!rules) rulesByWorkspace.set(campaign.workspace_id, (rules = await sendingRules(campaign.workspace_id)));
            room = await roomFor(number, numbers, campaign.workspace_id, rules);
        } catch (e: any) {
            // not knowing the rules or what already went out, nothing is sent
            console.error("[whatsapp] sending room:", e?.message);
            result.skipped.push(`${campaign.id}:limit_unavailable`);
            continue;
        }
        let { left } = room;
        if (left <= 0) {
            result.skipped.push(`${campaign.id}:${room.why ?? "daily_limit"}`);
            continue;
        }

        // how many this minute, by the wait between messages and the campaign's own limit
        let turnLeft = Infinity;
        try {
            const pace = schedule.pace ?? FAST;
            if (pace.mode !== "fast") turnLeft = turn({ pace, limit: schedule.limit, window: windowMinutes(hours), last: await lastSentAt(campaign), campaignId: campaign.id, now: clockNow });
            if (turnLeft > 0 && schedule.limit) turnLeft = Math.min(turnLeft, await limitLeft(campaign, schedule.limit, clockNow));
        } catch (e: any) {
            // not knowing what went out already, sending more could break the limit
            console.error("[whatsapp] campaign pace:", e?.message);
            result.skipped.push(`${campaign.id}:pace_unavailable`);
            continue;
        }
        if (turnLeft <= 0) {
            result.skipped.push(`${campaign.id}:paced`);
            continue;
        }

        const steps = await db.get<WhatsAppStep[]>(
            `campaign_steps?campaign_id=${eq(campaign.id)}&channel=eq.whatsapp&select=*&order=step_order.asc`,
        );
        if (!steps.length) continue;

        const { due, leads, waiting } = await dueNow(campaign, schedule, steps, Math.min(turnLeft < 20 ? 20 : 100, budget, left), deadline);
        if (!due.length) {
            if (waiting) result.skipped.push(`${campaign.id}:outside_local_hours`);
            else if (await finishIfDone(campaign.id)) result.completed++;
            continue;
        }
        const leadById = new Map(leads.map((l) => [l.id, l]));
        // numbers a send has already shown aren't on WhatsApp, the second and third ones too
        const dead = await deadNumbers(campaign.workspace_id, leads.flatMap((l) => orderedLeadPhones(l))).catch((e) => {
            // the failure of the send itself still moves on to the next number
            console.error("[whatsapp] known numbers:", e?.message);
            return new Set<string>();
        });
        const holds = await activeHolds(campaign.workspace_id, leads.flatMap((l) => orderedLeadPhones(l)));
        // AI-written values need the template's text around them
        const needsAi = steps.some((st) => [...(st.whatsapp_params ?? []), ...(versionB(st.variants)?.params ?? [])].some(isAiParam));
        const bodies = new Map<string, string>();
        if (needsAi) {
            const rows = await db
                .get<{ name: string; language: string; body_text: string | null }[]>(`whatsapp_templates?workspace_id=${eq(campaign.workspace_id)}&select=name,language,body_text`)
                .catch(() => []);
            for (const r of rows) if (r.body_text) bodies.set(`${r.name}|${r.language}`, r.body_text);
        }
        let aiSetup: Awaited<ReturnType<typeof applyCampaignAi>> | undefined;
        try {
            if (needsAi) aiSetup = await applyCampaignAi(await loadAiSetup(campaign.workspace_id), await loadCampaignAi(campaign.workspace_id, campaign.id), campaign.workspace_id);
        } catch (e: any) {
            // nothing is claimed yet, so the next run picks this campaign up again
            console.error("[whatsapp] campaign AI setup:", e?.message);
            result.skipped.push(`${campaign.id}:ai_setup_unavailable`);
            continue;
        }

        for (const en of due) {
            if (Date.now() > deadline || budget <= 0 || left <= 0 || turnLeft <= 0) break;
            // paused or stopped while this run was going: nothing more goes out
            const [live] = await db.get<{ status: string }[]>(`campaigns?id=${eq(campaign.id)}&select=status&limit=1`);
            if (live?.status !== "active") {
                result.skipped.push(`${campaign.id}:not_active`);
                break;
            }
            const base = steps.find((s) => s.step_order === en.current_step_order);
            // the step as this person gets it: half of them get the second version when there is one
            const second = base ? versionB(base.variants) : null;
            const version = second ? versionFor(en.id, base!.step_order) : null;
            const step = base && version === "b" ? { ...base, whatsapp_template: second!.template, whatsapp_language: second!.language, whatsapp_params: second!.params } : base;
            const now = new Date().toISOString();
            if (!step || !step.whatsapp_template) {
                await updateEnrolment(`id=${eq(en.id)}`, { next_send_at: null, updated_at: now });
                continue;
            }
            // claim: only one tick moves an enrolment from its current state
            const claimed = await db.update<{ id: string }[]>(`campaign_leads?id=${eq(en.id)}&status=eq.${en.status}&next_send_at=lte.${encodeURIComponent(now)}`, {
                status: "queued",
                updated_at: now,
            });
            if (!claimed.length) continue;

            const lead = leadById.get(en.lead_id);
            if (!lead?.phone_e164) {
                await updateEnrolment(`id=${eq(en.id)}`, { status: "failed", next_send_at: null, failure_category: "invalid", last_error: "This lead has no WhatsApp number.", updated_at: now });
                result.failed++;
                continue;
            }
            // what Meta told us earlier about the lead's first number: don't send to it again. A number that
            // can't get WhatsApp still leaves the lead's other numbers to try; an opt-out stops them all.
            const triedPhones = Array.isArray(en.tried_phones) ? [...en.tried_phones] : [];
            const firstNumberDead = shouldTryNextPhone(lead.whatsapp_status);
            if (firstNumberDead && !triedPhones.includes(lead.phone_e164)) triedPhones.push(lead.phone_e164);
            const numbers = orderedLeadPhones(lead);
            for (const n of numbers) if (dead.has(n) && !triedPhones.includes(n)) triedPhones.push(n);
            const otherNumberLeft = firstNumberDead && nextPhoneToTry(lead, triedPhones) !== null;
            if (nextPhoneToTry(lead, triedPhones) === null) {
                // every number is known not to work: stop here, with nothing sent
                await updateEnrolment(`id=${eq(en.id)}`, { status: "failed", next_send_at: null, failure_code: 131026, failure_category: "not_on_whatsapp", last_error: noNumberLeft(numbers.length), tried_phones: triedPhones, updated_at: now });
                result.failed++;
                continue;
            }
            if (lead.whatsapp_status && lead.whatsapp_status !== "reachable" && !otherNumberLeft) {
                const info = describeFailure(lead.whatsapp_status === "not_on_whatsapp" ? 131026 : lead.whatsapp_status === "marketing_opt_out" ? 131050 : null, lead.whatsapp_status === "invalid" ? "isn't a valid WhatsApp number" : null);
                await updateEnrolment(`id=${eq(en.id)}`, { status: "failed", next_send_at: null, failure_code: info.code, failure_category: info.category, last_error: info.reason, updated_at: now });
                result.failed++;
                continue;
            }
            // a person took over this conversation
            const hold = orderedLeadPhones(lead).map((n) => holds.get(n)).find(Boolean);
            if (hold) {
                await updateEnrolment(
                    `id=${eq(en.id)}`,
                    hold.until
                        ? { status: en.status, next_send_at: hold.until, last_error: "Paused while a person handles the conversation.", updated_at: now }
                        : { status: "failed", next_send_at: null, failure_category: "handoff", last_error: "Outreach stopped by a person for this contact.", updated_at: now },
                );
                result.held++;
                continue;
            }

            // the rules every channel shares: opted out, replied, taken over, paused, today's limit
            let may: MayContact;
            try {
                may = await mayContact(restStore, {
                    workspaceId: campaign.workspace_id,
                    channel: "whatsapp",
                    leadId: lead.id,
                    email: lead.email,
                    phone: nextPhoneToTry(lead, triedPhones) || lead.phone_e164,
                    enrolledAt: en.created_at,
                    stopOnReply: campaign.stop_on_reply,
                    outreachId: campaign.outreach_id,
                    timezone: campaign.timezone,
                });
            } catch (e: any) {
                // not knowing whether they may be contacted, nothing is sent
                console.error("[whatsapp] may contact:", e?.message);
                await updateEnrolment(`id=${eq(en.id)}&status=eq.queued`, { status: en.status, next_send_at: new Date(Date.now() + 3600_000).toISOString(), last_error: "Couldn't check whether this person may be messaged. It tries again in an hour.", updated_at: now });
                result.held++;
                continue;
            }
            if (!may.ok) {
                const row = `id=${eq(en.id)}&status=eq.queued`;
                if (may.reason === "opted_out") await updateEnrolment(row, { status: "unsubscribed", next_send_at: null, last_error: may.message, updated_at: now });
                else if (may.reason === "replied") await updateEnrolment(row, { status: "replied", next_send_at: null, last_error: may.message, updated_at: now });
                else if (may.reason === "not_needed") {
                    const after = steps.find((x) => x.step_order === en.current_step_order + 1);
                    await updateEnrolment(row, { status: "sent", current_step_order: en.current_step_order + 1, next_send_at: after ? stepDueAt(after) : null, last_error: may.message, updated_at: now });
                    result.notNeeded = (result.notNeeded ?? 0) + 1;
                    continue;
                } else if (may.reason === "bad_address") await updateEnrolment(row, { status: "failed", next_send_at: null, last_error: may.message, updated_at: now });
                else {
                    // held, paused or today's message is used up: the same step, later
                    const later = may.until ?? new Date(Date.now() + (may.reason === "paused" ? 1 : 24) * 3600_000).toISOString();
                    await updateEnrolment(row, { status: en.status, next_send_at: later, last_error: may.message, updated_at: now });
                }
                result.held++;
                continue;
            }

            // a follow-up with "only send if": someone it isn't for moves on to the step after
            if (step.step_order > 1 && isSendIf(step.whatsapp_send_if)) {
                let did: { read: boolean; clicked: boolean };
                try {
                    did = await theyDid(en.id, step.whatsapp_send_if === "clicked" || step.whatsapp_send_if === "not_clicked");
                } catch (e: any) {
                    console.error("[whatsapp] step condition:", e?.message);
                    await updateEnrolment(`id=${eq(en.id)}&status=eq.queued`, { status: en.status, next_send_at: new Date(Date.now() + 3600_000).toISOString(), updated_at: now });
                    continue;
                }
                if (!meetsCondition(step.whatsapp_send_if, did)) {
                    const after = steps.find((x) => x.step_order === step.step_order + 1);
                    await updateEnrolment(`id=${eq(en.id)}&status=eq.queued`, { status: "sent", current_step_order: step.step_order + 1, next_send_at: after ? stepDueAt(after) : null, last_error: null, updated_at: now });
                    result.notNeeded = (result.notNeeded ?? 0) + 1;
                    continue;
                }
            }

            const stepParams = step.whatsapp_params ?? [];
            let bodyParams: string[];
            if (stepParams.some(isAiParam)) {
                // a send that keeps failing must not keep paying for new lines (ai-limits.ts)
                const tries = await takeAiTurn(campaign.workspace_id, "lineTries", `${en.id}:${step.step_order}`);
                const room = tries.ok ? await takeAiTurn(campaign.workspace_id, "lines") : tries;
                if (!room.ok) {
                    await updateEnrolment(`id=${eq(en.id)}`, {
                        status: en.status,
                        next_send_at: new Date(Date.now() + 6 * 3600_000).toISOString(),
                        last_error: tries.ok ? "Today's limit of AI-written lines is used up. It goes on tomorrow." : "The AI line was tried several times for this person today. It tries again later.",
                        updated_at: now,
                    });
                    result.retrying = (result.retrying ?? 0) + 1;
                    continue;
                }
                const vals = await stepValuesForLead({ workspaceId: campaign.workspace_id, lead, params: stepParams, templateBody: bodies.get(`${step.whatsapp_template}|${step.whatsapp_language || "en"}`) ?? null, setup: aiSetup });
                if (!vals.ok && vals.skip) {
                    // the lead lacks something the message needs: waiting won't bring it
                    await updateEnrolment(`id=${eq(en.id)}`, { status: "failed", next_send_at: null, failure_category: "missing_field", last_error: vals.error, updated_at: now });
                    result.failed++;
                    continue;
                }
                if (!vals.ok) {
                    // nothing half-written goes out: try this lead again in an hour
                    await updateEnrolment(`id=${eq(en.id)}`, { status: en.status, next_send_at: new Date(Date.now() + 3600_000).toISOString(), last_error: vals.error, updated_at: now });
                    result.retrying = (result.retrying ?? 0) + 1;
                    continue;
                }
                bodyParams = vals.values;
            } else {
                bodyParams = [];
                let skipReason: string | null = null;
                for (const p of stepParams) {
                    const resolved = resolveParamValue(p, lead, stepParams);
                    if (!resolved.ok) {
                        skipReason = resolved.reason;
                        break;
                    }
                    bodyParams.push(resolved.value);
                }
                if (skipReason) {
                    await updateEnrolment(`id=${eq(en.id)}`, {
                        status: "failed",
                        next_send_at: null,
                        failure_category: "missing_field",
                        last_error: skipReason,
                        updated_at: now,
                    });
                    result.failed++;
                    continue;
                }
            }

            const targetPhone = nextPhoneToTry(lead, triedPhones) || lead.phone_e164;

            const res = await sendWhatsApp({
                workspaceId: campaign.workspace_id,
                connectionId: number?.id ?? null,
                to: targetPhone,
                template: {
                    name: step.whatsapp_template,
                    language: step.whatsapp_language || "en",
                    bodyParams,
                },
                leadId: lead.id,
                campaignId: campaign.id,
                campaignLeadId: en.id,
                contactName: [lead.first_name, lead.last_name].filter(Boolean).join(" ") || null,
                meta: { step_order: step.step_order, ...(version ? { variant: version } : {}) },
            });
            budget--;
            turnLeft--;

            // a reply or STOP that came in during the send has already moved the enrolment on: keep that
            const claimedRow = `id=${eq(en.id)}&status=eq.queued`;
            if (res.ok) {
                // someone already written to today doesn't use another place in Meta's limit
                if (!room.people.has(targetPhone)) {
                    room.people.add(targetPhone);
                    left--;
                }
                result.sent++;
                const next = steps.find((s) => s.step_order === step.step_order + 1);
                await updateEnrolment(claimedRow, {
                    status: "sent",
                    sent_at: now,
                    last_error: null,
                    failure_code: null,
                    failure_category: null,
                    retry_count: 0,
                    current_step_order: step.step_order + 1,
                    next_send_at: next ? stepDueAt(next) : null,
                    delivered_phone: targetPhone,
                    ...(triedPhones.length ? { tried_phones: triedPhones } : {}),
                    updated_at: now,
                });
            } else if (res.code === "opted_out") {
                await updateEnrolment(claimedRow, { status: "unsubscribed", next_send_at: null, failure_category: "marketing_opt_out", last_error: res.error, updated_at: now });
                result.failed++;
            } else if (res.code === "not_configured") {
                // the number needs attention: put it back and try again in an hour
                await updateEnrolment(claimedRow, { status: en.status, next_send_at: new Date(Date.now() + 3600_000).toISOString(), failure_category: "account", last_error: res.error, updated_at: now });
                result.held++;
                // with AI lines, trying the next lead next minute would pay for another line each time
                if (needsAi) await db.update(`campaign_leads?id=in.(${due.map((d) => encodeURIComponent(d.id)).join(",")})&status=in.(pending,sent)`, { next_send_at: new Date(Date.now() + 3600_000).toISOString() }).catch(() => undefined);
                break;
            } else if (res.code === "template_unsupported") {
                // the template itself, so every lead would fail: keep this lead's place and pause the campaign
                await updateEnrolment(claimedRow, { status: en.status, next_send_at: now, failure_category: "template", last_error: res.error, updated_at: now });
                await db.update(`campaigns?id=${eq(campaign.id)}&status=eq.active`, { status: "paused", updated_at: now });
                result.paused = [...(result.paused ?? []), `${campaign.id}:template`];
                break;
            } else {
                const info = describeFailure(res.metaCode ?? null, res.error);
                if (info.stopLead && shouldTryNextPhone(info.category)) {
                    const updatedTried = triedPhones.includes(targetPhone) ? triedPhones : [...triedPhones, targetPhone];
                    const nextPhone = nextPhoneToTry(lead, updatedTried);
                    dead.add(targetPhone);
                    if (!nextPhone) {
                        await updateEnrolment(claimedRow, { ...failurePatch(info, en), last_error: noNumberLeft(numbers.length), tried_phones: updatedTried });
                        result.failed++;
                        continue;
                    }
                    await updateEnrolment(claimedRow, {
                        status: en.status,
                        next_send_at: now,
                        tried_phones: updatedTried,
                        last_error: `${targetPhone} isn't on WhatsApp. Trying ${nextPhone} next.`,
                        updated_at: now,
                    });
                    result.retrying = (result.retrying ?? 0) + 1;
                    continue;
                }
                if (CAMPAIGN_WIDE.has(info.category)) {
                    // a problem with the number, billing or the template would fail every lead the same way:
                    // keep this lead's place, pause the campaign and say why
                    await updateEnrolment(claimedRow, { status: en.status, next_send_at: now, failure_code: info.code, failure_category: info.category, last_error: info.reason, updated_at: now });
                    await db.update(`campaigns?id=${eq(campaign.id)}&status=eq.active`, { status: "paused", updated_at: now });
                    result.paused = [...(result.paused ?? []), `${campaign.id}:${info.category}`];
                    break;
                }
                const patch = failurePatch(info, en);
                await updateEnrolment(claimedRow, patch);
                if (patch.status === "failed") result.failed++;
                else result.retrying = (result.retrying ?? 0) + 1;
            }
        }
    }
    return result;
}

type DueRow = { id: string; lead_id: string; status: string; created_at?: string | null; current_step_order: number; retry_count?: number | null; tried_phones?: string[] | null };

/**
 * The enrolments to send now, with their leads. On each lead's local time, or for steps with days, hours
 * or a date of their own, those whose time isn't now get the moment theirs comes, so they don't hold up
 * the others, and the page can say when they go out.
 */
async function dueNow(campaign: WhatsAppCampaign, schedule: CampaignSchedule, steps: WhatsAppStep[], want: number, deadline: number): Promise<{ due: DueRow[]; leads: LeadRow[]; waiting: number }> {
    const page = (limit: number) =>
        db.get<DueRow[]>(`campaign_leads?campaign_id=${eq(campaign.id)}&status=in.(pending,sent)&next_send_at=lte.${encodeURIComponent(new Date().toISOString())}&select=*&order=next_send_at.asc&limit=${limit}`);
    const leadsOf = async (rows: DueRow[]) => {
        const ids = [...new Set(rows.map((d) => d.lead_id))];
        const out: LeadRow[] = [];
        for (let i = 0; i < ids.length; i += 100) out.push(...(await db.get<LeadRow[]>(`leads?id=in.(${ids.slice(i, i + 100).map(encodeURIComponent).join(",")})&select=*`)));
        return out;
    };
    if (!schedule.lead_time && !steps.some((s) => stepHours(s) || s.schedule_mode === "exact")) {
        const due = await page(want);
        return { due, leads: due.length ? await leadsOf(due) : [], waiting: 0 };
    }

    const now = new Date();
    const clock = leadClock(schedule, campaign, now);
    let waiting = 0;
    // each round moves the ones outside their hours out of the way, so the next round sees others
    for (let round = 0; round < 10; round++) {
        const rows = await page(500);
        if (!rows.length) return { due: [], leads: [], waiting };
        const leads = await leadsOf(rows);
        const byId = new Map(leads.map((l) => [l.id, l]));
        const due: DueRow[] = [];
        const later = new Map<string, string[]>();
        for (const r of rows) {
            const lead = byId.get(r.lead_id);
            const at = lead ? clock(lead, steps.find((s) => s.step_order === r.current_step_order)) : null;
            // a lead that is gone is handled by the sender, which says so on the enrolment
            if (!at || at.now) due.push(r);
            else {
                // hours that never come (every day off) are looked at again tomorrow
                const next = (at.next ?? new Date(now.getTime() + 86_400_000)).toISOString();
                later.set(next, [...(later.get(next) ?? []), r.id]);
            }
        }
        for (const [next, ids] of later) {
            for (let i = 0; i < ids.length; i += 100) {
                await db.update(`campaign_leads?id=in.(${ids.slice(i, i + 100).map(encodeURIComponent).join(",")})&status=in.(pending,sent)`, { next_send_at: next });
            }
            waiting += ids.length;
        }
        if (due.length || Date.now() > deadline) return { due: due.slice(0, want), leads, waiting };
    }
    return { due: [], leads: [], waiting };
}

/**
 * An enrolment claimed by a tick that died before recording the result. Whether its message went out
 * can't be known, so it isn't sent again: it is marked failed with a note for a person to check.
 */
async function releaseStuckClaims(campaignIds: string[]) {
    const before = new Date(Date.now() - 30 * 60_000).toISOString();
    await db
        .update(`campaign_leads?campaign_id=in.(${campaignIds.map(encodeURIComponent).join(",")})&status=eq.queued&updated_at=lt.${encodeURIComponent(before)}`, {
            status: "failed",
            next_send_at: null,
            last_error: "Sending was interrupted. Check the conversation before sending again.",
            updated_at: new Date().toISOString(),
        })
        .catch(() => undefined);
}

/** Marks a campaign completed once no enrolment has anything left to send. */
async function finishIfDone(campaignId: string): Promise<boolean> {
    const [total, open] = await Promise.all([
        db.count(`campaign_leads?campaign_id=${eq(campaignId)}`),
        db.count(`campaign_leads?campaign_id=${eq(campaignId)}&next_send_at=not.is.null&status=in.(pending,queued,sent)`),
    ]);
    if (!total || open) return false;
    await db.update(`campaigns?id=${eq(campaignId)}&status=eq.active`, { status: "completed", updated_at: new Date().toISOString() });
    return true;
}
