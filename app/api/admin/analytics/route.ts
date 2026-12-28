import { handle, UUID, HttpError } from "@/lib/platform/api";
import { auth, db, eq } from "@/lib/supabase/admin";
import { requirePortalAdmin } from "@/lib/admin/portal-auth";
import { readRange, rangeFilter } from "@/lib/date-range";

const MISSING = /analytics_|cookie_consent_log|PGRST20[25]|42P01|42883/;
const DEVICES = ["desktop", "tablet", "mobile"];

/**
 * ?from=&to= | ?range=all — website and app usage for the developer portal.
 * ?view=heatmap&path=&device= — click points and scroll depth of one page.
 * ?view=person&user=<id> | &visitor=<id> — what one person did, newest first.
 */
export const GET = handle(async (req) => {
    await requirePortalAdmin();
    const q = new URL(req.url).searchParams;
    const range = readRange(q);
    const view = q.get("view");
    try {
        if (view === "heatmap") {
            const device = DEVICES.includes(q.get("device") ?? "") ? q.get("device") : "desktop";
            return await db.rpc("analytics_heatmap", { p_path: q.get("path") || "/", p_device: device, p_from: range.from, p_to: range.to });
        }
        if (view === "person") {
            const user = q.get("user") ?? "";
            const visitor = q.get("visitor") ?? "";
            const who = UUID.test(user) ? `user_id=${eq(user)}` : UUID.test(visitor) ? `visitor_id=${eq(visitor)}` : null;
            if (!who) throw new HttpError(400, "Choose a person");
            return {
                events: await db.get(`analytics_events?${who}${rangeFilter("created_at", range)}&select=created_at,session_id,type,path,element,interactive,duration_ms,scroll_pct,device&order=created_at.desc&limit=500`),
            };
        }
        const report = await db.rpc<any>("analytics_report", { p_from: range.from, p_to: range.to });
        const [users, spaces] = await Promise.all([
            auth.listUsers().catch(() => []),
            db.get<{ id: string; name: string }[]>("workspaces?select=id,name&limit=1000").catch(() => []),
        ]);
        const emails = new Map(users.map((u) => [u.id, u.email]));
        const names = new Map(spaces.map((w) => [w.id, w.name]));
        report.people = (report.people ?? []).map((p: any) => ({ ...p, email: p.userId ? (emails.get(p.userId) ?? "Deleted account") : null, workspace: p.workspaceId ? (names.get(p.workspaceId) ?? null) : null }));
        return { missing: false, report };
    } catch (e) {
        if (e instanceof HttpError) throw e;
        if (MISSING.test(`${(e as { code?: string }).code ?? ""} ${(e as Error).message}`)) return { missing: true };
        throw e;
    }
});
