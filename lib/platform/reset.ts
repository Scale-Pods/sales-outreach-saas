import { HttpError } from "@/lib/platform/api";
import { SupabaseError, auth, db, eq, storage } from "@/lib/supabase/admin";
import { disconnectDialnexa } from "@/lib/voice/dialnexa/server";
import { disconnectMaqsam } from "@/lib/voice/maqsam/server";
import { cleanProviderAccounts } from "@/lib/voice/provider-cleanup";

/**
 * Puts a workspace back to the state of a brand-new account: every agent, campaign, lead, call,
 * recording, knowledge source, e-mail account and sequence, setting and saved API key is erased, and
 * the voice guide starts again, and the plan's usage counters (campaigns created, leads added, Ask AI uses) go back to zero. The workspace, its members, its plan and billing records and its
 * support tickets are kept. Agents and numbers in the customer's own Vapi / Twilio / Dialnexa accounts
 * stay there unless `providers` is asked for (then they are removed first); otherwise only the links ScalePods created (Dialnexa webhook, Maqsam line) are taken down.
 */
export async function resetWorkspace(workspaceId: string, opts: { providers?: boolean } = {}) {
    // agents and numbers in the customer's own accounts, only when they asked: needs the saved keys, so it runs first
    const providers = opts.providers ? await cleanProviderAccounts(workspaceId).catch((e) => ({ agentsRemoved: 0, vapiNumbersRemoved: 0, twilioNumbersReleased: 0, notes: [`Provider accounts could not be cleaned: ${(e as Error).message}`] })) : null;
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

    // the plan counts campaigns, leads and Ask AI uses from the audit log; a brand-new account starts at zero (other audit entries stay)
    await db.remove(`audit_logs?workspace_id=${eq(workspaceId)}&action=in.(voice.campaign_created,voice.leads_added,voice.ai_rewrite,voice.sheet_created)`).catch((e) => console.error("[reset] could not clear plan usage", (e as Error).message));
    // a fresh workspace has its voice settings row and every member sees the voice guide from its first step
    await db.insert("workspace_voice_settings", { workspace_id: workspaceId }, { upsert: "workspace_id", ignoreDuplicates: true }).catch(() => undefined);
    const members = await db.get<{ user_id: string }[]>(`workspace_members?workspace_id=${eq(workspaceId)}&select=user_id`).catch(() => []);
    await Promise.all(members.map((m) => auth.patchMetadata(m.user_id, { voice_guide: { status: "active", stepId: "welcome", maxStepId: "welcome" } }).catch(() => undefined)));
    return { deleted: result.deleted ?? {}, recordings, providers };
}
