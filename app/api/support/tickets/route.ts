import { rangeFilter, readRange } from "@/lib/date-range";
import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { enforcePersistentRateLimit } from "@/lib/email/rate-limit";
import { SupabaseError, db, eq } from "@/lib/supabase/admin";
import { createTicket } from "@/lib/support/server";
import { readInput } from '@/lib/validation/input';

/** This workspace's support tickets. */
export const GET = handle(async (req) => {
    const s = await requireRealWorkspace();
    try {
        const base = `support_tickets?workspace_id=${eq(s.workspaceId)}&select=id,ticket_number,subject,message,category,priority,status,source,page,replies,created_at,updated_at`;
        const dates = rangeFilter("updated_at", readRange(new URL(req.url).searchParams));
        // Unresolved tickets always show, however old; the date range only trims resolved ones.
        const [inRange, open] = await Promise.all([
            db.get<any[]>(`${base}${dates}&order=created_at.desc&limit=100`),
            dates ? db.get<any[]>(`${base}&status=neq.resolved&order=created_at.desc&limit=100`) : Promise.resolve([] as any[]),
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

/** POST { subject, message, category?, priority?, source?, page?, guideStep? } — saves the ticket and e-mails the developer team. */
export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const limited = await enforcePersistentRateLimit({
        namespace: "support_ticket_create",
        limit: 15,
        windowMs: 60_000,
        userId: s.userId,
        request: req as any,
    });
    if (limited) return limited;
    const body = await readInput(req, {}, { limits: { subject: 200, message: 8000 } });
    return createTicket({ workspaceId: s.workspaceId, userId: s.userId, email: s.email }, body);
});
