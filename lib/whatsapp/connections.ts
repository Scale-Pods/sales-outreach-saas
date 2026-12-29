/**
 * The workspace's connected WhatsApp numbers (table whatsapp_connections) and the sender to use.
 *
 * Secrets: the customer's Meta token and the number's registration PIN are stored only as AES-256-GCM
 * ciphertext (lib/email/crypto, ENCRYPTION_KEY). They are decrypted here, on the server, for the one
 * call that needs them, and never logged or sent to the browser (publicConnection strips them, and
 * list queries don't select them). A value still on an old key, or stored before encryption, is
 * encrypted again with the current key the first time it is read.
 */
import { db, eq } from "@/lib/supabase/admin";
import { decryptCredentialDetailed, encryptCredential, getCurrentKeyVersion } from "@/lib/email/crypto";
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
    /** the number used when nothing else picks one (9_multiple_numbers.sql); absent before that runs */
    is_default?: boolean | null;
};

export type PublicWhatsAppConnection = Omit<WhatsAppConnectionRow, "access_token_encrypted" | "register_pin_encrypted" | "meta" | "workspace_id">;

/** Every column the browser may see: no token, no PIN. */
const PUBLIC_COLUMNS =
    "id,provider,status,waba_id,phone_number_id,business_id,display_phone_number,verified_name,webhook_url,quality_rating,messaging_limit_tier,payment,last_error,connected_at,checked_at";

/** The default number: the one marked default, else the most recently connected live one. */
export function defaultOf<T extends Pick<WhatsAppConnectionRow, "status" | "is_default">>(conns: T[]): T | null {
    const live = conns.filter((c) => c.status === "active");
    return live.find((c) => c.is_default) ?? live[0] ?? null;
}

/** What the browser may see: no token, no PIN. */
export function publicConnection(c: PublicWhatsAppConnection | WhatsAppConnectionRow): PublicWhatsAppConnection {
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
        is_default: Boolean((c as WhatsAppConnectionRow).is_default),
    };
}

/** Encrypts with the current key. Refuses to store a secret unencrypted. */
export function encryptSecret(v: string | null | undefined): string | null {
    if (!v) return null;
    const out = encryptCredential(v);
    if (!out || !out.startsWith("enc:gcm:")) throw new Error("Credential encryption failed");
    return out;
}

/** Decrypts a stored secret. Throws WhatsAppSecretError (no secret in the message) when no key opens it. */
export function decryptSecret(v: string | null | undefined): string | null {
    return openSecret(v).plain;
}

export class WhatsAppSecretError extends Error {
    constructor() {
        super("The saved WhatsApp login can't be read with the current encryption key. Please connect the number again.");
        this.name = "WhatsAppSecretError";
    }
}

function openSecret(v: string | null | undefined): { plain: string | null; needsRewrite: boolean } {
    if (!v) return { plain: null, needsRewrite: false };
    try {
        const d = decryptCredentialDetailed(v, getCurrentKeyVersion());
        return { plain: d.plain, needsRewrite: d.keyUsed === "legacy" || d.keyUsed === "plaintext" };
    } catch {
        throw new WhatsAppSecretError(); // never pass on the underlying error: it could quote the ciphertext
    }
}

/**
 * The connection's token, decrypted. A token on an old key (or unencrypted) is saved again with the
 * current key. A token no key opens marks the number "needs reconnect" and returns null.
 */
export async function connectionToken(conn: Pick<WhatsAppConnectionRow, "id" | "access_token_encrypted" | "register_pin_encrypted">): Promise<string | null> {
    let token: { plain: string | null; needsRewrite: boolean };
    try {
        token = openSecret(conn.access_token_encrypted);
    } catch {
        await db
            .update(`whatsapp_connections?id=${eq(conn.id)}`, { status: "expired", last_error: new WhatsAppSecretError().message })
            .catch(() => undefined);
        forgetConnectionCache();
        return null;
    }
    let pinRewrite: string | null = null;
    try {
        const pin = openSecret(conn.register_pin_encrypted);
        if (pin.needsRewrite && pin.plain) pinRewrite = encryptSecret(pin.plain);
    } catch {
        /* the PIN is only used when registering again; an unreadable one is replaced then */
    }
    if ((token.needsRewrite && token.plain) || pinRewrite) {
        await db
            .update(`whatsapp_connections?id=${eq(conn.id)}`, {
                ...(token.needsRewrite && token.plain ? { access_token_encrypted: encryptSecret(token.plain) } : {}),
                ...(pinRewrite ? { register_pin_encrypted: pinRewrite } : {}),
            })
            .catch(() => undefined);
    }
    return token.plain;
}

export async function listConnections(workspaceId: string): Promise<PublicWhatsAppConnection[]> {
    // select=* so is_default comes back once 9_multiple_numbers.sql has run; secrets are stripped here
    const rows = await db.get<WhatsAppConnectionRow[]>(`whatsapp_connections?workspace_id=${eq(workspaceId)}&select=*&order=connected_at.desc`);
    const def = defaultOf(rows);
    return rows.map((r) => ({ ...publicConnection(r), is_default: !!def && r.id === def.id }));
}

/**
 * A live number of the workspace: the one asked for (it must belong to the workspace), else the
 * default. Every lookup is scoped to the workspace, so one customer can never reach another's number.
 */
export async function activeConnection(workspaceId: string, connectionId?: string | null): Promise<WhatsAppConnectionRow | null> {
    const rows = await db.get<WhatsAppConnectionRow[]>(`whatsapp_connections?workspace_id=${eq(workspaceId)}&status=eq.active&order=connected_at.desc`);
    if (connectionId) return rows.find((r) => r.id === connectionId) ?? null;
    return defaultOf(rows);
}

/** Makes one of the workspace's numbers the default. Needs 9_multiple_numbers.sql. */
export async function setDefaultConnection(workspaceId: string, connectionId: string) {
    const [row] = await db.get<{ id: string; status: string }[]>(`whatsapp_connections?workspace_id=${eq(workspaceId)}&id=${eq(connectionId)}&select=id,status&limit=1`);
    if (!row) return { ok: false as const, error: "That number isn't in this workspace." };
    if (row.status !== "active") return { ok: false as const, error: "Only a live number can be the default." };
    try {
        await db.update(`whatsapp_connections?workspace_id=${eq(workspaceId)}&id=neq.${encodeURIComponent(connectionId)}`, { is_default: false });
        await db.update(`whatsapp_connections?workspace_id=${eq(workspaceId)}&id=${eq(connectionId)}`, { is_default: true });
    } catch (e: any) {
        if (/is_default|column/i.test(String(e?.message))) return { ok: false as const, error: "Adding more numbers isn't switched on for your account yet. Please contact support." };
        throw e;
    }
    return { ok: true as const };
}

/** The workspace's number with its token, or a 409-style error message when there is none. */
export async function activeConnectionWithToken(workspaceId: string, connectionId?: string | null): Promise<{ conn: WhatsAppConnectionRow; token: string } | null> {
    const conn = await activeConnection(workspaceId, connectionId);
    if (!conn) return null;
    const token = await connectionToken(conn);
    return token ? { conn, token } : null;
}

export type ConnectionRef = Pick<WhatsAppConnectionRow, "id" | "workspace_id" | "phone_number_id" | "display_phone_number" | "status">;

/**
 * Which workspace a Meta phone number id belongs to, for the webhook. Non-secret columns only, kept
 * for a minute per server instance so a burst of webhook calls costs one lookup.
 */
const refCache = new Map<string, { at: number; ref: ConnectionRef | null }>();
const REF_TTL_MS = 60_000;

export function forgetConnectionCache() {
    refCache.clear();
}

export async function connectionByPhoneNumberId(phoneNumberId: string): Promise<ConnectionRef | null> {
    const hit = refCache.get(phoneNumberId);
    if (hit && Date.now() - hit.at < REF_TTL_MS) return hit.ref;
    const rows = await db.get<ConnectionRef[]>(
        `whatsapp_connections?phone_number_id=${eq(phoneNumberId)}&select=id,workspace_id,phone_number_id,display_phone_number,status&limit=1`,
    );
    const ref = rows[0] ?? null;
    refCache.set(phoneNumberId, { at: Date.now(), ref });
    if (refCache.size > 500) refCache.delete(refCache.keys().next().value as string);
    return ref;
}

export type WhatsAppSender = {
    isFallback: boolean;
    phoneNumberId: string;
    token: string;
    connection: WhatsAppConnectionRow | null;
    displayPhoneNumber: string | null;
};

export type ResolveSenderResult = { ok: true; sender: WhatsAppSender } | { ok: false; error: string };

/**
 * Which number a message goes out from:
 *   1. the number asked for (a campaign's chosen number), which must be the workspace's and live;
 *   2. else, for a contact, the number they last talked to, so a conversation stays on one number;
 *   3. else the workspace's default number;
 *   4. a workspace with no number of its own uses ScalePods' managed line (the HR app's) with the
 *      platform system-user token. Replies to it reach the HR app's webhook, not this one.
 * A workspace that has its own number never falls back to the managed line.
 */
export async function resolveSender(workspaceId: string, opts: { connectionId?: string | null; contact?: string | null } = {}): Promise<ResolveSenderResult> {
    const conns = await db.get<WhatsAppConnectionRow[]>(`whatsapp_connections?workspace_id=${eq(workspaceId)}&order=connected_at.desc`).catch(() => []);
    let pick: WhatsAppConnectionRow | null = null;
    if (opts.connectionId) {
        pick = conns.find((c) => c.id === opts.connectionId) ?? null;
        if (!pick) return { ok: false, error: "The WhatsApp number chosen for this isn't connected any more. Pick another number." };
        if (pick.status !== "active") return { ok: false, error: `The number ${pick.display_phone_number || pick.phone_number_id} needs attention on the WhatsApp settings page.` };
    } else {
        if (opts.contact && conns.filter((c) => c.status === "active").length > 1) {
            const [last] = await db
                .get<{ connection_id: string | null }[]>(
                    `channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&contact=${eq(opts.contact)}&connection_id=not.is.null&select=connection_id&order=sent_at.desc&limit=1`,
                )
                .catch(() => []);
            pick = conns.find((c) => c.id === last?.connection_id && c.status === "active") ?? null;
        }
        pick = pick ?? defaultOf(conns);
    }
    if (pick) {
        const token = await connectionToken(pick);
        if (token) return { ok: true, sender: { isFallback: false, phoneNumberId: pick.phone_number_id, token, connection: pick, displayPhoneNumber: pick.display_phone_number } };
        return { ok: false, error: new WhatsAppSecretError().message };
    }
    if (conns.length) {
        return { ok: false, error: "Your WhatsApp number needs attention on the WhatsApp settings page before messages can go out." };
    }
    const cfg = metaConfig();
    if (!cfg.systemUserToken || !cfg.platformPhoneNumberId) return { ok: false, error: "WhatsApp isn't connected and no ScalePods line is configured." };
    return { ok: true, sender: { isFallback: true, phoneNumberId: cfg.platformPhoneNumberId, token: cfg.systemUserToken, connection: null, displayPhoneNumber: null } };
}
