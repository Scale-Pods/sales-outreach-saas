/**
 * Which calling stack a workspace uses (client + server safe). The country gives a RECOMMENDATION, and the
 * customer chooses: any country can use any setup.
 *   US / UK / elsewhere → recommended: Twilio numbers + Vapi agents
 *   UAE                 → recommended: Maqsam numbers (SIP trunk) + Vapi agents
 *   India               → recommended: Dialnexa for both the agent and the number
 */
export type VoiceStack = "twilio_vapi" | "maqsam_vapi" | "dialnexa";

export const STACKS: Record<VoiceStack, { name: string; voice: string; telephony: string; why: string }> = {
    twilio_vapi: { name: "Vapi + Twilio", voice: "Vapi", telephony: "Twilio", why: "Twilio sells numbers in the US, UK and most countries, and Vapi runs the AI agent on them." },
    maqsam_vapi: { name: "Vapi + Maqsam", voice: "Vapi", telephony: "Maqsam", why: "Maqsam is a UAE telephony provider with local numbers. Its line connects to your Vapi agent over SIP." },
    dialnexa: { name: "Dialnexa", voice: "Dialnexa", telephony: "Dialnexa", why: "Dialnexa provides Indian numbers and the AI agent in one account, billed in rupees." },
};

export const MARKETS = [
    { value: "US", label: "United States" },
    { value: "GB", label: "United Kingdom" },
    { value: "AE", label: "United Arab Emirates" },
    { value: "IN", label: "India" },
    { value: "OTHER", label: "Another country" },
] as const;
export type Market = (typeof MARKETS)[number]["value"];

export const INDUSTRIES = ["Software / IT", "Real estate", "Finance / Insurance", "Healthcare", "Education", "E-commerce / Retail", "Hospitality / Travel", "Recruitment / HR", "Professional services", "Other"];
export const USE_CASES = ["Lead qualification", "Appointment booking", "Follow-ups", "Customer support", "Reminders / collections", "Surveys", "Other"];
export const VOLUMES = ["Under 500", "500 – 2,000", "2,000 – 10,000", "More than 10,000"];
export const DIRECTIONS = [
    { value: "outbound", label: "Outbound: the agent calls people" },
    { value: "inbound", label: "Inbound: the agent answers calls" },
    { value: "both", label: "Both" },
];

export type VoiceProfile = {
    company: string;
    contactName: string;
    contactPhone: string;
    website: string;
    industry: string;
    /** where the people being called are: decides the RECOMMENDED stack */
    market: Market;
    useCase: string;
    volume: string;
    direction: string;
    /** the setup the customer chose (the recommendation unless they picked another) */
    stack: VoiceStack;
    completedAt: string;
};

export const isStack = (v: unknown): v is VoiceStack => typeof v === "string" && v in STACKS;

/** The setup we recommend for the country. It is only a suggestion. */
export const stackFor = (market: string): VoiceStack => (market === "IN" ? "dialnexa" : market === "AE" ? "maqsam_vapi" : "twilio_vapi");

/** Every field except the website is required. Returns the cleaned answers or a message to show. */
export function parseProfile(b: Record<string, unknown>): { profile: VoiceProfile } | { error: string } {
    const text = (k: string, n = 120) => String(b[k] ?? "").trim().slice(0, n);
    const company = text("company");
    const contactName = text("contactName");
    const contactPhone = text("contactPhone", 24).replace(/[^\d+]/g, "");
    const industry = text("industry");
    const market = text("market", 8) as Market;
    const useCase = text("useCase");
    const volume = text("volume");
    const direction = text("direction", 10);
    // the customer's own pick; without one, the recommendation for the country
    const picked = text("stack", 20);
    if (company.length < 2) return { error: "Enter your company name" };
    if (contactName.length < 2) return { error: "Enter your name" };
    if (!/^\+\d{8,15}$/.test(contactPhone)) return { error: "Enter your phone number with the country code, e.g. +971501234567" };
    if (!INDUSTRIES.includes(industry)) return { error: "Pick your industry" };
    if (!MARKETS.some((m) => m.value === market)) return { error: "Pick the country you will call" };
    if (!USE_CASES.includes(useCase)) return { error: "Pick what the calls are for" };
    if (!VOLUMES.includes(volume)) return { error: "Pick your expected calls per month" };
    if (!DIRECTIONS.some((d) => d.value === direction)) return { error: "Pick outbound, inbound or both" };
    return { profile: { company, contactName, contactPhone, website: text("website", 200), industry, market, useCase, volume, direction, stack: isStack(picked) ? picked : stackFor(market), completedAt: new Date().toISOString() } };
}

/* Dialnexa ids carry a prefix, so one look tells which provider an agent / number / call belongs to (Vapi ids are UUIDs). */
export const isDialnexaAgent = (id: unknown) => /^agent_[\w-]+$/.test(String(id ?? ""));
export const isDialnexaNumber = (id: unknown) => /^phn_[\w-]+$/.test(String(id ?? ""));
export const isDialnexaCall = (id: unknown) => /^call_[\w-]+$/.test(String(id ?? ""));
