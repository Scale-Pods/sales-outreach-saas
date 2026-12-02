export type Channel = "email" | "whatsapp" | "voice";

export const CHANNEL_META: Record<Channel, { label: string; color: string; settingsHref: string }> = {
    email: { label: "Email", color: "#60A5FA", settingsHref: "/dashboard/email/settings" },
    whatsapp: { label: "WhatsApp", color: "#34D399", settingsHref: "/dashboard/whatsapp/settings" },
    voice: { label: "Voice", color: "#A78BFA", settingsHref: "/dashboard/voice/setup" },
};

/* ───────── Knowledge base ───────── */

export type KbDoc = {
    id: string;
    name: string;
    size: number;
    type: string;
    status: "processing" | "indexed" | "failed";
    chunks: number;
    addedAt: string;
};
export type KbSite = { id: string; url: string; depth: number; pages: number; status: "crawling" | "indexed"; addedAt: string };
export type KbFaq = { id: string; question: string; answer: string };

export type KnowledgeBase = {
    docs: KbDoc[];
    sites: KbSite[];
    faqs: KbFaq[];
    companyBrief: string;
    chunkSize: number;
    topK: number;
    embeddingModel: string;
    strictGrounding: boolean;
};

export const DEFAULT_KB: KnowledgeBase = {
    docs: [],
    sites: [],
    faqs: [],
    companyBrief: "",
    chunkSize: 800,
    topK: 5,
    embeddingModel: "text-embedding-3-small",
    strictGrounding: true,
};

/* ───────── AI prompts & reply triggers ───────── */

export const INTENTS = [
    { value: "interested", label: "Interested / positive reply" },
    { value: "meeting", label: "Meeting or demo request" },
    { value: "pricing", label: "Pricing question" },
    { value: "question", label: "Product question" },
    { value: "objection", label: "Objection / pushback" },
    { value: "not_now", label: "Not right now / follow up later" },
    { value: "not_interested", label: "Not interested" },
    { value: "unsubscribe", label: "Unsubscribe / stop" },
    { value: "ooo", label: "Out of office / auto-reply" },
    { value: "wrong_person", label: "Wrong person / referral" },
    { value: "keyword", label: "Contains keywords" },
    { value: "any", label: "Any inbound reply" },
];

export const TRIGGER_ACTIONS = [
    { value: "auto_reply", label: "AI auto-reply" },
    { value: "draft", label: "Draft reply for approval" },
    { value: "book_meeting", label: "Send booking link" },
    { value: "handoff", label: "Hand off to a human" },
    { value: "template", label: "Send saved template" },
    { value: "stop", label: "Stop sequence & tag lead" },
    { value: "schedule_followup", label: "Schedule follow-up" },
];

export type ReplyTrigger = {
    id: string;
    name: string;
    intent: string;
    keywords: string;
    action: string;
    prompt: string;
    delayMinutes: number;
    enabled: boolean;
};

export type AiConfig = {
    provider: string;
    model: string;
    temperature: number;
    maxTokens: number;
    persona: string;
    systemPrompt: string;
    tone: string;
    language: string;
    signature: string;
    bookingLink: string;
    businessHoursOnly: boolean;
    hoursStart: string;
    hoursEnd: string;
    timezone: string;
    maxAutoReplies: number;
    requireApprovalFirst: boolean;
    blockedTopics: string;
    triggers: ReplyTrigger[];
};

export const AI_PROVIDERS = [
    { value: "openai", label: "OpenAI", models: ["gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini"] },
    { value: "anthropic", label: "Anthropic", models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] },
    { value: "google", label: "Google Gemini", models: ["gemini-2.5-pro", "gemini-2.5-flash"] },
    { value: "groq", label: "Groq", models: ["llama-3.3-70b-versatile", "mixtral-8x7b"] },
];

const t = (id: string, name: string, intent: string, action: string, prompt: string, delayMinutes = 0, keywords = ""): ReplyTrigger => ({
    id,
    name,
    intent,
    keywords,
    action,
    prompt,
    delayMinutes,
    enabled: true,
});

export function defaultAiConfig(channel: Channel): AiConfig {
    const isEmail = channel === "email";
    return {
        provider: "openai",
        model: "gpt-4.1-mini",
        temperature: 0.4,
        maxTokens: isEmail ? 600 : 300,
        persona: "Sarah, Sales Development Rep",
        systemPrompt: isEmail
            ? "You are {{persona}} at {{company}}. You reply to inbound email replies from prospects. Keep replies short (60–120 words), warm and specific. Always ground answers in the knowledge base. Never invent prices, dates or features. If unsure, offer to connect the prospect with a specialist. End with a single clear call to action."
            : "You are {{persona}} at {{company}}, replying on WhatsApp. Write like a helpful human: 1–3 short sentences, no long paragraphs, no markdown headings. Use the knowledge base for facts. Never invent prices or commitments. Ask one question at a time to move the conversation forward.",
        tone: "Friendly & professional",
        language: "Auto-detect (reply in sender's language)",
        signature: isEmail ? "Best,\nSarah\nScalePods · Sales" : "",
        bookingLink: "https://cal.com/your-team/intro",
        businessHoursOnly: false,
        hoursStart: "09:00",
        hoursEnd: "18:00",
        timezone: "Asia/Kolkata",
        maxAutoReplies: isEmail ? 3 : 6,
        requireApprovalFirst: isEmail,
        blockedTopics: "legal advice, discounts above 15%, competitor comparisons",
        triggers: [
            t("trg_interest", "Positive interest", "interested", "auto_reply", "Thank them, answer any question using the knowledge base, and propose two time slots or share {{booking_link}}."),
            t("trg_meeting", "Meeting request", "meeting", "book_meeting", "Confirm enthusiasm and share {{booking_link}}. Mention the meeting is 20 minutes."),
            t("trg_pricing", "Pricing question", "pricing", "draft", "Share pricing tiers from the knowledge base only. If enterprise, offer a call."),
            t("trg_objection", "Objection handling", "objection", "auto_reply", "Acknowledge the concern, address it with one proof point from the knowledge base, and ask a soft follow-up question."),
            t("trg_later", "Follow up later", "not_now", "schedule_followup", "Acknowledge politely and confirm we'll check back. Schedule follow-up in 14 days.", 0),
            t("trg_unsub", "Unsubscribe", "unsubscribe", "stop", "Confirm removal in one sentence. Stop all sequences and mark lead as Do Not Contact."),
            t("trg_ooo", "Out of office", "ooo", "schedule_followup", "Do not reply. Reschedule the next step for the return date if found, otherwise +7 days."),
        ],
    };
}

/* ───────── n8n automation ───────── */

export type AutomationConfig = {
    enabled: boolean;
    inboundSecret: string;
    replyWebhook: string;
    eventsWebhook: string;
    sentimentWebhook: string;
    authHeader: string;
    authValue: string;
    events: Record<string, boolean>;
    retries: number;
};

export const CHANNEL_EVENTS: Record<Channel, { value: string; label: string }[]> = {
    email: [
        { value: "reply.received", label: "Reply received" },
        { value: "reply.sent", label: "AI reply sent" },
        { value: "email.bounced", label: "Email bounced" },
        { value: "lead.unsubscribed", label: "Lead unsubscribed" },
        { value: "meeting.booked", label: "Meeting booked" },
    ],
    whatsapp: [
        { value: "message.received", label: "Message received" },
        { value: "message.sent", label: "AI reply sent" },
        { value: "message.delivered", label: "Delivered / read receipts" },
        { value: "template.status", label: "Template approval status" },
        { value: "handoff.requested", label: "Human handoff requested" },
    ],
    voice: [
        { value: "call.started", label: "Call started" },
        { value: "call.ended", label: "Call ended" },
        { value: "call.analyzed", label: "Sentiment analysis ready" },
        { value: "transcript.ready", label: "Transcript ready" },
        { value: "meeting.booked", label: "Meeting booked on call" },
    ],
};

export function defaultAutomation(channel: Channel): AutomationConfig {
    return {
        enabled: false,
        inboundSecret: "",
        replyWebhook: "",
        eventsWebhook: "",
        sentimentWebhook: "",
        authHeader: "X-ScalePods-Signature",
        authValue: "",
        events: Object.fromEntries(CHANNEL_EVENTS[channel].map((e) => [e.value, true])),
        retries: 3,
    };
}

export function formatBytes(n: number) {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
