import { HttpError, handle } from "@/lib/platform/api";
import { auth, supabaseConfigured } from "@/lib/supabase/admin";
import { payload } from "@/lib/admin/server";

/**
 * One-time guided onboarding, stored on the Supabase user (user_metadata.onboarding):
 *   { status: "active" | "done" | "skipped", step: number }
 * New sign-ups start "active". Accounts without the key (created before onboarding existed)
 * are treated as done, so existing users never see the tour.
 */
type Onboarding = { status: "active" | "done" | "skipped"; step: number; maxStep?: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function session() {
    const p = await payload();
    if (!p) throw new HttpError(401, "Not signed in");
    const userId = typeof p.userId === "string" && UUID.test(p.userId) ? p.userId : null;
    return { userId, name: String(p.name || ""), viewingAs: typeof p.viewingAs === "string" ? p.viewingAs : null };
}

export const GET = handle(async () => {
    const s = await session();
    // developer "view as" and the no-database demo never get the tour
    if (s.viewingAs || !s.userId || !supabaseConfigured()) return { show: false, status: "done", step: 0, name: s.name };
    const u = await auth.getUser(s.userId).catch(() => null);
    const ob = (u?.user_metadata?.onboarding ?? null) as Onboarding | null;
    const status = ob?.status ?? "done";
    return { show: status === "active", status, step: ob?.step ?? 0, maxStep: ob?.maxStep ?? ob?.step ?? 0, name: String(u?.user_metadata?.name || s.name || "") };
});

/** PATCH { step?, status? } — saves progress, or finishes / skips (both permanent). */
export const PATCH = handle(async (req) => {
    const s = await session();
    if (s.viewingAs || !s.userId) return { ok: true };
    const body = (await req.json().catch(() => ({}))) as Partial<Onboarding>;
    const u = await auth.getUser(s.userId);
    const cur = (u.user_metadata?.onboarding ?? { status: "done", step: 0 }) as Onboarding;
    if (cur.status !== "active") return { ok: true, status: cur.status }; // finished / skipped is final
    const step = typeof body.step === "number" && body.step >= 0 && body.step < 100 ? Math.floor(body.step) : cur.step;
    const status = body.status === "done" || body.status === "skipped" ? body.status : "active";
    const next: Onboarding = { status, step, maxStep: Math.max(cur.maxStep ?? cur.step ?? 0, step) };
    await auth.patchMetadata(s.userId, { onboarding: next });
    return { ok: true, ...next };
});
