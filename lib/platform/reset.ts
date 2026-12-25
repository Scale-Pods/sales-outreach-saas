import { HttpError } from "@/lib/platform/api";
import { carryUsageOver } from "@/lib/platform/plan";
import { SupabaseError, auth, db, eq, storage } from "@/lib/supabase/admin";
import { disconnectDialnexa } from "@/lib/voice/dialnexa/server";
import { disconnectMaqsam } from "@/lib/voice/maqsam/server";
import { trashWorkspaceSheets } from "@/lib/voice/sheets/workspace";
import { cleanProviderAccounts } from "@/lib/voice/provider-cleanup";

/**
 * Puts a workspace back to the state of a brand-new account: every agent, campaign, lead, call,
 * recording, knowledge source, e-mail account and sequence, setting and saved API key is erased, and
 * the voice guide starts again. The plan's usage (campaigns created, leads added, Ask AI uses, calls made) is NOT given back: it lives in the audit log, which is kept, and the calls are carried over into it first. The workspace, its members, its plan and billing records and its
 * support tickets are kept. Agents and numbers in the customer's own Vapi / Twilio / Dialnexa accounts
 * stay there unless `providers` is asked for (then they are removed first); otherwise only the links ScalePods created (Dialnexa webhook, Maqsam line) are taken down.
 */
export async function resetWorkspace(workspaceId: string, opts: { providers?: boolean; who?: { userId?: string | null; email?: string } } = {}) {
    // agents and numbers in the customer's own accounts, only when they asked: needs the saved keys, so it runs first
    const providers = opts.providers ? await cleanProviderAccounts(workspaceId).catch((e) => ({ agentsRemoved: 0, vapiNumbersRemoved: 0, twilioNumbersReleased: 0, notes: [`Provider accounts could not be cleaned: ${(e as Error).message}`] })) : null;
    // links ScalePods made in the customer's accounts: before their keys are erased
    await disconnectDialnexa(workspaceId).catch(() => undefined);
    await disconnectMaqsam(workspaceId).catch(() => undefined);
    const recordings = await storage.removeFolder("voice-recordings", workspaceId).catch(() => 0);
    // files sent and received in WhatsApp chats
    await storage.removeFolder("whatsapp-chat-media", workspaceId).catch(() => 0);
    // ready-made Google Sheets go to the trash too (the campaigns that point at them are erased below)
    await trashWorkspaceSheets(workspaceId).catch(() => 0);

    // calls are counted from the calls table, which the erase empties: carry the count over first
    const carried = await carryUsageOver(workspaceId, opts.who ?? {}).catch(() => null);
    const undoCarry = () => (carried ? db.remove(`audit_logs?id=${eq(carried)}`).catch(() => undefined) : Promise.resolve());

    let result: { ok: boolean; deleted?: Record<string, number>; error?: string };
    try {
        result = await db.rpc("platform_reset_workspace", { p_workspace_id: workspaceId });
    } catch (e) {
        await undoCarry();
        if (e instanceof SupabaseError && /platform_reset_workspace|schema cache|does not exist/i.test(e.message))
            throw new HttpError(503, "Run supabase/migrations/shared/20261221_workspace_reset.sql in the Supabase SQL editor first.");
        throw e;
    }
    if (!result?.ok) {
        await undoCarry();
        throw new HttpError(400, result?.error || "Could not reset the workspace");
    }

    // a fresh workspace has its voice settings row and every member sees the voice guide from its first step
    await db.insert("workspace_voice_settings", { workspace_id: workspaceId }, { upsert: "workspace_id", ignoreDuplicates: true }).catch(() => undefined);
    const members = await db.get<{ user_id: string }[]>(`workspace_members?workspace_id=${eq(workspaceId)}&select=user_id`).catch(() => []);
    await Promise.all(members.map((m) => auth.patchMetadata(m.user_id, { voice_guide: { status: "active", stepId: "welcome", maxStepId: "welcome" } }).catch(() => undefined)));
    return { deleted: result.deleted ?? {}, recordings, providers };
}
