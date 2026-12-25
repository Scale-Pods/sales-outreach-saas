import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { connectionToken, forgetConnectionCache, listConnections, publicConnection, setDefaultConnection } from "@/lib/whatsapp/connections";
import { clearNumberWebhookOverride, metaConfig, MetaApiError, salesWebhookUrl, setNumberWebhookOverride } from "@/lib/whatsapp/meta";
import { checkConnection } from "@/lib/whatsapp/tick";
import { readInput } from '@/lib/validation/input';

/**
 *   GET                 → the workspace's WhatsApp numbers (no tokens) and whether ScalePods' line is available
 *   POST { id, action: "check" }   → reads the number's quality, limit, templates and webhook from Meta now
 *   POST { id, action: "repair" }  → points the number's webhook back at the sales app, then checks it
 *   POST { id, action: "default" } → makes this number the one used when nothing else picks a number
 *   POST { id, action: "payment_added" } → a person says the payment method is added in WhatsApp Manager
 *                         (Meta's billing log can lag); kept until Meta's own reading agrees
 *   DELETE ?id=<conn>   → disconnect: clears the number's webhook address at Meta and removes it here.
 *                         The Meta app stays subscribed to the customer's WABA, since another tool may use it.
 */
export const dynamic = "force-dynamic";

export const GET = handle(async () => {
    const s = await requireWhatsAppAccess();
    const conns = await listConnections(s.workspaceId);
    const cfg = metaConfig();
    return {
        connections: conns.map(publicConnection),
        platform_line_available: Boolean(cfg.systemUserToken && cfg.platformPhoneNumberId),
    };
});

export const DELETE = handle(async (req) => {
    const s = await requireWhatsAppAccess({ admin: true });
    const id = new URL(req.url).searchParams.get("id") || "";
    const [conn] = await db.get<any[]>(`whatsapp_connections?id=${eq(id)}&workspace_id=${eq(s.workspaceId)}&limit=1`);
    if (!conn) throw new HttpError(404, "That WhatsApp number isn't connected here.");
    const token = await connectionToken(conn);
    let warning: string | null = null;
    if (token) {
        await clearNumberWebhookOverride(conn.phone_number_id, token).catch((e) => {
            warning = `Meta still has this number's webhook pointed at the sales app: ${e.message}`;
        });
    }
    if (!token) warning = "The saved login couldn't be read, so Meta may still send this number's messages to the sales app until it is connected again.";
    await db.remove(`whatsapp_connections?id=${eq(conn.id)}`);
    forgetConnectionCache();
    return { ok: true, warning };
});

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess({ admin: true });
    const body = (await readInput(req, {})) as { id?: string; action?: string };
    if (body.action === "default") {
        const r = await setDefaultConnection(s.workspaceId, String(body.id || ""));
        if (!r.ok) throw new HttpError(409, r.error);
        return { ok: true, connections: (await listConnections(s.workspaceId)).map(publicConnection) };
    }
    if (body.action !== "check" && body.action !== "repair" && body.action !== "payment_added") throw new HttpError(400, "Unknown action.");
    const [conn] = await db.get<any[]>(`whatsapp_connections?id=${eq(String(body.id || ""))}&workspace_id=${eq(s.workspaceId)}&limit=1`);
    if (!conn) throw new HttpError(404, "That WhatsApp number isn't connected here.");
    if (body.action === "payment_added") {
        const payment = { ...(conn.payment || {}), has_payment_method: true, verification_method: "manual_confirm", manually_confirmed_at: new Date().toISOString() };
        await db.update(`whatsapp_connections?id=${eq(conn.id)}`, { payment });
        return { ok: true, issue: null, connection: publicConnection({ ...conn, payment }) };
    }
    if (body.action === "repair") {
        const token = await connectionToken(conn);
        if (!token) throw new HttpError(409, "The saved login can't be read. Disconnect and connect the number again.");
        const cfg = metaConfig();
        const url = salesWebhookUrl(new URL(req.url).origin);
        try {
            await setNumberWebhookOverride(conn.phone_number_id, token, url, cfg.verifyToken);
        } catch (e) {
            throw new HttpError(502, `Meta refused: ${e instanceof MetaApiError ? e.message : "unknown error"}`);
        }
        await db.update(`whatsapp_connections?id=${eq(conn.id)}`, { webhook_url: url, status: "active", last_error: null });
        conn.webhook_url = url;
        conn.status = "active";
        conn.last_error = null;
        forgetConnectionCache();
    }
    const result = await checkConnection(conn);
    const [fresh] = await db.get<any[]>(`whatsapp_connections?id=${eq(conn.id)}&limit=1`);
    return { ok: result.ok, issue: result.issue ?? null, connection: fresh ? publicConnection(fresh) : null };
});
