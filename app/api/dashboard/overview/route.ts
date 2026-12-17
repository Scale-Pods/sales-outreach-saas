import { readRange } from "@/lib/date-range";
import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { buildDashboardOverview } from "@/lib/platform/dashboard-overview";

/**
 * Home dashboard: email + WhatsApp numbers for the signed-in workspace (voice comes from /api/voice/stats).
 * Read on the server with the service key, always filtered by the session's workspace. ?from=&to= | ?range=all
 * The numbers themselves are built in lib/platform/dashboard-overview.ts (shared with the admin console).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (req) => {
    const s = await requireRealWorkspace();
    const range = readRange(new URL(req.url).searchParams);
    return buildDashboardOverview(s.workspaceId, range);
});
