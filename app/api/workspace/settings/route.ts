import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { SupabaseError, db, eq } from "@/lib/supabase/admin";
import { assertInput } from "@/lib/validation/input";

/**
 * Workspace settings stored in Supabase (public.workspace_settings) — the only place app settings live.
 *   GET                 → { settings: { [key]: value } }
 *   PUT { key, value }  → save one setting
 * Secrets never go here: keys and tokens are saved through /api/workspace/credentials (Vault).
 */
const KEY = /^[a-z0-9_.-]{1,64}$/;
const MAX_BYTES = 512 * 1024;
const MIGRATION = "Run supabase/migrations/shared/20261201_workspace_settings.sql in the Supabase SQL editor so settings can be saved.";

const missingTable = (e: unknown) => e instanceof SupabaseError && (e.status === 404 || e.code === "PGRST205" || e.code === "42P01");

export const GET = handle(async () => {
    const s = await requireRealWorkspace();
    try {
        const rows = await db.get<{ key: string; value: unknown }[]>(`workspace_settings?workspace_id=${eq(s.workspaceId)}&select=key,value`);
        return { settings: Object.fromEntries(rows.map((r) => [r.key, r.value])) };
    } catch (e) {
        if (missingTable(e)) throw new HttpError(503, MIGRATION);
        throw e;
    }
});

export const PUT = handle(async (req) => {
    const s = await requireRealWorkspace();
    const { key, value } = (await req.json().catch(() => ({}))) as { key?: string; value?: unknown };
    if (!key || !KEY.test(key)) throw new HttpError(400, "Invalid setting key");
    if (key === "credentials") throw new HttpError(400, "Keys are saved through /api/workspace/credentials");
    // the old n8n webhook settings held a signing secret in plain text; they are no longer used
    if (key.endsWith(".automation")) throw new HttpError(410, "Automation webhooks were removed: WhatsApp and email run in the app.");
    // these change what email autopilot sends by itself, so only the AI settings route (owners and admins) writes them
    if (key === "email.ai_replies") throw new HttpError(400, "These are saved on the AI settings page");
    if (value === undefined) throw new HttpError(400, "Missing value");
    if (!key.startsWith("voice")) assertInput(value);
    if (JSON.stringify(value).length > MAX_BYTES) throw new HttpError(413, "Setting is too large");
    try {
        await db.insert("workspace_settings", { workspace_id: s.workspaceId, key, value, updated_by: s.userId, updated_at: new Date().toISOString() }, { upsert: "workspace_id,key" });
    } catch (e) {
        if (missingTable(e)) throw new HttpError(503, MIGRATION);
        throw e;
    }
    return { ok: true };
});

/** DELETE — clears this workspace's saved settings (Settings → Danger zone). Keys, agents, leads and calls are untouched. */
export const DELETE = handle(async () => {
    const s = await requireRealWorkspace();
    await db.remove(`workspace_settings?workspace_id=${eq(s.workspaceId)}`);
    return { ok: true };
});
