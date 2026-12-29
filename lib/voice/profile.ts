import { db, eq, supabaseConfigured } from "@/lib/supabase/admin";
import { isStack, stackFor, type VoiceProfile, type VoiceStack } from "./stack";

/** The workspace's business profile, kept in workspace_settings (key "voice.profile"). */
export async function getProfile(workspaceId: string): Promise<VoiceProfile | null> {
    if (!supabaseConfigured()) return null;
    const rows = await db.get<{ value: VoiceProfile }[]>(`workspace_settings?workspace_id=${eq(workspaceId)}&key=eq.voice.profile&select=value`).catch(() => []);
    const v = rows[0]?.value;
    // the customer's own choice wins; profiles saved before the choice existed follow the country
    return v?.market ? { ...v, stack: isStack(v.stack) ? v.stack : stackFor(v.market) } : null;
}

export async function saveProfile(workspaceId: string, profile: VoiceProfile) {
    await db.insert("workspace_settings", { workspace_id: workspaceId, key: "voice.profile", value: profile }, { upsert: "workspace_id,key" });
}

/** Workspaces set up before the questions existed have no profile: they are Vapi + Twilio. */
export const getStack = async (workspaceId: string): Promise<VoiceStack> => (await getProfile(workspaceId))?.stack ?? "twilio_vapi";
