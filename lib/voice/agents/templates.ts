import { VAPI_VOICES, VOICE_PROVIDER_COLOR, VOICE_PROVIDER_LABEL, VAPI_LANGUAGES, VAPI_BACKGROUND } from "@/lib/voice/vapi/catalog";
import type { VapiVoice } from "@/lib/voice/vapi/catalog";

export type VoiceSource = "scalepods" | "vapi" | "sarvam" | "dialnexa";

export type VoiceAgent = {
    id: string;
    name: string;
    source: VoiceSource;
    externalId?: string;
    status: "draft" | "live" | "paused";
    templateId?: string;
    useCase: string;
    direction: "outbound" | "inbound" | "both";
    language: string;
    firstMessage: string;
    voiceId: string;
    speed: number;
    stability: number;
    llmProvider: string;
    model: string;
    systemPrompt: string;
    temperature: number;
    transcriber: string;
    interruption: number;
    silenceTimeout: number;
    maxDuration: number;
    endCallPhrases: string;
    voicemail: boolean;
    recording: boolean;
    backgroundSound: string;
    tools: { bookMeeting: boolean; transfer: boolean; transferNumber: string; whatsappFollowup: boolean; crmUpdate: boolean; endCall: boolean };
    numberId?: string; // Vapi phone-number id
    voicemailMessage?: string;
    bookingLink?: string;
    deployedAt?: string; // last successful push to Vapi
    createdAt: string;
    updatedAt: string;
};

/** Voices, languages and ambience are the Vapi-supported catalogue (see lib/vapi/catalog.ts). */
export type Voice = VapiVoice;
export const VOICES = VAPI_VOICES;
export const voiceProviderLabel = (v: Voice) => VOICE_PROVIDER_LABEL[v.provider];
export const voiceProviderColor = (v: Voice) => VOICE_PROVIDER_COLOR[v.provider];
export const LANGUAGES = VAPI_LANGUAGES.map((l) => l.label);
export const BACKGROUND = VAPI_BACKGROUND;

export type VoiceTemplate = {
    id: string;
    name: string;
    category: string;
    description: string;
    color: string;
    direction: VoiceAgent["direction"];
    voiceId: string;
    language: string;
    firstMessage: string;
    systemPrompt: string;
    tools: Partial<VoiceAgent["tools"]>;
};

export const VOICE_TEMPLATES: VoiceTemplate[] = [
    {
        id: "sdr",
        name: "Lead qualification SDR",
        category: "Sales",
        description: "Calls new leads within minutes, qualifies on BANT and books a demo.",
        color: "#60A5FA",
        direction: "outbound",
        voiceId: "11l_sarah",
        language: "English",
        firstMessage: "Hi {{first_name}}, this is Sarah from {{company}}. You recently showed interest in our platform — do you have two minutes?",
        systemPrompt:
            "You are Sarah, an SDR at {{company}}. Goal: qualify the lead and book a demo.\n\n1. Confirm you're speaking to the right person.\n2. Ask about their current process and biggest challenge.\n3. Qualify: budget, decision maker, timeline.\n4. If qualified, offer two demo slots and book with the book_meeting tool.\n5. If not a fit, thank them and end politely.\n\nKeep turns under 2 sentences. Never invent pricing — use the knowledge base.",
        tools: { bookMeeting: true, crmUpdate: true, whatsappFollowup: true },
    },
    {
        id: "appointment",
        name: "Appointment setter",
        category: "Sales",
        description: "Re-engages warm leads and schedules meetings on your calendar.",
        color: "#A78BFA",
        direction: "outbound",
        voiceId: "vapi_kylie",
        language: "English",
        firstMessage: "Hi {{first_name}}! It's Aria from {{company}}, following up on your enquiry. Is now a good time?",
        systemPrompt: "You book meetings. Confirm interest, check the calendar with book_meeting, offer the two nearest slots, confirm the time zone and send a WhatsApp confirmation.",
        tools: { bookMeeting: true, whatsappFollowup: true },
    },
    {
        id: "receptionist",
        name: "Inbound receptionist",
        category: "Support",
        description: "Answers every inbound call 24/7, routes or takes messages.",
        color: "#34D399",
        direction: "inbound",
        voiceId: "az_emma",
        language: "English",
        firstMessage: "Thank you for calling {{company}}, this is Charlotte. How can I help you today?",
        systemPrompt: "You are the front desk for {{company}}. Identify the caller's need, answer from the knowledge base, and transfer to a human for billing or complaints. Take a message if no one is available.",
        tools: { transfer: true, crmUpdate: true },
    },
    {
        id: "support",
        name: "Customer support",
        category: "Support",
        description: "Resolves FAQs, order status and troubleshooting from your KB.",
        color: "#38BDF8",
        direction: "inbound",
        voiceId: "dg_asteria",
        language: "English",
        firstMessage: "Hi, you've reached {{company}} support. Can I have your name and order or account number?",
        systemPrompt: "Resolve the customer's issue using only the knowledge base. Verify identity first. Escalate with transfer if the customer asks for a human twice or is upset.",
        tools: { transfer: true, endCall: true },
    },
    {
        id: "realestate",
        name: "Real estate enquiry",
        category: "Real estate",
        description: "Qualifies property buyers by budget, location and timeline.",
        color: "#F59E0B",
        direction: "both",
        voiceId: "11l_andrea",
        language: "English",
        firstMessage: "Hello {{first_name}}, this is Layla from {{company}}. I'm calling about the property you enquired about — are you looking to buy or rent?",
        systemPrompt: "Qualify property leads: buy vs rent, budget range, preferred areas, bedrooms, move-in timeline, financing. Offer a site visit and book it.",
        tools: { bookMeeting: true, whatsappFollowup: true, crmUpdate: true },
    },
    {
        id: "hindi_sales",
        name: "Hindi / Hinglish sales",
        category: "Sales",
        description: "Natural Hinglish conversations for Indian SMB and D2C leads.",
        color: "#F97316",
        direction: "outbound",
        voiceId: "vapi_neha",
        language: "Hinglish (Hindi + English)",
        firstMessage: "Namaste {{first_name}} ji, main Anushka bol rahi hoon {{company}} se. Kya aapke paas do minute hain?",
        systemPrompt: "Speak natural Hinglish. Understand the customer's need, explain the offer in simple words, handle price objections politely, and book a callback or demo.",
        tools: { bookMeeting: true, whatsappFollowup: true },
    },
    {
        id: "collections",
        name: "Payment reminder",
        category: "Finance",
        description: "Polite, compliant reminders for upcoming or overdue payments.",
        color: "#F87171",
        direction: "outbound",
        voiceId: "11l_steve",
        language: "English",
        firstMessage: "Hello, may I speak with {{first_name}}? This is James from {{company}} regarding your account.",
        systemPrompt: "Verify identity, remind about the amount and due date, offer to send a payment link on WhatsApp, and record any promise-to-pay date. Never threaten. Be respectful and compliant.",
        tools: { whatsappFollowup: true, crmUpdate: true },
    },
    {
        id: "survey",
        name: "Feedback survey",
        category: "Customer success",
        description: "Collects NPS and feedback after purchase or onboarding.",
        color: "#5EEAD4",
        direction: "outbound",
        voiceId: "dg_orion",
        language: "English",
        firstMessage: "Hi {{first_name}}, it's Orion from {{company}}. Could I get 60 seconds of feedback on your recent experience?",
        systemPrompt: "Ask: 1) NPS 0–10, 2) what went well, 3) what to improve. Thank them. Flag scores ≤ 6 for follow-up via crm_update.",
        tools: { crmUpdate: true, endCall: true },
    },
];

export function newAgent(partial: Partial<VoiceAgent> = {}): VoiceAgent {
    const now = new Date().toISOString();
    return {
        id: `agt_${Math.random().toString(36).slice(2, 10)}`,
        name: "Untitled agent",
        source: "scalepods",
        status: "draft",
        useCase: "Custom",
        direction: "outbound",
        language: "English",
        firstMessage: "Hi {{first_name}}, this is Sarah from {{company}}. Do you have a quick minute?",
        voiceId: "11l_sarah",
        speed: 1,
        stability: 0.6,
        llmProvider: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "",
        temperature: 0.5,
        transcriber: "Deepgram Nova-3",
        interruption: 0.5,
        silenceTimeout: 20,
        maxDuration: 10,
        endCallPhrases: "goodbye, bye, have a nice day",
        voicemail: true,
        recording: true,
        backgroundSound: "office",
        tools: { bookMeeting: false, transfer: false, transferNumber: "", whatsappFollowup: false, crmUpdate: true, endCall: true },
        createdAt: now,
        updatedAt: now,
        ...partial,
    };
}

export function agentFromTemplate(t: VoiceTemplate): VoiceAgent {
    const a = newAgent({
        name: t.name,
        templateId: t.id,
        useCase: t.category,
        direction: t.direction,
        voiceId: t.voiceId,
        language: t.language,
        firstMessage: t.firstMessage,
        systemPrompt: t.systemPrompt,
    });
    a.tools = { ...a.tools, ...t.tools };
    return a;
}

export type PhoneNumber = {
    id: string;
    number: string;
    label: string;
    provider: "twilio" | "plivo" | "vobiz" | "sip";
    country: string;
    sipUri?: string;
    agentId?: string;
    addedAt: string;
};

export const TELEPHONY = [
    { id: "twilio" as const, name: "Twilio", color: "#F22F46", sub: "Global numbers · Elastic SIP" },
    { id: "plivo" as const, name: "Plivo", color: "#22C55E", sub: "Global numbers · lower cost" },
    { id: "vobiz" as const, name: "Vobiz", color: "#38BDF8", sub: "Indian DIDs · TRAI compliant" },
    { id: "sip" as const, name: "Custom SIP trunk", color: "#94A3B8", sub: "Bring any carrier via SIP" },
];
