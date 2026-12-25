import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { SupabaseError, db, eq } from "@/lib/supabase/admin";
import { readableBody } from "@/lib/whatsapp/chat";
import { templateTexts } from "@/lib/whatsapp/template-texts";

/**
 * Email / WhatsApp channel data for this workspace (table channel_messages, migration 7).
 *   GET /api/channels/email?view=overview          → totals, 30-day trend, recent messages, connection
 *   GET /api/channels/email?view=messages&direction=outbound&status=replied&q=…
 */
const CHANNELS = ["email", "whatsapp"] as const;
const STATUSES = ["queued", "sent", "delivered", "opened", "read", "replied", "bounced", "failed", "unsubscribed", "received"];
const COLS = "id,direction,status,contact,contact_name,sender,subject,body,thread_id,campaign_id,error,sent_at";

const missing = (e: unknown) => e instanceof SupabaseError && (e.status === 404 || e.code === "PGRST205");

export const GET = handle(async (req, ctx: { params: Promise<{ channel: string }> }) => {
    const s = await requireRealWorkspace();
    const { channel } = await ctx.params;
    if (!CHANNELS.includes(channel as (typeof CHANNELS)[number])) throw new HttpError(404, "Unknown channel");
    const sp = new URL(req.url).searchParams;
    const base = `workspace_id=${eq(s.workspaceId)}&channel=eq.${channel}`;

    // which sending accounts are connected (names only, never secrets)
    const providers = channel === "email" ? ["smtp", "gmail", "outlook"] : ["meta_whatsapp", "twilio_whatsapp"];
    const creds = await db
        .get<{ provider: string; label: string | null }[]>(`workspace_credentials?workspace_id=${eq(s.workspaceId)}&provider=in.(${providers.join(",")})&select=provider,label`)
        .catch(() => []);
    // mailboxes / WhatsApp connection saved on the channel's Settings page (workspace_settings)
    const settingKey = channel === "email" ? "email.mailboxes" : "whatsapp.connection";
    const setting = await db
        .get<{ value: any }[]>(`workspace_settings?workspace_id=${eq(s.workspaceId)}&key=eq.${settingKey}&select=value`)
        .then((r) => r[0]?.value ?? null)
        .catch(() => null);
    // WhatsApp numbers connected through Meta (table whatsapp_connections, migration whatsapp/20261221)
    const waNumbers =
        channel === "whatsapp"
            ? await db
                  .get<{ display_phone_number: string | null; verified_name: string | null; phone_number_id: string; status: string }[]>(
                      `whatsapp_connections?workspace_id=${eq(s.workspaceId)}&select=display_phone_number,verified_name,phone_number_id,status`,
                  )
                  .catch(() => [])
            : [];
    const accounts =
        channel === "whatsapp" && waNumbers.length
            ? waNumbers.map((n) => ({ provider: "meta_whatsapp", label: n.verified_name || n.display_phone_number || n.phone_number_id, paused: n.status !== "active" }))
            : channel === "email"
            ? ((setting?.items ?? []) as { provider: string; email: string; paused?: boolean }[]).map((m) => ({ provider: m.provider, label: m.email, paused: !!m.paused }))
            : setting?.status === "connected"
              ? [{ provider: "meta_whatsapp", label: setting.displayName || setting.phone || "WhatsApp Business", paused: false }]
              : creds.map((c) => ({ provider: c.provider, label: c.label, paused: false }));
    const connection = { connected: accounts.length > 0, accounts };

    // a sent WhatsApp template is logged as its name and values: show the words the customer read
    const asRead = async (list: { body: string | null }[]) => {
        if (channel !== "whatsapp") return list;
        const texts = await templateTexts(s.workspaceId, list.map((m) => m.body));
        return list.map((m) => ({ ...m, body: readableBody(m.body, texts) }));
    };

    try {
        if (sp.get("view") === "messages") {
            const dir = sp.get("direction");
            const st = sp.get("status");
            const q = (sp.get("q") || "").replace(/[^\p{L}\p{N}@.+\-_ ]/gu, "").trim().slice(0, 80);
            const filter = [
                base,
                dir === "outbound" || dir === "inbound" ? `direction=eq.${dir}` : "",
                st && STATUSES.includes(st) ? `status=eq.${st}` : "",
                q ? `or=(contact.ilike.*${encodeURIComponent(q)}*,contact_name.ilike.*${encodeURIComponent(q)}*,subject.ilike.*${encodeURIComponent(q)}*)` : "",
            ]
                .filter(Boolean)
                .join("&");
            const messages = await db.get<any[]>(`channel_messages?${filter}&select=${COLS}&order=sent_at.desc&limit=200`);
            return { configured: true, connection, messages: await asRead(messages) };
        }

        const since = new Date(Date.now() - 30 * 86400_000).toISOString();
        const rows = await db.get<{ direction: string; status: string; sent_at: string }[]>(`channel_messages?${base}&sent_at=gte.${since}&select=direction,status,sent_at&limit=20000`);
        const recent = await db.get<any[]>(`channel_messages?${base}&select=${COLS}&order=sent_at.desc&limit=8`);
        const out = rows.filter((r) => r.direction === "outbound");
        const count = (st: string[]) => out.filter((r) => st.includes(r.status)).length;
        const inbound = rows.filter((r) => r.direction === "inbound").length;
        const sent = out.filter((r) => !["queued", "failed"].includes(r.status)).length;
        const replied = count(["replied"]) || inbound;
        const days: Record<string, { date: string; sent: number; replies: number }> = {};
        for (let i = 29; i >= 0; i--) {
            const d = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
            days[d] = { date: d, sent: 0, replies: 0 };
        }
        for (const r of rows) {
            const d = days[r.sent_at.slice(0, 10)];
            if (!d) continue;
            if (r.direction === "outbound") d.sent++;
            else d.replies++;
        }
        return {
            configured: true,
            connection,
            totals: {
                sent,
                delivered: count(["delivered", "opened", "read", "replied"]),
                opened: count(["opened", "read", "replied"]),
                replied,
                bounced: count(["bounced", "failed"]),
                unsubscribed: count(["unsubscribed"]),
                replyRate: sent ? Math.round((replied / sent) * 1000) / 10 : 0,
            },
            trend: Object.values(days),
            recent: await asRead(recent),
        };
    } catch (e) {
        if (missing(e)) return { configured: false, connection, totals: null, trend: [], recent: [], messages: [] };
        throw e;
    }
});
