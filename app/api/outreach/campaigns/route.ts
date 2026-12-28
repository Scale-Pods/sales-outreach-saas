import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";

/** GET → the email and WhatsApp campaigns leads can be added to (voice campaigns take uploads on their own page). */
export const dynamic = "force-dynamic";

export const GET = handle(async () => {
    const s = await requireRealWorkspace();
    const rows = await db.get<any[]>(`campaigns?workspace_id=${eq(s.workspaceId)}&status=in.(draft,active,paused)&select=*&order=created_at.desc&limit=200`);
    return {
        campaigns: rows
            .filter((c) => !c.voice_enabled)
            .map((c) => ({ id: c.id, name: c.name, status: c.status, channel: c.channel === "whatsapp" ? "whatsapp" : "email", outreach_id: c.outreach_id ?? null })),
    };
});
