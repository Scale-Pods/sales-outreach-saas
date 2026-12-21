/**
 * The workspace's connected WhatsApp numbers (table whatsapp_connections) and the sender to use.
 * Tokens are stored encrypted and only decrypted on the server, here.
 */
import { db, eq } from "@/lib/supabase/admin";
import { decryptCredential, encryptCredential } from "@/lib/email/crypto";
import { metaConfig } from "./meta";

export type WhatsAppConnectionRow = {
    id: string;
    workspace_id: string;
    provider: "meta_embedded" | "meta_manual";
    status: string;
    waba_id: string;
    phone_number_id: string;
    business_id: string | null;
    display_phone_number: string | null;
    verified_name: string | null;
    access_token_encrypted: string | null;
    register_pin_encrypted: string | null;
    webhook_url: string | null;
    quality_rating: string | null;
    messaging_limit_tier: string | null;
    payment: Record<string, unknown>;
    meta: Record<string, unknown>;
    last_error: string | null;
    connected_at: string;
    checked_at: string | null;
};

/** What the browser may see: no token, no PIN. */
export function publicConnection(c: WhatsAppConnectionRow) {
    return {
        id: c.id,
        provider: c.provider,
        status: c.status,
        waba_id: c.waba_id,
        phone_number_id: c.phone_number_id,
        business_id: c.business_id,
        display_phone_number: c.display_phone_number,
        verified_name: c.verified_name,
        webhook_url: c.webhook_url,
        quality_rating: c.quality_rating,
        messaging_limit_tier: c.messaging_limit_tier,
        payment: c.payment,
        last_error: c.last_error,
        connected_at: c.connected_at,
        checked_at: c.checked_at,
    };
}

export const encryptSecret = (v: string | null | undefined) => (v ? encryptCredential(v) : null);
export const decryptSecret = (v: string | null | undefined) => (v ? decryptCredential(v) : null);

export async function listConnections(workspaceId: string): Promise<WhatsAppConnectionRow[]> {
    return db.get<WhatsAppConnectionRow[]>(`whatsapp_connections?workspace_id=${eq(workspaceId)}&order=connected_at.desc`);
}

export async function activeConnection(workspaceId: string): Promise<WhatsAppConnectionRow | null> {
    const rows = await db.get<WhatsAppConnectionRow[]>(
        `whatsapp_connections?workspace_id=${eq(workspaceId)}&status=eq.active&order=connected_at.desc&limit=1`,
    );
    return rows[0] ?? null;
}

export async function connectionByPhoneNumberId(phoneNumberId: string): Promise<WhatsAppConnectionRow | null> {
    const rows = await db.get<WhatsAppConnectionRow[]>(`whatsapp_connections?phone_number_id=${eq(phoneNumberId)}&limit=1`);
    return rows[0] ?? null;
}

export type WhatsAppSender = {
    isFallback: boolean;
    phoneNumberId: string;
    token: string;
    connection: WhatsAppConnectionRow | null;
    displayPhoneNumber: string | null;
};

/**
 * The workspace's own connected number, or ScalePods' managed line (same one the HR app uses)
 * with the platform system-user token. Replies to the managed line reach the HR app's webhook,
 * not this one, until sales has its own line.
 */
export async function resolveSender(workspaceId: string): Promise<WhatsAppSender | null> {
    const conn = await activeConnection(workspaceId).catch(() => null);
    const token = conn ? decryptSecret(conn.access_token_encrypted) : null;
    if (conn && token) {
        return { isFallback: false, phoneNumberId: conn.phone_number_id, token, connection: conn, displayPhoneNumber: conn.display_phone_number };
    }
    const cfg = metaConfig();
    if (!cfg.systemUserToken || !cfg.platformPhoneNumberId) return null;
    return { isFallback: true, phoneNumberId: cfg.platformPhoneNumberId, token: cfg.systemUserToken, connection: null, displayPhoneNumber: null };
}
