/**
 * Hard ceilings on how often WhatsApp AI may call a paid model, so a loop, a bot, a spammer or a
 * button pressed over and over can't run up a bill. They sit on top of the workspace's credits and are
 * counted in the database (check_rate_limit), so they hold across server instances. Each window is
 * 24 hours from its first use. Change them with the environment variables below; 0 switches a kind off.
 */
import { checkPersistentRateLimit } from "@/lib/email/rate-limit";

const DAY = 86_400_000;

function setting(name: string, fallback: number): number {
    const raw = process.env[name]?.trim();
    if (!raw) return fallback;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export const aiLimits = () => ({
    /** replies the AI writes for one customer (sent, drafts and scheduled alike) */
    person: setting("WHATSAPP_AI_PER_PERSON_PER_DAY", 30),
    /** replies the AI writes by itself in one workspace */
    replies: setting("WHATSAPP_AI_REPLIES_PER_DAY", 500),
    /** button presses in one workspace: Write with AI, Polish, template check, previews */
    assist: setting("WHATSAPP_AI_ASSIST_PER_DAY", 300),
    /** test chat messages in one workspace */
    test: setting("WHATSAPP_AI_TEST_PER_DAY", 40),
    /** AI-written campaign lines in one workspace */
    lines: setting("WHATSAPP_AI_LINES_PER_DAY", 2000),
    /** incoming messages from one customer that a model sorts */
    sorts: setting("WHATSAPP_AI_SORTS_PER_PERSON_PER_DAY", 60),
    /** tries at writing one lead's lines for one campaign step, so a send that keeps failing stops costing */
    lineTries: 4,
    /** how long an automatic reply waits, so several messages in a row get one answer */
    waitSeconds: Math.min(30, setting("WHATSAPP_AI_REPLY_WAIT_SECONDS", 6)),
});

export type AiUse = "person" | "replies" | "assist" | "test" | "lines" | "sorts" | "lineTries";

/** Counts one use. `key` narrows the count to one customer or one campaign step. */
export async function takeAiTurn(workspaceId: string, use: AiUse, key?: string): Promise<{ ok: boolean; remaining: number; limit: number }> {
    const limit = aiLimits()[use];
    if (limit <= 0) return { ok: false, remaining: 0, limit };
    const res = await checkPersistentRateLimit({ namespace: `wa:ai_day:${use}`, limit, windowMs: DAY, userId: `ws:${workspaceId}${key ? `:${key}` : ""}` });
    return { ok: res.allowed, remaining: res.remaining, limit };
}

export const DAILY_LIMIT_MESSAGE = "Today's AI limit for this workspace is used up. It opens again within 24 hours.";
export const NO_CREDITS_MESSAGE = "Your workspace has no AI credits left. They refill with your plan each month.";

/** Why the model router refused a call before making it, in words for the person, or null. */
export function refusalOf(turn: { fallbackReason?: string }): string | null {
    if (turn.fallbackReason === "ai_credits_exhausted") return NO_CREDITS_MESSAGE;
    if (turn.fallbackReason === "ai_budget_reached") return "The monthly AI budget is used up.";
    return null;
}
