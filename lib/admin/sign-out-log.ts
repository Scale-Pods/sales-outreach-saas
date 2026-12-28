/** Forced sign-outs go in the same admin log as other portal changes. Never throws. */
import { createAdminClient } from "@/lib/email/supabase/admin";
import type { AdminSession } from "@/lib/admin/server";

export async function logSignOut(admin: Pick<AdminSession, "userId" | "email">, action: string, detail: Record<string, unknown>) {
    try {
        await createAdminClient().schema("ops").from("admin_audit_logs").insert({ admin_user_id: admin.userId, admin_email: admin.email, action, after_state: detail });
    } catch (e) {
        console.error("[admin] sign-out log:", (e as Error).message);
    }
}
