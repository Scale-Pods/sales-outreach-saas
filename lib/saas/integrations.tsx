"use client";

import { useCallback, useEffect, useState } from "react";
import type { ComponentType } from "react";
import { FaAws, FaMicrosoft, FaSalesforce, FaSlack } from "react-icons/fa";
import { TbBrandOpenai, TbBrandTwilio } from "react-icons/tb";
import {
    SiAnthropic, SiBrevo, SiCaldotcom, SiCalendly, SiDeepgram, SiElevenlabs, SiGmail, SiGooglecalendar,
    SiGooglegemini, SiGooglesheets, SiHubspot, SiMailgun, SiMeta, SiN8N, SiResend, SiWhatsapp, SiZoho,
} from "react-icons/si";
import { AudioLines, Mail, PhoneCall, Radio, Server, Waves } from "lucide-react";

export type IntegrationCategory = "email" | "whatsapp" | "voice" | "telephony" | "ai" | "crm";

export type FieldDef = {
    key: string;
    label: string;
    type?: "text" | "secret" | "url" | "select";
    placeholder?: string;
    hint?: string;
    options?: string[];
    required?: boolean;
};

export type Integration = {
    id: string;
    name: string;
    category: IntegrationCategory;
    description: string;
    icon: ComponentType<any>;
    color: string;
    auth: "oauth" | "apikey";
    fields: FieldDef[];
    docsUrl?: string;
    popular?: boolean;
};

export const CATEGORY_META: Record<IntegrationCategory, { label: string; description: string }> = {
    email: { label: "Email", description: "Mailboxes and sending providers for campaigns and AI replies." },
    whatsapp: { label: "WhatsApp", description: "WhatsApp Business API providers." },
    voice: { label: "Voice AI platforms", description: "Bring existing voice agents or use their voices and models." },
    telephony: { label: "Telephony", description: "Phone numbers and SIP trunks for inbound and outbound calls." },
    ai: { label: "AI models", description: "Your own LLM keys for replies, classification and sentiment." },
    crm: { label: "CRM", description: "Push qualified leads and call outcomes into Zoho CRM." },
};

const secret = (key: string, label: string, placeholder?: string, hint?: string): FieldDef => ({ key, label, type: "secret", placeholder, hint, required: true });
const text = (key: string, label: string, placeholder?: string, hint?: string, required = true): FieldDef => ({ key, label, type: "text", placeholder, hint, required });

export const INTEGRATIONS: Integration[] = [
    /* Email */
    { id: "gmail", name: "Google Workspace", category: "email", description: "Connect Gmail / Workspace mailboxes with OAuth.", icon: SiGmail, color: "#EA4335", auth: "oauth", fields: [], popular: true },
    { id: "outlook", name: "Microsoft 365", category: "email", description: "Connect Outlook / Exchange Online mailboxes.", icon: FaMicrosoft, color: "#0078D4", auth: "oauth", fields: [], popular: true },
    {
        id: "smtp", name: "SMTP / IMAP", category: "email", description: "Any mailbox via SMTP for sending and IMAP for reply detection.", icon: Server, color: "#94A3B8", auth: "apikey",
        fields: [text("smtpHost", "SMTP host", "smtp.yourdomain.com"), text("smtpPort", "SMTP port", "587"), text("imapHost", "IMAP host", "imap.yourdomain.com"), text("username", "Username", "you@yourdomain.com"), secret("password", "Password / app password")],
    },
    { id: "ses", name: "Amazon SES", category: "email", description: "High-volume sending through AWS SES.", icon: FaAws, color: "#FF9900", auth: "apikey", fields: [text("region", "Region", "ap-south-1"), text("accessKeyId", "Access key ID"), secret("secretAccessKey", "Secret access key")] },
    { id: "mailgun", name: "Mailgun", category: "email", description: "Transactional and bulk sending via Mailgun.", icon: SiMailgun, color: "#F06B66", auth: "apikey", fields: [text("domain", "Sending domain", "mg.yourdomain.com"), secret("apiKey", "API key")] },
    { id: "resend", name: "Resend", category: "email", description: "Developer-first email API.", icon: SiResend, color: "#E2E8F0", auth: "apikey", fields: [secret("apiKey", "API key", "re_…")] },
    { id: "brevo", name: "Brevo", category: "email", description: "Sendinblue / Brevo SMTP relay.", icon: SiBrevo, color: "#0B996E", auth: "apikey", fields: [secret("apiKey", "API key", "xkeysib-…")] },

    /* WhatsApp */
    {
        id: "meta_whatsapp", name: "Meta Cloud API", category: "whatsapp", description: "Official WhatsApp Business Platform, direct from Meta.", icon: SiMeta, color: "#0866FF", auth: "apikey", popular: true,
        fields: [text("wabaId", "WhatsApp Business Account ID"), text("phoneNumberId", "Phone number ID"), secret("accessToken", "Permanent access token", "EAAG…"), text("appId", "App ID"), secret("appSecret", "App secret")],
    },

    /* Voice AI platforms */
    { id: "vapi", name: "Vapi", category: "voice", description: "Import Vapi assistants and run them on your numbers.", icon: Waves, color: "#5EEAD4", auth: "apikey", popular: true, fields: [secret("apiKey", "Private API key"), text("orgId", "Org ID (optional)", "", "", false)] },
    { id: "sarvam", name: "Sarvam AI", category: "voice", description: "Indic-language voice agents, STT and TTS.", icon: AudioLines, color: "#F97316", auth: "apikey", popular: true, fields: [secret("apiKey", "API subscription key")] },
    { id: "dialnexa", name: "DialNexa", category: "voice", description: "AI voice agents and Indian phone numbers in one account.", icon: Radio, color: "#A78BFA", auth: "apikey", fields: [secret("apiKey", "API key", "key_id:secret", "Dialnexa → Settings → API Keys")] },
    { id: "elevenlabs", name: "ElevenLabs", category: "voice", description: "Premium neural voices and voice cloning.", icon: SiElevenlabs, color: "#E2E8F0", auth: "apikey", fields: [secret("apiKey", "API key")] },
    { id: "deepgram", name: "Deepgram", category: "voice", description: "Low-latency speech-to-text and Aura voices.", icon: SiDeepgram, color: "#13EF93", auth: "apikey", fields: [secret("apiKey", "API key")] },

    /* Telephony */
    { id: "twilio", name: "Twilio", category: "telephony", description: "Buy or import numbers worldwide, Elastic SIP.", icon: TbBrandTwilio, color: "#F22F46", auth: "apikey", popular: true, fields: [text("accountSid", "Account SID", "AC…"), secret("authToken", "Auth token")] },
    { id: "plivo", name: "Plivo", category: "telephony", description: "Voice numbers and SIP trunking with Plivo.", icon: PhoneCall, color: "#22C55E", auth: "apikey", fields: [text("authId", "Auth ID", "MA…"), secret("authToken", "Auth token")] },
    { id: "vobiz", name: "Vobiz", category: "telephony", description: "Indian DIDs and SIP trunks via Vobiz.", icon: PhoneCall, color: "#38BDF8", auth: "apikey", fields: [text("accountId", "Account ID"), secret("apiKey", "API key"), text("sipDomain", "SIP domain", "sip.vobiz.ai", "", false)] },

    {
        id: "maqsam", name: "Maqsam", category: "telephony", description: "Gulf (UAE, Saudi Arabia, Qatar, Kuwait, Bahrain, Oman) numbers over a SIP trunk, used with Vapi. Connect Vapi first.", icon: PhoneCall, color: "#60A5FA", auth: "apikey",
        fields: [
            text("phoneNumber", "Maqsam number", "+971…"),
            text("sipServer", "SIP server", "From Maqsam support"),
            text("sipPort", "SIP port", "5060", "", false),
            text("protocol", "Protocol", "udp, tcp, tls or tls/srtp", "", false),
            text("username", "SIP user name", "", "", false),
            { ...secret("password", "SIP password"), required: false },
            text("accessKeyId", "API access key ID", "", "Optional", false),
            { ...secret("accessSecret", "API access secret"), required: false },
            text("baseUrl", "Maqsam domain", "maqsam.com", "", false),
        ],
    },

    /* AI */
    { id: "openai", name: "OpenAI", category: "ai", description: "GPT models for replies and classification.", icon: TbBrandOpenai, color: "#10A37F", auth: "apikey", popular: true, fields: [secret("apiKey", "API key", "sk-…"), text("model", "Model", "gpt-4o-mini", "", false)] },
    { id: "anthropic", name: "Anthropic", category: "ai", description: "Claude models for high-quality replies.", icon: SiAnthropic, color: "#D97757", auth: "apikey", fields: [secret("apiKey", "API key", "sk-ant-…"), text("model", "Model", "claude-opus-5-5", "", false)] },
    { id: "gemini", name: "Google Gemini", category: "ai", description: "Gemini models via Google AI Studio.", icon: SiGooglegemini, color: "#8E75F0", auth: "apikey", fields: [secret("apiKey", "API key")] },


    /* CRM */
    { id: "zoho", name: "Zoho CRM", category: "crm", description: "Two-way sync of leads, deals, call outcomes and notes.", icon: SiZoho, color: "#E42527", auth: "oauth", fields: [] },
];

export const getIntegration = (id: string) => INTEGRATIONS.find((i) => i.id === id);

export type CredentialRecord = {
    status: "connected" | "error";
    /** non-secret fields only (e.g. SMTP host); secrets never reach the browser */
    values: Record<string, string>;
    /** masked secrets, e.g. { apiKey: "sk-1••••••9f2c" } */
    masked: Record<string, string>;
    account?: string;
    label?: string;
    connectedAt: string;
};
type CredentialData = { records: Record<string, CredentialRecord>; all: (CredentialRecord & { provider: string })[] };

/** Integration keys live in Supabase Vault (/api/workspace/credentials); this is a per-page-load cache of the masked view. */
let credCache: CredentialData | null = null;
let credLoading: Promise<CredentialData> | null = null;
export function loadCredentials(force = false): Promise<CredentialData> {
    if (!credLoading || force) {
        credLoading = fetch("/api/workspace/credentials", { cache: "no-store" })
            .then(async (r) => {
                const d = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(d.error || `Could not load credentials (${r.status})`);
                return { records: d.records ?? {}, all: d.all ?? [] } as CredentialData;
            })
            .catch(() => ({ records: {}, all: [] }) as CredentialData)
            .then((d) => {
                credCache = d;
                window.dispatchEvent(new Event("sp:credentials"));
                return d;
            });
    }
    return credLoading;
}

async function send(method: "POST" | "DELETE", url: string, body?: unknown) {
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || `Request failed (${res.status})`);
    return d;
}

export function useCredentials() {
    const [data, setData] = useState<CredentialData | null>(credCache);
    useEffect(() => {
        let live = true;
        loadCredentials().then((d) => live && setData(d));
        const on = () => live && setData(credCache);
        window.addEventListener("sp:credentials", on);
        return () => {
            live = false;
            window.removeEventListener("sp:credentials", on);
        };
    }, []);
    /** Saves to Supabase Vault. Blank secret fields keep the saved value. Throws with the server message on failure. */
    const connect = useCallback(async (id: string, values: Record<string, string>, account?: string, label?: string) => {
        const publicKeys = (getIntegration(id)?.fields ?? []).filter((f) => f.type !== "secret").map((f) => f.key);
        const r = await send("POST", "/api/workspace/credentials", { provider: id, values, account, publicKeys, label });
        await loadCredentials(true);
        return r;
    }, []);
    const disconnect = useCallback(async (id: string, label?: string) => {
        await send("DELETE", `/api/workspace/credentials?provider=${encodeURIComponent(id)}${label ? `&label=${encodeURIComponent(label)}` : ""}`);
        await loadCredentials(true);
    }, []);
    const records = data?.records ?? {};
    const isConnected = (id: string) => records[id]?.status === "connected";
    return { records, all: data?.all ?? [], connect, disconnect, isConnected, loaded: !!data };
}

export function maskSecret(v: string) {
    if (!v) return "";
    if (v.length <= 8) return "••••••••";
    return `${v.slice(0, 4)}••••••${v.slice(-4)}`;
}

export const MAIL_ICON = Mail;
