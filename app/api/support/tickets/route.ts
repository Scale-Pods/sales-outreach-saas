import { rangeFilter, readRange } from "@/lib/date-range";
import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { SupabaseError, db, eq } from "@/lib/supabase/admin";
import { createTicket } from "@/lib/support/server";

/** This workspace's support tickets. */
export const GET = handle(async (req) => {
    const s = await requireRealWorkspace();
    try {
        const tickets = await db.get<any[]>(`support_tickets?workspace_id=${eq(s.workspaceId)}${rangeFilter("updated_at", readRange(new URL(req.url).searchParams))}&select=id,ticket_number,subject,message,category,priority,status,source,page,replies,created_at,updated_at&order=created_at.desc&limit=100`);
        return { configured: true, tickets };
    } catch (e) {
        if (e instanceof SupabaseError && (e.status === 404 || e.code === "PGRST205")) return { configured: false, tickets: [] };
        throw e;
    }
});

/** POST { subject, message, category?, priority?, source?, page?, guideStep? } — saves the ticket and e-mails the developer team. */
export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const body = await req.json().catch(() => ({}));
    return createTicket({ workspaceId: s.workspaceId, userId: s.userId, email: s.email }, body);
});
