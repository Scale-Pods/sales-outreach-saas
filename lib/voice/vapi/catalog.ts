/**
 * Vapi-compatible catalogues and the ScalePods agent → Vapi assistant mapper.
 * Isomorphic: imported by the agent builder (client) and the API routes (server).
 *
 * Provider strings, voice IDs and model names below come from the Vapi API reference
 * (POST https://api.vapi.ai/assistant). Anything not listed there is deliberately left out
 * so a deploy never fails on an unknown enum value.
 */

export type VapiVoice = {
    id: string; // ScalePods catalogue id (stored on the agent)
    name: string;
    provider: "vapi" | "11labs" | "deepgram" | "openai" | "azure" | "playht";
    voiceId: string; // value sent to Vapi
    gender: "female" | "male";
    accent: string;
    style: string;
    lang: string; // browser preview language
};

export const VAPI_VOICES: VapiVoice[] = [
    { id: "vapi_elliot", name: "Elliot", provider: "vapi", voiceId: "Elliot", gender: "male", accent: "American", style: "Friendly, conversational", lang: "en-US" },
    { id: "vapi_kylie", name: "Kylie", provider: "vapi", voiceId: "Kylie", gender: "female", accent: "American", style: "Warm, upbeat", lang: "en-US" },
    { id: "vapi_rohan", name: "Rohan", provider: "vapi", voiceId: "Rohan", gender: "male", accent: "Indian", style: "Clear, energetic", lang: "en-IN" },
    { id: "vapi_neha", name: "Neha", provider: "vapi", voiceId: "Neha", gender: "female", accent: "Indian", style: "Professional", lang: "en-IN" },
    { id: "11l_sarah", name: "Sarah", provider: "11labs", voiceId: "sarah", gender: "female", accent: "American", style: "Soft, reassuring", lang: "en-US" },
    { id: "11l_andrea", name: "Andrea", provider: "11labs", voiceId: "andrea", gender: "female", accent: "American", style: "Confident", lang: "en-US" },
    { id: "11l_paula", name: "Paula", provider: "11labs", voiceId: "paula", gender: "female", accent: "American", style: "Bright, friendly", lang: "en-US" },
    { id: "11l_steve", name: "Steve", provider: "11labs", voiceId: "steve", gender: "male", accent: "American", style: "Calm, trustworthy", lang: "en-US" },
    { id: "11l_drew", name: "Drew", provider: "11labs", voiceId: "drew", gender: "male", accent: "American", style: "Well-rounded", lang: "en-US" },
    { id: "11l_mark", name: "Mark", provider: "11labs", voiceId: "mark", gender: "male", accent: "American", style: "Casual, natural", lang: "en-US" },
    { id: "dg_asteria", name: "Asteria", provider: "deepgram", voiceId: "asteria", gender: "female", accent: "American", style: "Clear, low-latency", lang: "en-US" },
    { id: "dg_luna", name: "Luna", provider: "deepgram", voiceId: "luna", gender: "female", accent: "American", style: "Gentle", lang: "en-US" },
    { id: "dg_orion", name: "Orion", provider: "deepgram", voiceId: "orion", gender: "male", accent: "American", style: "Approachable", lang: "en-US" },
    { id: "dg_helios", name: "Helios", provider: "deepgram", voiceId: "helios", gender: "male", accent: "British", style: "Polished", lang: "en-GB" },
    { id: "oa_nova", name: "Nova", provider: "openai", voiceId: "nova", gender: "female", accent: "American", style: "Energetic", lang: "en-US" },
    { id: "oa_shimmer", name: "Shimmer", provider: "openai", voiceId: "shimmer", gender: "female", accent: "American", style: "Soft", lang: "en-US" },
    { id: "oa_onyx", name: "Onyx", provider: "openai", voiceId: "onyx", gender: "male", accent: "American", style: "Deep", lang: "en-US" },
    { id: "oa_alloy", name: "Alloy", provider: "openai", voiceId: "alloy", gender: "male", accent: "Neutral", style: "Balanced", lang: "en-US" },
    { id: "az_emma", name: "Emma", provider: "azure", voiceId: "emma", gender: "female", accent: "American", style: "Cheerful", lang: "en-US" },
    { id: "az_andrew", name: "Andrew", provider: "azure", voiceId: "andrew", gender: "male", accent: "American", style: "Warm", lang: "en-US" },
    { id: "ph_jennifer", name: "Jennifer", provider: "playht", voiceId: "jennifer", gender: "female", accent: "American", style: "Natural", lang: "en-US" },
    { id: "ph_will", name: "Will", provider: "playht", voiceId: "will", gender: "male", accent: "American", style: "Natural", lang: "en-US" },
];

export const VOICE_PROVIDER_LABEL: Record<VapiVoice["provider"], string> = {
    vapi: "Vapi",
    "11labs": "ElevenLabs",
    deepgram: "Deepgram Aura",
    openai: "OpenAI",
    azure: "Azure",
    playht: "PlayHT",
};

export const VOICE_PROVIDER_COLOR: Record<VapiVoice["provider"], string> = {
    vapi: "#5EEAD4",
    "11labs": "#E2E8F0",
    deepgram: "#13EF93",
    openai: "#10A37F",
    azure: "#0EA5E9",
    playht: "#F472B6",
};

export const VAPI_MODELS: { provider: string; label: string; models: string[] }[] = [
    { provider: "openai", label: "OpenAI", models: ["gpt-4.1-mini", "gpt-4.1", "gpt-4o", "gpt-4o-mini", "gpt-5-mini", "gpt-5"] },
    { provider: "anthropic", label: "Anthropic", models: ["claude-sonnet-4-6", "claude-sonnet-4-5-20250929", "claude-haiku-4-5-20251001"] },
    { provider: "google", label: "Google", models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"] },
    { provider: "groq", label: "Groq", models: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"] },
];

/** Language → Vapi transcriber. Deepgram nova-3 "multi" handles code-switching (e.g. Hinglish). */
export const VAPI_LANGUAGES: { label: string; transcriber: { provider: string; model?: string; language: string } }[] = [
    { label: "English", transcriber: { provider: "deepgram", model: "nova-3", language: "en" } },
    { label: "Hinglish (Hindi + English)", transcriber: { provider: "deepgram", model: "nova-3", language: "multi" } },
    { label: "Hindi", transcriber: { provider: "deepgram", model: "nova-2", language: "hi" } },
    { label: "Spanish", transcriber: { provider: "deepgram", model: "nova-3", language: "es" } },
    { label: "French", transcriber: { provider: "deepgram", model: "nova-3", language: "fr" } },
    { label: "German", transcriber: { provider: "deepgram", model: "nova-3", language: "de" } },
    { label: "Multilingual (auto)", transcriber: { provider: "deepgram", model: "nova-3", language: "multi" } },
];

export const VAPI_BACKGROUND = [
    { value: "off", label: "None" },
    { value: "office", label: "Office" },
    { value: "white-noise", label: "White noise" },
    { value: "city", label: "City" },
    { value: "crowd", label: "Busy room" },
];

/* ───────── Call analysis (sentiment) settings, sent to n8n via assistant metadata ───────── */

export type AnalysisSettings = {
    company: string;
    analysisPrompt: string;
    sentiments: string[];
    statuses: string[];
    positive: string[];
    shortCallSeconds: number;
    alertWebhookUrl: string;
    crmWebhookUrl: string;
};

export const DEFAULT_ANALYSIS_PROMPT = `You are a Lead Analyst AI for {{company}}. You analyse phone-call transcripts between the AI voice agent ({{agent_name}}) and a prospect. Classify the call outcome, the prospect's intent and their sentiment accurately — voicemails and automated systems must be flagged and separated from genuine human conversations, because this drives CRM routing.

GOLDEN RULE: read the whole transcript first. The prospect's LAST meaningful statement carries the strongest signal, but the full arc matters. A "User" line only counts as engagement if a live human is responding — IVRs, call-screening systems and answering machines are NOT prospect responses.

STEP 0 — VOICEMAIL / NO-CONTACT (always first)
- Voicemail / answering machine ("leave a message", "after the tone", "unable to answer", "you have reached …") → is_voicemail true, call_outcome "voicemail".
- Automated attendant / call screening ("please stay on the line", "I'll see if they're available") with no distinct human ever speaking → treat as voicemail.
- A live gatekeeper answers but the named prospect never speaks → is_voicemail false, call_outcome "gatekeeper_no_connect", sentiment "gatekeeper" (if allowed), a busy/no-contact lead status.
If is_voicemail is true: neutral sentiment, busy/no-contact status, 1-sentence note, skip the next steps.

STEP 1 — CALL OUTCOME: no_answer | gatekeeper_no_connect | short_disconnect | conversation | appointment_booked.

STEP 2 — LEAD STATUS (first matching rule wins): do-not-contact requests → DND-type status; confirmed date/time → appointment status; any discovery answers, shared business details, questions about the offer, or agreeing to receive info → interest status; engaged but bad timing → callback status; explicit rejection with zero curiosity → not-interested status (last resort only — never if they asked a question or shared details).

STEP 3 — SENTIMENT (prospect speech only, ignore the agent): weight the last meaningful statement but consider the whole arc. Sharing a real pain point is engagement, not neutral.

STEP 4 — NOTE: 2–4 full sentences for real conversations (specifics, numbers, objections, how it ended, what to do next); 1 labelled sentence for voicemail / gatekeeper calls.`;

export const DEFAULT_ANALYSIS: AnalysisSettings = {
    company: "",
    analysisPrompt: DEFAULT_ANALYSIS_PROMPT,
    sentiments: ["positive", "curious", "neutral", "hesitant", "negative", "angry", "gatekeeper"],
    statuses: ["Appointment Booked", "Expression Of Interest", "Callback - Plan Postponed", "Not Interested", "Busy", "DND"],
    positive: ["positive", "curious"],
    shortCallSeconds: 18,
    alertWebhookUrl: "",
    crmWebhookUrl: "",
};

/* ───────── Agent → Vapi assistant ───────── */

export type DeployableAgent = {
    name: string;
    direction: "outbound" | "inbound" | "both";
    language: string;
    firstMessage: string;
    voiceId: string;
    stability: number;
    llmProvider: string;
    model: string;
    systemPrompt: string;
    temperature: number;
    interruption: number;
    maxDuration: number;
    endCallPhrases: string;
    voicemail: boolean;
    voicemailMessage?: string;
    recording: boolean;
    backgroundSound: string;
    tools: { transfer: boolean; transferNumber: string; endCall: boolean; bookMeeting?: boolean; whatsappFollowup?: boolean; crmUpdate?: boolean };
    bookingLink?: string;
};

const sanitize = (s: string, max: number) => (s || "").slice(0, max);

/** Assistant metadata the n8n sentiment workflow reads (flat strings; lists joined with "|"). */
export function analysisMetadata(analysis: AnalysisSettings, workspaceId: string, agentName: string) {
    return {
        sp_workspace_id: workspaceId,
        sp_company: sanitize(analysis.company, 120),
        sp_agent_name: sanitize(agentName, 120),
        sp_analysis_prompt: sanitize(analysis.analysisPrompt, 12000),
        sp_sentiments: analysis.sentiments.join("|"),
        sp_statuses: analysis.statuses.join("|"),
        sp_positive: analysis.positive.join("|"),
        sp_short_call_seconds: String(analysis.shortCallSeconds),
        sp_alert_webhook: analysis.alertWebhookUrl.trim(),
        sp_crm_webhook: analysis.crmWebhookUrl.trim(),
        sp_source: "scalepods",
    };
}

export function webhookServer(base: string | undefined, secret: string | undefined, workspaceId: string) {
    if (!base) return undefined;
    const url = `${base}${base.includes("?") ? "&" : "?"}ws=${encodeURIComponent(workspaceId)}`;
    return { url, timeoutSeconds: 20, ...(secret ? { headers: { "x-scalepods-secret": secret } } : {}) };
}

export function buildAssistantPayload(agent: DeployableAgent) {
    const voice = VAPI_VOICES.find((v) => v.id === agent.voiceId) ?? VAPI_VOICES[0];
    const lang = VAPI_LANGUAGES.find((l) => l.label === agent.language) ?? VAPI_LANGUAGES[0];

    const tools: Record<string, unknown>[] = [];
    if (agent.tools.endCall) tools.push({ type: "endCall" });
    if (agent.tools.transfer && agent.tools.transferNumber.trim()) {
        tools.push({
            type: "transferCall",
            destinations: [{ type: "number", number: agent.tools.transferNumber.replace(/[^\d+]/g, ""), message: "Connecting you with a member of our team now." }],
        });
    }

    const extraInstructions: string[] = [];
    if (agent.tools.bookMeeting && agent.bookingLink) extraInstructions.push(`When the prospect agrees to a meeting, offer two time slots and tell them you'll send the booking link: ${agent.bookingLink}`);
    if (agent.tools.transfer) extraInstructions.push("If the caller asks for a human twice, or is upset, use the transferCall tool.");
    if (agent.tools.endCall) extraInstructions.push("When the conversation is complete, say a short goodbye and use the endCall tool.");

    const system = [agent.systemPrompt.trim(), extraInstructions.length ? `\n\n# Tool rules\n- ${extraInstructions.join("\n- ")}` : ""].join("");

    const voicePayload: Record<string, unknown> = { provider: voice.provider, voiceId: voice.voiceId };
    if (voice.provider === "11labs") voicePayload.stability = Math.round(agent.stability * 100) / 100;

    const payload: Record<string, unknown> = {
        name: sanitize(agent.name, 40) || "ScalePods agent",
        firstMessage: agent.firstMessage,
        firstMessageMode: agent.direction === "inbound" ? "assistant-speaks-first" : "assistant-speaks-first",
        model: {
            provider: agent.llmProvider,
            model: agent.model,
            temperature: agent.temperature,
            messages: [{ role: "system", content: system }],
            ...(tools.length ? { tools } : {}),
        },
        voice: voicePayload,
        transcriber: lang.transcriber,
        endCallPhrases: agent.endCallPhrases.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 10),
        maxDurationSeconds: Math.round(agent.maxDuration * 60),
        backgroundSound: VAPI_BACKGROUND.some((b) => b.value === agent.backgroundSound) ? agent.backgroundSound : "office",
        stopSpeakingPlan: { voiceSeconds: Math.round((0.5 - agent.interruption * 0.4) * 100) / 100 },
        artifactPlan: { recordingEnabled: agent.recording },
        serverMessages: ["end-of-call-report"],
    };
    if (!agent.voicemail) payload.voicemailDetection = "off";
    else if (agent.voicemailMessage) payload.voicemailMessage = agent.voicemailMessage;
    return payload;
}
