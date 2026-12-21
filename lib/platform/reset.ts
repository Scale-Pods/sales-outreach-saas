import { HttpError } from "@/lib/platform/api";
import { SupabaseError, auth, db, eq, storage } from "@/lib/supabase/admin";
import { disconnectDialnexa } from "@/lib/voice/dialnexa/server";
import { disconnectMaqsam } from "@/lib/voice/maqsam/server";

/**
 * Puts a workspace back to the state of a brand-new account: every agent, campaign, lead, call,
 * recording, knowledge source, e-mail account and sequence, setting and saved API key is erased, and
 * the voice guide starts again. The workspace, its members, its plan and billing records and its
 * support tickets are kept. Agents and numbers in the customer's own Vapi / Twilio / Dialnexa accounts
 * stay there; only the links ScalePods created (Dialnexa webhook, Maqsam line) are taken down.
 */
export async function resetWorkspace(workspaceId: string) {
    // links ScalePods made in the customer's accounts: before their keys are erased
    await disconnectDialnexa(workspaceId).catch(() => undefined);
    await disconnectMaqsam(workspaceId).catch(() => undefined);
    const recordings = await storage.removeFolder("voice-recordings", workspaceId).catch(() => 0);

    let result: { ok: boolean; deleted?: Record<string, number>; error?: string };
    try {
        result = await db.rpc("platform_reset_workspace", { p_workspace_id: workspaceId });
    } catch (e) {
        if (e instanceof SupabaseError && /platform_reset_workspace|schema cache|does not exist/i.test(e.message))
            throw new HttpError(503, "Run supabase/migrations/shared/20261221_workspace_reset.sql in the Supabase SQL editor first.");
        throw e;
    }
    if (!result?.ok) throw new HttpError(400, result?.error || "Could not reset the workspace");

    // a fresh workspace has its voice settings row and every member sees the voice guide from its first step
    await db.insert("workspace_voice_settings", { workspace_id: workspaceId }, { upsert: "workspace_id", ignoreDuplicates: true }).catch(() => undefined);
    const members = await db.get<{ user_id: string }[]>(`workspace_members?workspace_id=${eq(workspaceId)}&select=user_id`).catch(() => []);
    await Promise.all(members.map((m) => auth.patchMetadata(m.user_id, { voice_guide: { status: "active", stepId: "welcome", maxStepId: "welcome" } }).catch(() => undefined)));
    return { deleted: result.deleted ?? {}, recordings };
}
