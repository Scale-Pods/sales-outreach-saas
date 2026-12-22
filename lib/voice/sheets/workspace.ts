import { db, eq } from "@/lib/supabase/admin";
import { trashSheet } from "./google";

/**
 * Moves the ready-made Google Sheets of a workspace's campaigns to the trash (Google keeps them 30 days), before the
 * workspace is deleted or erased. A customer's own sheet is never touched. Best effort: one failure never blocks the rest.
 */
export async function trashWorkspaceSheets(workspaceId: string) {
    const rows = await db.get<{ sheet_id: string | null }[]>(`campaigns?workspace_id=${eq(workspaceId)}&sheet_managed=is.true&sheet_id=not.is.null&select=sheet_id&limit=2000`).catch(() => []);
    let trashed = 0;
    for (const r of rows) {
        if (!r.sheet_id) continue;
        await trashSheet(r.sheet_id).then(() => trashed++).catch((e) => console.error("[sheets] could not trash a sheet", (e as Error).message));
    }
    return trashed;
}
