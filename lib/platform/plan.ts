/**
 * The workspace's plan and what is left of it (server only).
 *
 * Which plan applies, first match wins:
 *  1. a plan set by a developer (ops.admin_entitlement_overrides, until it expires)
 *  2. the workspace of a developer account: Enterprise
 *  3. an active Razorpay subscription (workspace_subscriptions)
 *  4. Free
 * A database error throws instead of falling back to Free, so a hiccup never blocks a paying customer.
 */
import { HttpError } from "@/lib/platform/api";
import { auth, db, eq } from "@/lib/supabase/admin";
import { createAdminClient } from "@/lib/email/supabase/admin";
import { isPlatformAdmin } from "@/lib/admin/server";
import { billingPeriod } from "./plan-period";
import { allowanceWindow, type CycleSubscription } from "@/lib/email/billing/cycle";
import { PLAN_LIMITS, TIER_OF_SLUG, type Tier, type TierLimits } from "./plan-limits";

/** Usage before plan limits started does not count against anyone. */
export const PLAN_LIMITS_FROM = "2026-12-11T00:00:00.000Z";
/** Subscription states that keep paid access (same list as the billing engine). */
const PAID = new Set(["active", "authenticated", "pending"]);

export type PlanSource = "developer" | "developer-account" | "subscription" | "free";
export type WorkspacePlan = { tier: Tier; limits: TierLimits; source: PlanSource; until: string | null; note: string | null };

const plan = (tier: Tier, source: PlanSource, until: string | null = null, note: string | null = null): WorkspacePlan => ({ tier, limits: PLAN_LIMITS[tier], source, until, note });

export async function planFor(workspaceId: string): Promise<WorkspacePlan> {
    const [override, subs, workspaces] = await Promise.all([
        createAdminClient()
            .schema("ops")
            .from("admin_entitlement_overrides")
            .select("plan_tier, expires_at, reason")
            .eq("workspace_id", workspaceId)
            .gt("expires_at", new Date().toISOString())
            .order("expires_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
        db.get<{ plan_slug: string; subscription_status: string; current_period_end?: string | null }[]>(`workspace_subscriptions?workspace_id=${eq(workspaceId)}&select=plan_slug,subscription_status,current_period_end`),
        db.get<{ owner_id: string | null }[]>(`workspaces?id=${eq(workspaceId)}&select=owner_id`),
    ]);
    if (override.error) throw new HttpError(502, "Could not read the workspace plan. Try again in a moment.");
    const o = override.data as { plan_tier: string; expires_at: string; reason: string } | null;
    if (o && TIER_OF_SLUG[o.plan_tier]) return plan(TIER_OF_SLUG[o.plan_tier], "developer", o.expires_at, o.reason);

    const owner = workspaces[0]?.owner_id;
    if (owner) {
        const user = await auth.getUser(owner).catch(() => null);
        if (isPlatformAdmin(user?.email)) return plan("enterprise", "developer-account");
    }
    const sub = subs[0];
    const hasUnexpiredCancelled =
        sub?.subscription_status === "cancelled" &&
        Boolean(sub.current_period_end && new Date(sub.current_period_end).getTime() > Date.now());
    const tier = sub && (PAID.has(sub.subscription_status) || hasUnexpiredCancelled) ? TIER_OF_SLUG[sub.plan_slug] : undefined;
    return tier && tier !== "free" ? plan(tier, "subscription") : plan("free", "free");
}

/* ───────── usage ───────── */

const since = (iso: string) => encodeURIComponent(iso > PLAN_LIMITS_FROM ? iso : PLAN_LIMITS_FROM);

export { billingPeriod };

const createdCache = new Map<string, { at: number; created: string | null }>();
/** When the workspace (account) was created; kept for a few minutes. */
async function createdAt(id: string): Promise<string | null> {
    const hit = createdCache.get(id);
    if (hit && Date.now() - hit.at < 300_000) return hit.created;
    const created = (await db.get<{ created_at: string | null }[]>(`workspaces?id=${eq(id)}&select=created_at`).catch(() => []))[0]?.created_at ?? null;
    createdCache.set(id, { at: Date.now(), created });
    return created;
}
/**
 * The current period of a workspace's allowance: the subscription's billing period for a paying workspace
 * (it moves on only when a renewal is recorded), otherwise monthly from the account's creation day.
 */
export async function periodOf(id: string) {
    const subs = await db.get<CycleSubscription[]>(`workspace_subscriptions?workspace_id=${eq(id)}&select=plan_slug,subscription_status,current_period_start,current_period_end`);
    const w = allowanceWindow(subs[0], await createdAt(id));
    return { start: w.start, next: w.end };
}
/** Start of the period the plan's allowance is counted over. */
const periodStart = async (id: string, l: TierLimits) => since(l.period === "total" ? PLAN_LIMITS_FROM : (await periodOf(id)).start.toISOString());
const ws = (id: string) => `workspace_id=${eq(id)}`;

const callsIn = async (id: string, l: TierLimits, filter: string) => db.count(`voice_calls?${ws(id)}&${filter}&created_at=gte.${await periodStart(id, l)}&select=call_id`);
/** Calls of workspaces that were erased: kept in the audit log so erasing does not give the allowance back. */
async function carriedCalls(id: string, l: TierLimits, key: "calls" | "inbound" | "test") {
    const rows = await db.get<{ metadata: Record<string, number> | null }[]>(`audit_logs?${ws(id)}&action=eq.voice.usage_carried&created_at=gte.${await periodStart(id, l)}&select=metadata&limit=1000`).catch(() => []);
    return rows.reduce((n, r) => n + (Number(r.metadata?.[key]) || 0), 0);
}
/** Both reads at once. */
const sum = async (a: Promise<number>, b: Promise<number>) => (await Promise.all([a, b])).reduce((x, y) => x + y, 0);
export const callsUsed = async (id: string, l: TierLimits) => sum(callsIn(id, l, "source=in.(scheduler,manual)"), carriedCalls(id, l, "calls"));
export const inboundCallsUsed = async (id: string, l: TierLimits) => sum(callsIn(id, l, "source=eq.inbound"), carriedCalls(id, l, "inbound"));
export const testCallsUsed = async (id: string, l: TierLimits) => sum(callsIn(id, l, "source=eq.test"), carriedCalls(id, l, "test"));
/**
 * Before a workspace is erased: writes the calls counted against the plan so far into the audit log (which an erase keeps),
 * so erasing and starting again never gives the call allowances back. Returns the entry id so a failed erase can withdraw it.
 */
export async function carryUsageOver(id: string, who: { userId?: string | null; email?: string }) {
    const l = (await planFor(id)).limits;
    const [calls, inbound, test] = await Promise.all([callsIn(id, l, "source=in.(scheduler,manual)"), callsIn(id, l, "source=eq.inbound"), callsIn(id, l, "source=eq.test")]);
    if (!calls && !inbound && !test) return null;
    const [row] = await db.insert<{ id: string }[]>("audit_logs", { workspace_id: id, actor_user_id: who.userId || null, actor_email: who.email || null, action: "voice.usage_carried", resource_type: "plan_usage", resource_id: null, metadata: { calls, inbound, test } });
    return row?.id ?? null;
}
export const aiRewritesUsed = async (id: string) => db.count(`audit_logs?${ws(id)}&action=eq.voice.ai_rewrite&created_at=gte.${since((await periodOf(id)).start.toISOString())}`);
export const campaignCount = (id: string, activeOnly: boolean, exceptId?: string) =>
    db.count(`campaigns?${ws(id)}&voice_enabled=is.true${activeOnly ? "&status=eq.active" : ""}${exceptId ? `&id=neq.${exceptId}` : ""}`);
/** Campaigns ever created (kept in the audit log, so deleting one does not give the Free plan's campaign back). */
export const campaignsCreated = (id: string) => db.count(`audit_logs?${ws(id)}&action=eq.voice.campaign_created&created_at=gte.${since(PLAN_LIMITS_FROM)}`);
export const agentCount = (id: string) => db.count(`voice_agents?${ws(id)}`);
export const knowledgeCount = (id: string, kind?: string) => db.count(`voice_kb_sources?${ws(id)}${kind ? `&kind=${eq(kind)}` : ""}`);
/** Leads added to voice campaigns. Kept in the audit log so deleting a campaign does not give the allowance back. */
export async function leadsUsed(id: string, l: TierLimits) {
    const rows = await db.get<{ metadata: { count?: number } | null }[]>(`audit_logs?${ws(id)}&action=eq.voice.leads_added&created_at=gte.${await periodStart(id, l)}&select=metadata&limit=10000`);
    return rows.reduce((n, r) => n + (Number(r.metadata?.count) || 0), 0);
}

export async function recordUsage(workspaceId: string, action: "voice.leads_added" | "voice.ai_rewrite" | "voice.sheet_created" | "voice.campaign_created", who: { userId?: string | null; email?: string }, metadata: Record<string, unknown> = {}) {
    await db
        .insert("audit_logs", { workspace_id: workspaceId, actor_user_id: who.userId || null, actor_email: who.email || null, action, resource_type: "plan_usage", resource_id: null, metadata })
        .catch((e) => console.error("[plan] could not record usage", action, (e as Error).message));
}

/* ───────── checks (each throws 402 with what to do) ───────── */

const upgrade = (p: WorkspacePlan, what: string) => new HttpError(402, `${what} ${p.tier === "enterprise" ? "Contact us to raise this limit." : "Upgrade your plan in Billing to get more."}`);
const full = (used: number, max: number) => max >= 0 && used >= max;
const many = (n: number, word: string) => `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;

export async function assertCanAddAgent(id: string) {
    const p = await planFor(id);
    if (full(await agentCount(id), p.limits.agents)) throw upgrade(p, `The ${p.limits.name} plan includes ${many(p.limits.agents, "voice agent")}.`);
}

/** `connected` = numbers already in the workspace's Vapi account. */
export async function assertCanAddNumber(id: string, connected: number) {
    const p = await planFor(id);
    if (full(connected, p.limits.numbers)) throw upgrade(p, `The ${p.limits.name} plan includes ${many(p.limits.numbers, "phone number")}.`);
}

export async function assertCanAddKnowledge(id: string, kind: string) {
    const p = await planFor(id);
    const names: Record<string, string> = { website: "website", faq: "FAQ set", file: "document", text: "pasted text" };
    if (full(await knowledgeCount(id, kind), p.limits.knowledgeSources)) throw upgrade(p, `The ${p.limits.name} plan includes ${p.limits.knowledgeSources} of each knowledge type, and you have used your ${names[kind] ?? "source"} allowance.`);
}

export async function assertCanCreateCampaign(id: string) {
    const p = await planFor(id);
    // paid plans limit how many run at once, checked at launch
    if (p.limits.period === "total" && full(Math.max(await campaignCount(id, false), await campaignsCreated(id)), p.limits.campaigns)) throw upgrade(p, `The ${p.limits.name} plan includes ${many(p.limits.campaigns, "campaign")}.`);
}

export async function assertCanLaunch(id: string, campaignId: string, callsPerLeadInCampaign: number) {
    const p = await planFor(id);
    const l = p.limits;
    if (full(await campaignCount(id, true, campaignId), l.campaigns)) throw upgrade(p, `The ${l.name} plan runs ${many(l.campaigns, "campaign")} at a time. Pause one first.`);
    if (callsPerLeadInCampaign > l.callsPerLead) throw upgrade(p, `The ${l.name} plan allows ${many(l.callsPerLead, "call")} per lead. Edit this campaign's schedule.`);
    if (full(await callsUsed(id, l), l.calls)) throw upgrade(p, `You have used all ${many(l.calls, "call")} ${l.period === "month" ? "for this month" : "in the Free plan"}.`);
}

/** Incoming calls have their own allowance, the same size as the plan's outbound calls. Fails closed. */
export async function inboundAllowed(id: string) {
    const p = await planFor(id);
    return p.limits.inboundCalls < 0 || !full(await inboundCallsUsed(id, p.limits), p.limits.inboundCalls);
}

const validCount = (n: number) => Number.isInteger(n) && n > 0;

export async function assertLeadRoom(id: string, adding: number) {
    if (!validCount(adding)) throw Object.assign(new Error("The number of leads must be a whole number above zero."), { status: 400 });
    const p = await planFor(id);
    const l = p.limits;
    if (l.leads < 0) return;
    const left = Math.max(0, l.leads - (await leadsUsed(id, l)));
    if (adding > left) {
        const allowance = `${many(l.leads, "lead")}${l.period === "month" ? " a month" : " in total"}`;
        throw upgrade(p, left ? `The ${l.name} plan includes ${allowance} and you have room for ${left} more. This file has ${adding}.` : `You have used all ${allowance} on the ${l.name} plan.`);
    }
}

/**
 * Claims room for `adding` new leads BEFORE they are saved, so several uploads at the same moment cannot each pass
 * the check and together go over the allowance. The claim is a usage row; commit(added) sets the real number
 * (0 removes it). When the claim itself overshoots the allowance it is withdrawn and the upload is refused.
 */
export async function reserveLeads(id: string, adding: number, who: { userId?: string | null; email?: string }, metadata: Record<string, unknown> = {}) {
    const p = await planFor(id);
    const l = p.limits;
    await assertLeadRoom(id, adding); // friendly message with what is left
    const [row] = await db.insert<{ id: string }[]>("audit_logs", { workspace_id: id, actor_user_id: who.userId || null, actor_email: who.email || null, action: "voice.leads_added", resource_type: "plan_usage", resource_id: null, metadata: { ...metadata, count: adding, reserved: true } });
    const drop = () => (row?.id ? db.remove(`audit_logs?id=${eq(row.id)}`).catch(() => undefined) : Promise.resolve());
    if (l.leads >= 0 && (await leadsUsed(id, l)) > l.leads) {
        await drop();
        throw upgrade(p, `The ${l.name} plan includes ${many(l.leads, "lead")}${l.period === "month" ? " a month" : " in total"} and another upload is using the room right now.`);
    }
    return {
        commit: async (added: number) => {
            if (!row?.id) return;
            if (added > 0) await db.update(`audit_logs?id=${eq(row.id)}`, { metadata: { ...metadata, count: added } }).catch(() => undefined);
            else await drop();
        },
    };
}

export async function assertCanTestCall(id: string) {
    const p = await planFor(id);
    if (p.limits.testCalls >= 0 && full(await testCallsUsed(id, p.limits), p.limits.testCalls)) throw upgrade(p, `You have used all ${p.limits.testCalls} test calls in the ${p.limits.name} plan.`);
}

export async function assertAiRewrite(id: string) {
    const p = await planFor(id);
    if (p.limits.aiRewrites === 0) throw upgrade(p, `Ask AI is not part of the ${p.limits.name} plan.`);
    if (full(await aiRewritesUsed(id), p.limits.aiRewrites)) throw upgrade(p, `You have used all ${p.limits.aiRewrites} Ask AI rewrites for this month.`);
}

export async function assertFeature(id: string, feature: "advancedSettings" | "customAnalysis" | "integrations", label: string) {
    const p = await planFor(id);
    if (!p.limits[feature]) throw upgrade(p, `${label} is not part of the ${p.limits.name} plan.`);
}
