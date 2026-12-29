import { rangeFilter, readRange } from "@/lib/date-range";
import { HttpError, handle } from "@/lib/platform/api";
import { SupabaseError, db, eq } from "@/lib/supabase/admin";
import { auditAdmin } from "@/lib/admin/server";
import { requirePortalAdmin } from "@/lib/admin/portal-auth";

/** Developer admin: every ticket from every workspace. */
export const GET = handle(async (req) => {
    await requirePortalAdmin();
    const ws = new URL(req.url).searchParams.get("workspace"); // ?workspace=<id> → one client's tickets
    const dates = rangeFilter("updated_at", readRange(new URL(req.url).searchParams));
    try {
        const base = `support_tickets?${ws ? `workspace_id=${eq(ws)}&` : ""}select=*,workspaces(name)`;
        const limit = ws ? 100 : 500;
        // Tickets still waiting on the team always show, however old: the date range only trims resolved
        // ones. (Before, an open ticket older than 7 days counted in the badge but was missing from the list.)
        const [inRange, open] = await Promise.all([
            db.get<any[]>(`${base}${dates}&order=created_at.desc&limit=${limit}`),
            dates ? db.get<any[]>(`${base}&status=neq.resolved&order=created_at.desc&limit=${limit}`) : Promise.resolve([] as any[]),
        ]);
        const byId = new Map<string, any>();
        for (const t of [...open, ...inRange]) byId.set(t.id, t);
        const tickets = [...byId.values()].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
        return { configured: true, tickets };
    } catch (e) {
        if (e instanceof SupabaseError && (e.status === 404 || e.code === "PGRST205")) return { configured: false, tickets: [] };
        throw e;
    }
});

/** PATCH { id, status?, reply? } — change status and/or add a reply the customer sees on their Help page. */
export const PATCH = handle(async (req) => {
    const admin = await requirePortalAdmin();
    const { id, status, reply } = (await req.json().catch(() => ({}))) as { id?: string; status?: string; reply?: string };
    if (!id) throw new HttpError(400, "Missing ticket id");
    const cur = (await db.get<{ replies: unknown[]; workspace_id: string | null }[]>(`support_tickets?id=${eq(id)}&select=replies,workspace_id`))[0];
    if (!cur) throw new HttpError(404, "Ticket not found");
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (status && ["open", "in_progress", "waiting", "waiting_customer", "resolved"].includes(status)) patch.status = status;
    if (reply && reply.trim()) patch.replies = [...(Array.isArray(cur.replies) ? cur.replies : []), { from: "ScalePods support", by: admin.email, text: reply.trim().slice(0, 4000), at: new Date().toISOString() }];
    await db.update(`support_tickets?id=${eq(id)}`, patch);
    // the email channel's support drawer reads the thread from support_messages: post the reply there too
    if (reply && reply.trim() && cur.workspace_id) {
        await db
            .insert("support_messages", { ticket_id: id, workspace_id: cur.workspace_id, sender_type: "admin", sender_label: admin.email, body: reply.trim().slice(0, 4000), attachments: [] })
            .catch(() => undefined); // table only exists once the email migration (041) ran
    }
    if (cur.workspace_id) await auditAdmin(admin, cur.workspace_id, reply?.trim() ? "admin.ticket_reply" : "admin.ticket_status", { type: "support_ticket", id, metadata: status ? { status } : {} });
    return { ok: true };
});
