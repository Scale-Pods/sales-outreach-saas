import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { assertAiRewrite, planFor, recordUsage } from "@/lib/platform/plan";
import { getAgent } from "@/lib/voice/agents/server";
import { llmFetch } from '@/lib/platform/llm-usage';

/**
 * "Ask AI" for call analysis: suggests lead stages for this agent. Basic plan and above;
 * each use counts as one Ask AI rewrite of the month. Same server key as prompt writing.
 */
export const maxDuration = 60;

const MODEL = process.env.IMPROVE_VOICE_AGENT_PROMPT_MODEL || "gpt-4.1";
const RULES = `You set up the outcome labels for an AI phone agent's call analysis. From the agent's setup and the user's note, reply with JSON only:
{"purpose": "<one or two sentences: what these calls are for and what counts as success>", "statuses": ["<3 to 7 short lead stages in Title Case, e.g. Survey Booked, Callback, Not Interested>"], "positiveStatuses": ["<the stages from that list that count as a win>"]}
Do not include Voicemail, No Answer, Gatekeeper, Wrong Number or DND: they are added automatically.`;

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
    const s = await requireRealWorkspace();
    const agent = await getAgent(s.workspaceId, (await ctx.params).id);
    if (!(await planFor(s.workspaceId)).limits.aiAnalysis) throw new HttpError(402, "Ask AI for call analysis is on the Basic plan and above. Upgrade your plan in Billing.");
    await assertAiRewrite(s.workspaceId);
    const key = process.env.IMPROVE_VOICE_AGENT_PROMPT_API_KEY || process.env.OPENAI_API_KEY;
    if (!key) throw new HttpError(503, "AI writing is not configured on the server.");

    const b = (await req.json().catch(() => ({}))) as { instruction?: string };
    const c = agent.config;
    const context = [
        `Company: ${c.businessName}`,
        `Use case: ${c.useCase} ${c.customUseCase}`,
        `First message: ${c.firstMessage}`,
        `Script:\n${c.systemPrompt.slice(0, 6000)}`,
        `User's note: ${String(b.instruction ?? "").trim().slice(0, 2000) || "(none)"}`,
    ].join("\n");

    const r = await llmFetch({ feature: 'voice.analysis_setup', workspaceId: s.workspaceId })("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(50_000),
        body: JSON.stringify({
            model: MODEL,
            temperature: 0.3,
            max_tokens: 600,
            response_format: { type: "json_object" },
            user: `ws_${s.workspaceId}`,
            messages: [{ role: "system", content: RULES }, { role: "user", content: context }],
        }),
    });
    const j = (await r.json().catch(() => ({}))) as any;
    if (!r.ok) throw new HttpError(r.status === 429 ? 429 : 502, "The AI is not available right now. Try again in a minute.");
    let out: any = {};
    try {
        out = JSON.parse(j.choices?.[0]?.message?.content ?? "{}");
    } catch {
        throw new HttpError(502, "The AI reply was cut off. Try again.");
    }
    const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x).trim().slice(0, 40)).filter(Boolean).slice(0, 10) : []);
    const statuses = list(out.statuses);
    if (statuses.length < 2) throw new HttpError(502, "The AI did not return usable stages. Add more detail and try again.");
    await recordUsage(s.workspaceId, "voice.ai_rewrite", s, { agent_id: agent.id, kind: "analysis" });
    return { purpose: String(out.purpose ?? "").slice(0, 600), statuses, positiveStatuses: list(out.positiveStatuses).filter((x) => statuses.includes(x)) };
});
