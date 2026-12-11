import { handle, requireWorkspace } from "@/lib/platform/api";
import { supabaseConfigured } from "@/lib/supabase/admin";
import { planSummary } from "@/lib/platform/plan-summary";

/** The signed-in workspace's plan, its limits and what is used. */
export const GET = handle(async () => {
    const s = await requireWorkspace();
    if (!supabaseConfigured() || !s.real) return { plan: null };
    const { note: _internal, ...plan } = await planSummary(s.workspaceId);
    return { plan };
});
