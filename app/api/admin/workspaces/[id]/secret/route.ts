import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requirePortalAdmin } from "@/lib/admin/portal-auth";

type Ctx = { params: Promise<{ id: string }> };

/** Full (unmasked) key for support: ?provider=vapi|twilio|webhook. Logged to audit_logs. */
export const GET = handle(async (req, ctx: Ctx) => {
    const admin = await requirePortalAdmin();
    const id = (await ctx.params).id;
    const provider = new URL(req.url).searchParams.get("provider") ?? "";
    let value: unknown = null;
    if (provider === "webhook") {
        value = (await db.get<{ webhook_token: string }[]>(`workspace_voice_settings?workspace_id=${eq(id)}&select=webhook_token`))[0]?.webhook_token ?? null;
    } else if (provider === "vapi" || provider === "twilio") {
        value = await db.rpc("voice_get_credential", { p_workspace_id: id, p_provider: provider });
    } else throw new HttpError(400, "Unknown provider");
    await db
        .insert("audit_logs", { workspace_id: id, actor_user_id: admin.userId || null, actor_email: admin.email, action: "admin.reveal_secret", resource_type: "credential", resource_id: provider, metadata: {} })
        .catch(() => {});
    return { provider, value };
});
