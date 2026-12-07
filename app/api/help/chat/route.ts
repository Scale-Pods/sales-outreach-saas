import Anthropic from "@anthropic-ai/sdk";
import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { getSetupStatus } from "@/lib/voice/setup/setup-status";
import { createTicket } from "@/lib/support/server";

/**
 * In-app help assistant. Knows every page and the full setup, reads the workspace's live setup state,
 * can move the user to the right page and can open a support ticket for the developer team.
 * Uses ScalePods' Anthropic key (ANTHROPIC_API_KEY). Conversation history lives only in the page
 * (sent each turn) — nothing is stored in the browser.
 */
const MODEL = "claude-opus-5-5";

const PAGES: Record<string, string> = {
    "/dashboard": "Dashboard: setup checklist + call numbers",
    "/dashboard/leads": "Leads: everyone uploaded to a campaign and their call result",
    "/dashboard/voice": "Voice overview: live calls and stats",
    "/dashboard/voice/setup#setup": "Agent studio → Setup: Vapi account/key, Twilio, phone numbers, AI key",
    "/dashboard/voice/setup#numbers": "Agent studio → Phone numbers: buy (any country) / import / attach numbers",
    "/dashboard/voice/setup#agents": "Agent studio → Agents: build, edit, deploy and test-call agents",
    "/dashboard/voice/setup#templates": "Agent studio → Templates: 20 ready-made agents",
    "/dashboard/voice/campaigns": "Campaigns: create, upload leads, schedule, launch, pause",
    "/dashboard/voice/logs": "Call logs: every call with recording, transcript, AI note + Automation runs",
    "/dashboard/voice/analytics": "Analytics: charts",
    "/dashboard/credentials": "Credentials: connected Vapi / Twilio",
    "/dashboard/billing": "Billing: plan and usage",
    "/dashboard/settings": "Settings: workspace, team, API keys",
    "/dashboard/support": "Help & support: the customer's support tickets and replies",
    "/dashboard/email": "Email overview (sending launches after voice): stats and setup",
    "/dashboard/email/messages": "Email → Sent & replies",
    "/dashboard/email/settings": "Email settings: mailboxes, knowledge base, AI prompts, sending rules, n8n automation",
    "/dashboard/whatsapp": "WhatsApp overview (sending launches after voice): stats and setup",
    "/dashboard/whatsapp/messages": "WhatsApp → Conversations",
    "/dashboard/whatsapp/settings": "WhatsApp settings: Meta connection, templates, knowledge base, AI prompts, n8n automation",
};

const SYSTEM = `You are the ScalePods help assistant inside the ScalePods web app. ScalePods lets a business run AI voice agents that call their leads: the customer connects their own Vapi account (AI voice engine) and Twilio account (phone numbers), builds an agent from a template, uploads leads into a campaign and the calls go out automatically. After each call an AI reads the transcript and sets the lead stage, sentiment and a short note.

How you help:
- Answer in short, plain steps a non-technical person can follow. Use the exact button and page names below.
- Look at the live setup state you are given before answering "why" questions — it usually shows the cause.
- When the user should go to another page, call the navigate tool (the app moves them there) and tell them what to click there.
- If you can't solve it, or something looks broken on our side (errors in the setup state, failing deploys, calls failing with server errors), offer to open a support ticket. Call create_support_ticket only after the user agrees, or when they ask for human help. Write the ticket so a developer understands it without asking: what they tried, what happened, what they expected.
- Never ask for API keys, passwords or card numbers in the chat. Keys are pasted only into the app's own fields.
- If you don't know, say so; don't invent features.

Pages (paths you can navigate to):
${Object.entries(PAGES)
    .map(([p, d]) => `- ${p} — ${d}`)
    .join("\n")}

Setup order (the setup guide follows it): 1 create Vapi account AND add a card on Vapi + turn on Auto-reload (balance below $5 → recharge $10); Vapi does not let apps read billing, so the user ticks both confirmations in the same step → 2 paste Vapi PRIVATE key (Agent studio → Setup, card "Connect your Vapi private API key") → 3 create Twilio account → 4 paste Twilio Account SID + Auth Token → 5 upgrade Twilio (add a card; trial accounts can only call verified numbers) → 6 get a phone number (Buy in any country Twilio offers, or import an existing Twilio number; it is added to Vapi automatically) → 7 connect the customer’s own AI key (Anthropic recommended, or OpenAI) for call analysis → 8 pick a template → 9 edit and press "Deploy to Vapi" → 10 test call ("Call me") then the green Finish → 11 create a campaign (agent, number, days, hours) → 12 inside the campaign press "Download template" (Excel made for the agent) → 13 fill one lead per row, phone with + and country code (the phone column is Text so Excel keeps every digit) → 14 drop the file on the upload box, check the column matching, press Upload → 15 press the green Launch (calls start within a minute inside calling hours, 4 at a time) → 16 watch the live cards and click a lead to see its calls → 17 Call logs + Automation runs. While the guide runs it greys out the page except the area for the current step; clicks elsewhere are blocked until the user minimises the guide.
Knowledge base (Agent studio → agent → "Prompt & knowledge"): website crawl, FAQs, document upload (PDF/TXT/MD/CSV) and pasted text all become short passages saved per agent in the workspace. They are NOT added to the prompt. During a call, when a lead asks a factual question the agent calls its search_knowledge_base tool, gets the best-matching passages and answers from them (or says it will check with the team). The knowledge base is required: the Prompt & knowledge step and Deploy need at least one ready source, and the search tool is always on. Users can add as many sources as they like. "Ask AI to write or update the prompt" (above the System prompt) takes a plain-language request, reads the agent basics, current prompt, variables, tools and knowledge base, and puts a new prompt straight into the System prompt field (saved; Undo restores the old one; Deploy again to make it live). Behaviour (tone, steps) goes in the system prompt; facts go in the knowledge base. "Test it" shows what the agent would receive.
Variables: {{name}} placeholders in the first message / system prompt / voicemail. The text is a template and is never rewritten; each call fills the blanks with that lead's values (agent_name and business_name come from the agent). Adding an own variable (e.g. {{city}}) adds that column to the campaign's leads template; download the template again after adding one. Empty cells leave the blank empty. Leads already uploaded keep their old details (re-upload does not overwrite them). Edits save instantly but the live Vapi agent only changes after pressing Deploy again.

Common problems and fixes:
- Campaign is live but no calls: check calling days/hours and timezone in the campaign schedule (calls only go out inside them), the campaign has leads and is not paused, the agent is deployed and has a phone number, Vapi has credits, Twilio is upgraded (trial accounts only call verified numbers). Up to 4 calls run at the same time; the next starts when one ends.
- Phone numbers: leads need + and the country code (e.g. +919373329763). Excel turns long numbers into 9.19373E+11 and loses digits — download the Excel template from the campaign (phone column is text) or format the column as Text. "Country for numbers without +" adds the code when missing.
- UK / EU / many countries need an address and a regulatory bundle before Twilio sells a number. In Phone numbers → Buy, numbers that need it show "address required"; the "Compliance" wizard collects business details, address and documents and submits the bundle to Twilio (approval usually 1–3 business days), then the number can be bought with it.
- Call analysis: presets (B2B sales, Real estate, Recruiting, Collections, Appointments, Feedback) or "Build your own" in the agent's Call analysis step. Every preset handles voicemail, AI call screeners, gatekeepers, no answer, wrong numbers and do-not-call. E-mail alerts: same step, add addresses and pick which stages trigger an e-mail.
- A real conversation longer than ~18 s marks the lead as "contacted" and it is never called again. Voicemail, gatekeepers and AI call screeners don't count as picked up (chosen per agent in Call analysis → "Calls that don't count as picked up"); those leads stay in the queue. Never use the internal term "call_reply_track" with users; say "contacted" or "real conversation".
- Vapi billing errors on calls → add credits/card in Vapi and turn on auto-recharge.
- Voices: only voices with a preview are listed; some providers (MiniMax, Hume, Inworld) need that provider's key in Vapi → Integrations.`;

const TOOLS: Anthropic.Beta.BetaTool[] = [
    {
        name: "navigate",
        description: "Move the user to a page of the app. Use it whenever the next step happens on another page.",
        input_schema: {
            type: "object",
            properties: {
                path: { type: "string", enum: Object.keys(PAGES), description: "Page to open" },
                why: { type: "string", description: "One short sentence shown to the user, e.g. 'Opening Campaigns so you can check the schedule.'" },
            },
            required: ["path", "why"],
            additionalProperties: false,
        },
        strict: true,
    },
    {
        name: "get_setup_status",
        description: "Fresh copy of the workspace's live setup state (connections, numbers, agents, campaigns, recent billing errors). Call it again after the user says they changed something.",
        input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
        strict: true,
    },
    {
        name: "create_support_ticket",
        description: "Open a support ticket for the ScalePods developer team (they get an e-mail and answer in the app). Only after the user agrees or asks for human help.",
        input_schema: {
            type: "object",
            properties: {
                subject: { type: "string", description: "Short title" },
                message: { type: "string", description: "What the user tried, what happened, what they expected, any error text" },
                category: { type: "string", enum: ["setup", "vapi", "twilio", "phone_numbers", "agent", "campaign", "calls", "billing", "bug", "other"] },
                priority: { type: "string", enum: ["low", "normal", "high", "urgent"] },
            },
            required: ["subject", "message", "category", "priority"],
            additionalProperties: false,
        },
        strict: true,
    },
];

type Action = { type: "navigate"; path: string; why: string } | { type: "ticket"; number: number; emailed: boolean };

export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    if (!process.env.ANTHROPIC_API_KEY) throw new HttpError(503, "The help assistant is not configured (ANTHROPIC_API_KEY missing on the server). Use “Contact support” instead.");
    const body = (await req.json().catch(() => ({}))) as { messages?: { role: "user" | "assistant"; content: string }[]; page?: string; guideStep?: string | null };
    const history = (body.messages ?? []).filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim()).slice(-20);
    if (!history.length || history[history.length - 1].role !== "user") throw new HttpError(400, "Ask a question first.");

    const status = await getSetupStatus(s.workspaceId).catch(() => null);
    const context = `Current page: ${body.page || "unknown"}${body.guideStep ? ` · setup guide step: ${body.guideStep}` : ""}\nLive setup state: ${JSON.stringify(status)}`;

    // volatile context goes with the latest user message so the system prompt + tools stay cacheable
    const messages: Anthropic.Beta.BetaMessageParam[] = history.map((m, i) =>
        i === history.length - 1 ? { role: "user", content: `${context}\n\nUser: ${m.content.slice(0, 4000)}` } : { role: m.role, content: m.content.slice(0, 4000) },
    );

    const client = new Anthropic();
    const actions: Action[] = [];
    for (let turn = 0; turn < 5; turn++) {
        let res: Anthropic.Beta.BetaMessage;
        try {
            res = await client.beta.messages.create({
                model: MODEL,
                max_tokens: 16000,
                betas: ["server-side-fallback-2026-07-01"],
                fallbacks: "default",
                output_config: { effort: "low" },
                system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
                tools: TOOLS,
                messages,
            });
        } catch (e) {
            if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, "The assistant is busy, try again in a moment.");
            if (e instanceof Anthropic.APIError) throw new HttpError(502, "The assistant is unavailable right now. Use “Contact support” instead.");
            throw e;
        }
        if (res.stop_reason === "refusal") {
            return { reply: "I can't help with that one. If it's about using ScalePods, try rephrasing, or open a ticket under “Contact support”.", actions };
        }
        messages.push({ role: "assistant", content: res.content });
        if (res.stop_reason !== "tool_use") {
            const reply = res.content
                .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
                .map((b) => b.text)
                .join("\n")
                .trim();
            return { reply: reply || "Done.", actions };
        }
        const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        for (const block of res.content) {
            if (block.type !== "tool_use") continue;
            const input = (block.input ?? {}) as Record<string, string>;
            try {
                if (block.name === "navigate") {
                    if (!PAGES[input.path]) throw new Error("Unknown page");
                    actions.push({ type: "navigate", path: input.path, why: String(input.why || "") });
                    results.push({ type: "tool_result", tool_use_id: block.id, content: `The app will open ${input.path} when your reply is shown.` });
                } else if (block.name === "get_setup_status") {
                    results.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(await getSetupStatus(s.workspaceId)) });
                } else if (block.name === "create_support_ticket") {
                    const t = await createTicket(
                        { workspaceId: s.workspaceId, userId: s.userId, email: s.email },
                        { subject: input.subject, message: input.message, category: input.category, priority: input.priority, source: "chat", page: body.page, guideStep: body.guideStep ?? null },
                    );
                    actions.push({ type: "ticket", number: t.number, emailed: t.emailed });
                    results.push({ type: "tool_result", tool_use_id: block.id, content: `Ticket #${t.number} created${t.emailed ? " and e-mailed to the developer team" : " (e-mail could not be sent, but the team sees it in the admin panel)"}. They reply on the Help & support page.` });
                } else {
                    results.push({ type: "tool_result", tool_use_id: block.id, content: "Unknown tool", is_error: true });
                }
            } catch (e) {
                results.push({ type: "tool_result", tool_use_id: block.id, content: (e as Error).message || "Failed", is_error: true });
            }
        }
        messages.push({ role: "user", content: results });
    }
    return { reply: "Sorry, that took too many steps. Could you ask again in a different way?", actions };
});
