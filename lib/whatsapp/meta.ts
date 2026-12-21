/**
 * Meta WhatsApp Cloud API basics for the sales app: shared Meta app settings, Graph calls,
 * webhook signature check, phone number normalisation and the per-number webhook address.
 *
 * The sales app shares one Meta app with the other ScalePods tools (the HR app set it up).
 * The app's main webhook address belongs to the HR app, so every number connected here
 * gets its own webhook address (Meta's phone-number-level override) pointing at the sales app.
 * Never set an override on the customer's WABA: the HR app's connect flow re-subscribes the
 * WABA with no body, which Meta says removes a WABA-level override.
 */
import crypto from "node:crypto";

/** Same id the HR app uses for ScalePods' managed line; override with WHATSAPP_PLATFORM_PHONE_NUMBER_ID. */
const HR_PLATFORM_PHONE_NUMBER_ID = "1080270115170890";

export function metaConfig() {
    const appId = process.env.META_APP_ID || process.env.NEXT_PUBLIC_META_APP_ID || "";
    const configId = process.env.META_CONFIG_ID || process.env.NEXT_PUBLIC_META_CONFIG_ID || "";
    return {
        appId,
        configId,
        appSecret: process.env.META_APP_SECRET || "",
        graphVersion: process.env.META_GRAPH_VERSION || "v27.0",
        verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || "",
        systemUserToken: process.env.META_SYSTEM_USER_TOKEN || "",
        platformPhoneNumberId: process.env.WHATSAPP_PLATFORM_PHONE_NUMBER_ID || HR_PLATFORM_PHONE_NUMBER_ID,
        registerPin: process.env.WHATSAPP_DEFAULT_2FA_PIN || "",
    };
}

/**
 * Removes anything that looks like a credential from text that may be stored or logged: access_token /
 * client_secret / code query values, bearer headers, Meta tokens (EAA…), and our own ciphertext.
 */
export function redactSecrets(text: unknown): string {
    return String(text ?? "")
        .replace(/([?&](?:access_token|client_secret|code|appsecret_proof|input_token)=)[^&\s"']+/gi, "$1[redacted]")
        .replace(/(bearer\s+)[A-Za-z0-9._\-]+/gi, "$1[redacted]")
        .replace(/\bEAA[A-Za-z0-9]{20,}\b/g, "[redacted]")
        .replace(/enc:gcm:[0-9a-f:]+/gi, "[redacted]");
}

export class MetaApiError extends Error {
    constructor(public status: number, message: string, public code?: number) {
        super(redactSecrets(message));
    }
}

/** Graph API call with a bearer token. Throws MetaApiError with Meta's own message on failure. */
export async function graph<T = any>(path: string, token: string, init: { method?: string; body?: unknown; form?: Record<string, string> } = {}): Promise<T> {
    const { graphVersion } = metaConfig();
    const url = path.startsWith("https://") ? path : `https://graph.facebook.com/${graphVersion}/${path.replace(/^\//, "")}`;
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    let body: string | undefined;
    if (init.form) {
        headers["Content-Type"] = "application/x-www-form-urlencoded";
        body = new URLSearchParams(init.form).toString();
    } else if (init.body !== undefined) {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(init.body);
    }
    const res = await fetch(url, { method: init.method ?? (body ? "POST" : "GET"), headers, body, cache: "no-store", signal: AbortSignal.timeout(20_000) }).catch(() => {
        throw new MetaApiError(502, "Could not reach Meta.");
    });
    const json = (await res.json().catch(() => ({}))) as any;
    if (!res.ok || json?.error) {
        // error_user_msg is Meta's own explanation for people (e.g. why a template was refused)
        const msg = [json?.error?.error_user_title, json?.error?.error_user_msg].filter(Boolean).join(": ") || json?.error?.message || `Meta HTTP ${res.status}`;
        throw new MetaApiError(res.status || 502, String(msg), json?.error?.code);
    }
    return json as T;
}

/** Checks Meta's X-Hub-Signature-256 header (HMAC-SHA256 of the raw body with the app secret). */
export function verifyMetaSignature(rawBody: string, signatureHeader: string | null, appSecret: string): boolean {
    if (!appSecret || !signatureHeader?.startsWith("sha256=")) return false;
    const expected = `sha256=${crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
    const a = Buffer.from(signatureHeader);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Digits only, with a country code, as Meta wants them (no "+"). A 10-digit number is taken as Indian (91),
 * matching how the team works today. Returns null when it can't be a phone number.
 */
export function toWhatsAppDigits(raw: string | null | undefined, defaultCountryCode = "91"): string | null {
    if (!raw) return null;
    let d = String(raw).trim().replace(/^00/, "+").replace(/[^\d+]/g, "");
    const hadPlus = d.startsWith("+");
    d = d.replace(/\D/g, "");
    if (!d) return null;
    if (!hadPlus) {
        if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
        if (d.length === 10) d = defaultCountryCode + d;
    }
    return d.length >= 8 && d.length <= 15 ? d : null;
}

/** E.164 form for storage on leads ("+919876543210"). */
export function toE164(raw: string | null | undefined): string | null {
    const d = toWhatsAppDigits(raw);
    return d ? `+${d}` : null;
}

/** The sales app's public webhook address for Meta. */
export function salesWebhookUrl(origin?: string): string {
    const base = (process.env.WHATSAPP_WEBHOOK_BASE_URL || process.env.NEXT_PUBLIC_APP_URL || origin || "").replace(/\/$/, "");
    return `${base}/api/webhooks/whatsapp`;
}

/** Where a number's messages are sent today: its own override, else null (the app's main address, HR's). */
export async function getNumberWebhookOverride(phoneNumberId: string, token: string): Promise<string | null> {
    const res = await graph<{ webhook_configuration?: { phone_number?: string; whatsapp_business_account?: string; application?: string } }>(
        `${encodeURIComponent(phoneNumberId)}?fields=webhook_configuration`,
        token,
    );
    return res.webhook_configuration?.phone_number || null;
}

/** Points one number's messages and statuses at `url` (Meta checks the address with the verify token first). */
export async function setNumberWebhookOverride(phoneNumberId: string, token: string, url: string, verifyToken: string) {
    await graph(`${encodeURIComponent(phoneNumberId)}`, token, {
        method: "POST",
        body: { webhook_configuration: { override_callback_uri: url, verify_token: verifyToken } },
    });
}

/** Removes the number's own address, so its events go back to the app's main address. */
export async function clearNumberWebhookOverride(phoneNumberId: string, token: string) {
    await graph(`${encodeURIComponent(phoneNumberId)}`, token, {
        method: "POST",
        body: { webhook_configuration: { override_callback_uri: "" } },
    });
}

/**
 * The number's daily limit on business-started conversations (e.g. TIER_250, TIER_2K, TIER_UNLIMITED).
 * Meta retired the phone number's messaging_limit_tier field in favour of
 * whatsapp_business_manager_messaging_limit; the old field is tried only if the new one isn't there.
 */
export async function readMessagingLimit(phoneNumberId: string, token: string): Promise<string | null> {
    for (const field of ["whatsapp_business_manager_messaging_limit", "messaging_limit_tier"]) {
        try {
            const r = await graph<Record<string, unknown>>(`${encodeURIComponent(phoneNumberId)}?fields=${field}`, token);
            const v = r[field];
            if (typeof v === "string" && v) return v;
            if (v && typeof v === "object" && typeof (v as any).current_limit === "string") return (v as any).current_limit;
        } catch {
            /* field unknown on this Graph version: try the next one */
        }
    }
    return null;
}
