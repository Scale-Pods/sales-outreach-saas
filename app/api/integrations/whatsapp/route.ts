import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { connectionToken, forgetConnectionCache, listConnections, publicConnection } from "@/lib/whatsapp/connections";
import { clearNumberWebhookOverride, metaConfig } from "@/lib/whatsapp/meta";

/**
 *   GET                 → the workspace's WhatsApp numbers (no tokens) and whether ScalePods' line is available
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
