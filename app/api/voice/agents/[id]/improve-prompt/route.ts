import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { LEAD_VARIABLES } from "@/lib/voice/agents/agent";
import { getAgent } from "@/lib/voice/agents/server";

/**
 * "Ask AI" in the agent builder: rewrites the agent's system prompt from the user's instruction,
 * using everything saved for this agent in the workspace: basics, current prompt, variables,
 * tools and the knowledge base (website, FAQs, documents, pasted text).
 *
 * Uses the platform OpenAI key IMPROVE_VOICE_AGENT_PROMPT_API_KEY (server only, never sent to the
 * browser). Model: gpt-4.1 by default (1M-token context), override with IMPROVE_VOICE_AGENT_PROMPT_MODEL.
 * Stateless per request and scoped to the caller's workspace; a small per-workspace limiter keeps
 * one busy tenant from using up the shared key while many workspaces run it at the same time.
 */
export const maxDuration = 120;

const MODEL = process.env.IMPROVE_VOICE_AGENT_PROMPT_MODEL || "gpt-4.1";
const KB_CHAR_BUDGET = 400_000; // ≈100k tokens of knowledge per request; gpt-4.1 takes up to ~1M
const PER_WS_CONCURRENT = 2;
const PER_WS_PER_HOUR = 30;

// per-instance limiter (each server instance keeps its own counters; enough to stop runaway clicks)
const running = new Map<string, number>();
const recent = new Map<string, number[]>();
function take(ws: string) {
    const now = Date.now();
    const hits = (recent.get(ws) ?? []).filter((t) => now - t < 3_600_000);
    if ((running.get(ws) ?? 0) >= PER_WS_CONCURRENT) throw new HttpError(429, "A prompt is already being written for this workspace. Wait for it to finish.");
    if (hits.length >= PER_WS_PER_HOUR) throw new HttpError(429, `Limit reached (${PER_WS_PER_HOUR} AI rewrites per hour per workspace). Try again a bit later.`);
    hits.push(now);
    recent.set(ws, hits);
    running.set(ws, (running.get(ws) ?? 0) + 1);
    return () => running.set(ws, Math.max(0, (running.get(ws) ?? 1) - 1));
}

type Src = { id: string; kind: string; title: string; url: string | null };
type Chunk = { source_id: string; title: string | null; url: string | null; content: string };

async function knowledge(ws: string, agentId: string) {
    const sources = await db
        .get<Src[]>(`voice_kb_sources?workspace_id=${eq(ws)}&status=eq.ready&or=(agent_id.eq.${agentId},agent_id.is.null)&select=id,kind,title,url&order=created_at.asc&limit=200`)
        .catch(() => [] as Src[]);
    if (!sources.length) return { sources, text: "", truncated: false };
    const chunks: Chunk[] = [];
    // page through so a big site never comes back as one huge response
    for (let from = 0; from < 20_000; from += 1000) {
        const page = await db
            .get<Chunk[]>(`voice_kb_chunks?workspace_id=${eq(ws)}&source_id=in.(${sources.map((s) => s.id).join(",")})&select=source_id,title,url,content&order=id.asc&limit=1000&offset=${from}`)
            .catch(() => [] as Chunk[]);
        chunks.push(...page);
        if (page.length < 1000 || chunks.reduce((n, c) => n + c.content.length, 0) > KB_CHAR_BUDGET) break;
    }
    // FAQs and pasted text first (most precise), then documents, then website pages
    const rank: Record<string, number> = { faq: 0, text: 1, file: 2, website: 3 };
    const ordered = [...sources].sort((a, b) => (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9));
    let used = 0;
    let truncated = false;
    const parts: string[] = [];
    for (const s of ordered) {
        const own = chunks.filter((c) => c.source_id === s.id);
        if (!own.length) continue;
        const head = `## ${s.kind.toUpperCase()}: ${s.url || s.title}`;
        const body: string[] = [];
        for (const c of own) {
            const piece = (c.title && c.title !== s.title ? `[${c.title}] ` : "") + c.content.trim();
            if (used + piece.length > KB_CHAR_BUDGET) {
                truncated = true;
                break;
            }
            used += piece.length;
            body.push(piece);
        }
        if (body.length) parts.push(`${head}\n${body.join("\n\n")}`);
        if (truncated) break;
    }
    return { sources, text: parts.join("\n\n"), truncated };
}

const RULES = `You write system prompts for outbound and inbound AI phone agents (voice, not chat). You receive the agent's setup, its current prompt, the variables it may use, its tools and its knowledge base, plus the user's request. Return an improved system prompt that does what the user asks.

Rules:
- Follow the user's request. If they only ask for a small change, keep the rest of the prompt as it is.
- Write for speech: short sentences, one question at a time, no emojis, no URLs read aloud letter by letter, natural spoken English (or the agent's language).
- Structure with short markdown headings, for example: # Goal, # About {{business_name}}, # Conversation flow, # Qualifying questions, # Objection handling, # Booking / next step, # Rules.
- Variables are written exactly as {{key}} with double curly braces. Use only the variables listed as available. Never invent new variables and never fill a variable with a made-up value. Keep variables the current prompt already uses unless the user asks to remove them.
- Every variable listed under "Variables this agent uses" MUST appear in the new prompt, worked into a natural sentence where it belongs: lead details in a short "# What you know about this lead" section (e.g. "- City: {{city}}") and in the conversation flow where the agent would say or use them. A variable must never sit alone on a line or in a bare list at the end of the prompt; if the current prompt has variables just pasted at the end, move each one into the right place and delete the leftover.
- If some lead details may be empty, tell the agent to skip them naturally rather than guess.
- Match the call direction: outbound = the agent calls the lead and knows their details; inbound = people call in, the agent does not know who is calling and must ask their name and need; both = cover both cases briefly.
- Use the knowledge base to make the prompt specific: what the company sells, who it is for, the key value points, real objections and their real answers. Summarise; do not paste the knowledge base into the prompt. Detailed facts (prices, policies, locations, specs, long FAQ lists) stay in the knowledge base: tell the agent to look them up with its search_knowledge_base tool and never guess.
- Never invent facts, prices, offers, guarantees or claims that are not in the knowledge base or the current prompt.
- The agent's identity line ("You are {{agent_name}} from {{business_name}}") and the tool usage rules are added automatically when the agent is deployed; you do not need to repeat them, but you may refer to the tools.
- Keep the prompt focused: usually 2,500 to 8,000 characters.

Reply with JSON only: {"systemPrompt": "<the full new system prompt>", "summary": "<2-4 short bullet points, separated by \\n, saying what you changed>"}`;

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
    const s = await requireRealWorkspace();
    const agent = await getAgent(s.workspaceId, (await ctx.params).id);
    const key = process.env.IMPROVE_VOICE_AGENT_PROMPT_API_KEY || process.env.OPENAI_API_KEY;
    if (!key) throw new HttpError(503, "AI prompt writing is not configured on the server (IMPROVE_VOICE_AGENT_PROMPT_API_KEY missing).");

    const b = (await req.json().catch(() => ({}))) as { instruction?: string };
    const instruction = String(b.instruction ?? "").trim().slice(0, 4000);
    if (instruction.length < 3) throw new HttpError(400, "Tell the AI what to change, e.g. “Make it shorter and handle the price objection”.");

    const kb = await knowledge(s.workspaceId, agent.id);
    if (!kb.sources.length) throw new HttpError(400, "Add at least one knowledge source first (website, FAQs, a document or pasted text), so the AI knows your business.");

    const c = agent.config;
    const used: string[] = (agent.variables ?? []).filter((v: string) => v !== "agent_name" && v !== "business_name");
    const custom = used.filter((v) => !LEAD_VARIABLES.some((l) => l.key === v));
    const tools = [
        "search_knowledge_base (looks up facts in the knowledge base during the call)",
        c.tools.endCall && "endCall (hangs up when the conversation is done)",
        c.tools.transfer && `transferCall (forwards the call to a human${c.tools.transferMessage ? `; says: "${c.tools.transferMessage}"` : ""})`,
        c.tools.bookMeeting && `booking (offers two slots and says it will send the booking link${c.tools.bookingLink ? ` ${c.tools.bookingLink}` : ""})`,
    ].filter(Boolean);

    const context = [
        `# Agent setup`,
        `Agent name on the call: ${c.personaName || "(not set)"}  → {{agent_name}}`,
        `Company: ${c.businessName || "(not set)"}  → {{business_name}}`,
        `Use case: ${c.useCase}${c.useCase === "Custom" && c.customUseCase ? ` — ${c.customUseCase}` : ""}`,
        c.useCase !== "Custom" && c.customUseCase ? `What the agent does: ${c.customUseCase}` : "",
        `Direction: ${c.direction}`,
        `Language: ${c.language}`,
        c.direction !== "inbound" ? `First message on outgoing calls (said when the lead picks up): ${c.firstMessage || "(empty)"}` : "",
        c.direction !== "outbound" ? `Greeting on incoming calls: ${c.inboundFirstMessage || "(empty)"}` : "",
        c.voicemailMessage ? `Voicemail message: ${c.voicemailMessage}` : "",
        ``,
        `# Available variables`,
        ...LEAD_VARIABLES.map((v) => `{{${v.key}}}: ${v.label}`),
        `{{agent_name}}, {{business_name}}: from the agent setup`,
        ...custom.map((v: string) => `{{${v}}}: custom column from the campaign's leads sheet`),
        ``,
        `# Variables this agent uses (each must be woven into the new prompt)`,
        used.length ? used.map((v) => `{{${v}}}`).join(", ") : "(none yet: use the standard lead variables that fit)",
        ``,
        `# Tools the agent has`,
        ...tools.map((t) => `- ${t}`),
        ``,
        `# Current system prompt`,
        c.systemPrompt.trim() || "(empty: write a complete one)",
        ``,
        `# Knowledge base (${kb.sources.length} source${kb.sources.length === 1 ? "" : "s"}${kb.truncated ? ", shortened to fit" : ""})`,
        kb.text,
    ]
        .filter((x) => x !== "")
        .join("\n");

    const release = take(s.workspaceId);
    try {
        const r = await fetch("https://api.openai.com/v1/chat/completions", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
            signal: AbortSignal.timeout(110_000),
            body: JSON.stringify({
                model: MODEL,
                temperature: 0.4,
                max_tokens: 6000,
                response_format: { type: "json_object" },
                user: `ws_${s.workspaceId}`,
                messages: [
                    { role: "system", content: RULES },
                    { role: "user", content: `${context}\n\n# The user's request\n${instruction}` },
                ],
            }),
        });
        const j = (await r.json().catch(() => ({}))) as any;
        if (!r.ok) {
            if (r.status === 429) throw new HttpError(429, "The AI is busy right now. Try again in a minute.");
            throw new HttpError(502, `The AI could not write the prompt (${j?.error?.message?.slice(0, 160) ?? r.status}).`);
        }
        let out: { systemPrompt?: string; summary?: string } = {};
        try {
            out = JSON.parse(j.choices?.[0]?.message?.content ?? "{}");
        } catch {
            throw new HttpError(502, "The AI reply was cut off. Try a shorter request.");
        }
        const prompt = String(out.systemPrompt ?? "").trim();
        if (prompt.length < 40) throw new HttpError(502, "The AI returned an empty prompt. Try again with a clearer request.");
        return {
            systemPrompt: prompt.slice(0, 30_000),
            summary: String(out.summary ?? "").trim().slice(0, 1200),
            knowledge: { sources: kb.sources.length, truncated: kb.truncated },
            model: MODEL,
        };
    } catch (e) {
        if ((e as Error).name === "TimeoutError") throw new HttpError(504, "The AI took too long. Try again.");
        throw e;
    } finally {
        release();
    }
});
