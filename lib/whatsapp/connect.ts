/**
 * Connects a WhatsApp number to a workspace. The steps follow the HR app's Embedded Signup route
 * (scalepods-hr-saas apps/web/src/app/api/integrations/whatsapp/embedded-signup/route.ts), plus the
 * rules for sharing one Meta app between ScalePods tools:
 *   - a number already used by another tool (its webhook points elsewhere) is refused;
 *   - the webhook is set on the number, never on the WABA.
 */
import crypto from "node:crypto";
import { HttpError } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { encryptSecret, forgetConnectionCache, type WhatsAppConnectionRow } from "./connections";
import { getNumberWebhookOverride, readMessagingLimit, graph, MetaApiError, metaConfig, salesWebhookUrl, setNumberWebhookOverride } from "./meta";
import { fetchWabaPaymentStatus } from "./payment";
import { provisionWhatsAppTemplates, type WhatsAppTemplateStatusRecord } from "./templates";

export type ConnectInput = {
    workspaceId: string;
    userId: string;
    origin: string;
    provider: "meta_embedded" | "meta_manual";
    accessToken: string;
    wabaId: string;
    phoneNumberId: string;
    businessId?: string | null;
    /** called as each setup step starts, so a progress screen can follow along */
    onStep?: (step: ConnectStep) => Promise<void> | void;
};

export const CONNECT_STEPS = [
    { key: "number", label: "Checking the number with Meta" },
    { key: "subscribe", label: "Linking your WhatsApp account" },
    { key: "register", label: "Registering the number" },
    { key: "webhook", label: "Pointing replies at ScalePods" },
    { key: "billing", label: "Checking Meta billing" },
    { key: "save", label: "Saving the connection" },
    { key: "templates", label: "Adding the sales templates" },
] as const;
export type ConnectStep = (typeof CONNECT_STEPS)[number]["key"];

/** Swaps the Embedded Signup code for the customer's business token (server-side only). */
export async function exchangeSignupCode(code: string): Promise<string> {
    const { appId, appSecret } = metaConfig();
    if (!appId || !appSecret) throw new HttpError(503, "The Meta app isn't configured on the server (META_APP_ID / META_APP_SECRET).");
    try {
        const res = await graph<{ access_token?: string }>("oauth/access_token", "", { method: "POST", form: { client_id: appId, client_secret: appSecret, code } });
        if (!res.access_token) throw new HttpError(502, "Meta did not return an access token.");
        return res.access_token;
    } catch (e) {
        if (e instanceof HttpError) throw e;
        throw new HttpError(502, `Meta refused the sign-up code: ${e instanceof MetaApiError ? e.message : "unknown error"}. Please connect again.`);
    }
}

/** Header format from Meta's template layout: TEXT, IMAGE, VIDEO, DOCUMENT or null for none. */
export function headerFormatOf(components?: Array<Record<string, unknown>>): string | null {
    const h = components?.find((c) => String(c?.type || "").toUpperCase() === "HEADER");
    return h ? String(h.format || "TEXT").toUpperCase() : null;
}

export async function saveTemplates(workspaceId: string, connectionId: string, templates: Record<string, WhatsAppTemplateStatusRecord>) {
    const now = new Date().toISOString();
    const base = Object.values(templates).map((t) => ({
        workspace_id: workspaceId,
        connection_id: connectionId,
        name: t.name,
        language: t.language || "en",
        category: t.category ?? null,
        status: t.status,
        meta_template_id: t.meta_id ?? null,
        rejected_reason: t.rejected_reason ?? null,
        is_custom: !!t.is_custom,
        body_text: t.body_text ?? null,
        synced_at: now,
    }));
    if (!base.length) return;
    // Meta's layout is saved too when the template-builder columns exist (8_template_builder.sql);
    // only rows read from Meta carry it, so rows without it keep what the builder saved.
    const withLayout = Object.values(templates).filter((t) => t.components?.length);
    await db.insert("whatsapp_templates", base, { upsert: "connection_id,name,language" });
    if (!withLayout.length) return;
    const layoutRows = withLayout.map((t) => ({
        ...base.find((b) => b.name === t.name && b.language === (t.language || "en"))!,
        components: t.components,
        header_format: headerFormatOf(t.components),
    }));
    await db.insert("whatsapp_templates", layoutRows, { upsert: "connection_id,name,language" }).catch((e) => {
        if (!/components|header_format|column/i.test(String(e?.message))) throw e;
    });
    // variable style, type and delivery time limit (20270101_template_format.sql adds these columns)
    const formatRows = layoutRows.map((row) => {
        const t = withLayout.find((x) => x.name === row.name && (x.language || "en") === row.language)!;
        return { ...row, parameter_format: t.parameter_format ?? null, sub_category: t.sub_category ?? null, message_send_ttl_seconds: t.message_send_ttl_seconds ?? null };
    });
    if (formatRows.every((r) => r.parameter_format === null && r.sub_category === null && r.message_send_ttl_seconds === null)) return;
    await db.insert("whatsapp_templates", formatRows, { upsert: "connection_id,name,language" }).catch((e) => {
        if (!/parameter_format|sub_category|message_send_ttl|column/i.test(String(e?.message))) throw e;
    });
}

export async function connectWhatsAppNumber(input: ConnectInput) {
    const cfg = metaConfig();
    if (!cfg.verifyToken) throw new HttpError(503, "WHATSAPP_VERIFY_TOKEN isn't set on the server.");
    const token = input.accessToken;
    const warnings: string[] = [];
    const step = async (k: ConnectStep) => {
        await Promise.resolve(input.onStep?.(k)).catch(() => undefined);
    };

    // 1. the number's details
    await step("number");
    let display = "";
    let verifiedName = "";
    let quality: string | null = null;
    let limitTier: string | null = null;
    try {
        const p = await graph<{ display_phone_number?: string; verified_name?: string; quality_rating?: string }>(
            `${encodeURIComponent(input.phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating`,
            token,
        );
        display = p.display_phone_number || "";
        verifiedName = p.verified_name || "";
        quality = p.quality_rating || null;
        limitTier = await readMessagingLimit(input.phoneNumberId, token);
    } catch (e) {
        throw new HttpError(400, `Meta couldn't find that phone number with this login: ${e instanceof MetaApiError ? e.message : "unknown error"}`);
    }

    // 2. one number, one tool: refuse a number in another workspace or pointed at another tool
    const [existing] = await db.get<WhatsAppConnectionRow[]>(`whatsapp_connections?phone_number_id=${eq(input.phoneNumberId)}&limit=1`);
    if (existing && existing.workspace_id !== input.workspaceId) {
        throw new HttpError(409, "This WhatsApp number is already connected to another workspace.");
    }
    const ourUrl = salesWebhookUrl(input.origin);
    try {
        const current = await getNumberWebhookOverride(input.phoneNumberId, token);
        if (current && current !== ourUrl) {
            throw new HttpError(409, "This number is already used by another ScalePods tool. Connect a different number for sales.");
        }
    } catch (e) {
        if (e instanceof HttpError) throw e;
        warnings.push("Couldn't read the number's current webhook setting.");
    }

    // 3. subscribe the shared Meta app to the WABA (no body: never an account-level webhook address)
    await step("subscribe");
    await graph(`${encodeURIComponent(input.wabaId)}/subscribed_apps`, token, { method: "POST" }).catch((e) => warnings.push(`Subscribe: ${e.message}`));

    // 4. register the number for the Cloud API (fails harmlessly when it already is)
    await step("register");
    const pin = cfg.registerPin || String(crypto.randomInt(100000, 1000000));
    let pinUsed: string | null = pin;
    await graph(`${encodeURIComponent(input.phoneNumberId)}/register`, token, { method: "POST", body: { messaging_product: "whatsapp", pin } }).catch((e) => {
        pinUsed = null;
        warnings.push(`Register: ${e.message}`);
    });

    // 5. point the number's messages and statuses at the sales webhook
    await step("webhook");
    let webhookUrl: string | null = ourUrl;
    let lastError: string | null = null;
    try {
        await setNumberWebhookOverride(input.phoneNumberId, token, ourUrl, cfg.verifyToken);
    } catch (e) {
        webhookUrl = null;
        lastError = `Couldn't point this number's webhook at the sales app: ${e instanceof MetaApiError ? e.message : "unknown error"}`;
    }

    // 6. billing status (best effort)
    await step("billing");
    const payment = await fetchWabaPaymentStatus({ wabaId: input.wabaId, accessToken: token }).catch(() => null);

    // 7. save the connection
    await step("save");
    const now = new Date().toISOString();
    const [conn] = await db.insert<WhatsAppConnectionRow[]>(
        "whatsapp_connections",
        {
            workspace_id: input.workspaceId,
            provider: input.provider,
            status: lastError ? "error" : "active",
            waba_id: input.wabaId,
            phone_number_id: input.phoneNumberId,
            business_id: input.businessId || (payment as any)?.business_id || null,
            display_phone_number: display || null,
            verified_name: verifiedName || null,
            access_token_encrypted: encryptSecret(token),
            ...(pinUsed ? { register_pin_encrypted: encryptSecret(pinUsed) } : {}),
            webhook_url: webhookUrl,
            quality_rating: quality,
            messaging_limit_tier: limitTier,
            payment: payment && !(payment as any).error ? payment : {},
            meta: { warnings },
            last_error: lastError,
            connected_by: input.userId,
            connected_at: now,
            checked_at: now,
            updated_at: now,
        },
        { upsert: "phone_number_id" },
    );
    forgetConnectionCache();
    // the workspace's first number becomes its default (needs 9_multiple_numbers.sql; skipped before)
    const defaults = await db.count(`whatsapp_connections?workspace_id=${eq(input.workspaceId)}&is_default=is.true`).catch(() => -1);
    if (defaults === 0) await db.update(`whatsapp_connections?id=${eq(conn.id)}`, { is_default: true }).catch(() => undefined);

    // 8. sales templates on the customer's WABA
    await step("templates");
    try {
        const provisioned = await provisionWhatsAppTemplates({ wabaId: input.wabaId, accessToken: token });
        await saveTemplates(input.workspaceId, conn.id, provisioned.templates);
    } catch (e: any) {
        warnings.push(`Templates: ${e?.message || "failed"}`);
    }

    return { connection: conn, warnings };
}
