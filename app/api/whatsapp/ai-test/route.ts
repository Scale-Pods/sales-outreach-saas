import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { getAvailableCredits } from "@/lib/credits/charge";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { DAILY_LIMIT_MESSAGE, aiLimits, takeAiTurn } from "@/lib/whatsapp/ai-limits";
import { TEST_ATTACHMENTS, runTestChat } from "@/lib/whatsapp/test-chat";
import { readInput } from '@/lib/validation/input';

/**
 * The AI test chat. Sends nothing.
 *   GET  → { credits_left, limits }
 *   POST { messages: [{ from, text }], lead_id?, config? } → what the AI would do with the last message
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Trigger = z.object({
    id: z.string().max(80),
    name: z.string().max(120),
    intent: z.string().max(40),
    keywords: z.string().max(1000).default(""),
    action: z.string().max(40),
    prompt: z.string().max(4000).default(""),
    delayMinutes: z.number().min(0).max(100_000).default(0),
    enabled: z.boolean(),
    templateName: z.string().max(512).optional(),
    templateLanguage: z.string().max(20).optional(),
    templateParams: z.array(z.string().max(1100)).max(30).optional(),
});
/** the settings as they are on screen; anything else in them is dropped, and long texts are cut in the prompt */
const Config = z
    .object({
        provider: z.enum(["openai", "anthropic"]).catch("openai"),
        maxTokens: z.number().min(1).max(100_000),
        persona: z.string().max(2000),
        systemPrompt: z.string().max(20_000),
        tone: z.string().max(500),
        language: z.string().max(200),
        signature: z.string().max(1000),
        bookingLink: z.string().max(1000),
        businessHoursOnly: z.boolean(),
        maxAutoReplies: z.number().min(0).max(100),
        requireApprovalFirst: z.boolean(),
        blockedTopics: z.string().max(5000),
        triggers: z.array(Trigger).max(40),
        otherMessages: z.enum(["reply", "draft", "silent"]),
        holdingMessage: z.string().max(2000),
    })
    .partial();
const Body = z.object({
    messages: z.array(z.object({ from: z.enum(["customer", "business"]), text: z.string().trim().min(1).max(4096) })).min(1).max(20),
    lead_id: z.string().uuid().nullable().optional(),
    attachment: z.enum(TEST_ATTACHMENTS).nullable().optional(),
    config: Config.optional(),
});

export const GET = handle(async () => {
    const s = await requireWhatsAppAccess();
    const { person, replies, test } = aiLimits();
    return { credits_left: await getAvailableCredits(s.workspaceId), limits: { person, replies, test } };
});

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.aiTest, s.workspaceId, req);
    if (limited) return limited;
    const parsed = Body.safeParse(await readInput(req, null));
    if (!parsed.success) throw new HttpError(400, "That test chat is too long. Start over.");
    const turn = await takeAiTurn(s.workspaceId, "test");
    if (!turn.ok) throw new HttpError(429, DAILY_LIMIT_MESSAGE);
    const { messages, lead_id, config, attachment } = parsed.data;
    const res = await runTestChat({ workspaceId: s.workspaceId, transcript: messages, leadId: lead_id, config, attachment });
    if (!res.ok) throw new HttpError(409, res.error);
    return { ...res, tests_left: turn.remaining, credits_left: await getAvailableCredits(s.workspaceId) };
});
