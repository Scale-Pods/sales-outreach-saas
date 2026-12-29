import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq, supabaseConfigured } from "@/lib/supabase/admin";
import { getProfile, saveProfile } from "@/lib/voice/profile";
import { parseProfile } from "@/lib/voice/stack";

/**
 * The qualifying questions of the voice panel. The answers decide the voice setup:
 * US / UK / other → Twilio + Vapi, UAE → Maqsam + Vapi, India → Dialnexa.
 *   GET  → { profile, existing } (existing = keys were already saved before the questions were added)
 *   POST → save the answers
 */
export const GET = handle(async () => {
    if (!supabaseConfigured()) return { profile: null, existing: true };
    const s = await requireRealWorkspace();
    const [profile, keys] = await Promise.all([
        getProfile(s.workspaceId),
        db.get<{ provider: string }[]>(`workspace_credentials?workspace_id=${eq(s.workspaceId)}&provider=in.(vapi,twilio,dialnexa)&select=provider&limit=1`).catch(() => []),
    ]);
    return { profile, existing: keys.length > 0 };
});

export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const parsed = parseProfile(await req.json().catch(() => ({})));
    if ("error" in parsed) throw new HttpError(400, parsed.error);
    await saveProfile(s.workspaceId, parsed.profile);
    return { profile: parsed.profile };
});
