import { HttpError, handle } from "@/lib/platform/api";
import { auth, supabaseConfigured } from "@/lib/supabase/admin";
import { payload } from "@/lib/admin/server";

/**
 * VOICE GUIDE progress, stored on the Supabase user as user_metadata.voice_guide:
 *   { status: "active" | "done" | "skipped", stepId, maxStepId }
 * Steps are saved by id (not number), and the key is voice-only, so guides for other channels get
 * their own key and never collide with this one.
 *
 * Accounts created before the voice guide existed may still carry the old shared
 * user_metadata.onboarding { status, step } — it is read once and converted here.
 * Accounts with neither key are treated as done, so existing users never see the guide.
 */
type Guide = { status: "active" | "done" | "skipped"; stepId: string; maxStepId?: string };
type Legacy = { status: "active" | "done" | "skipped"; step?: number; maxStep?: number };

/** step order of the old shared tour, to convert a saved number into a step id */
const LEGACY_IDS = ["welcome", "dashboard", "leads", "voice", "studio", "campaigns", "logs", "analytics", "credentials", "vapi-account", "vapi-key", "twilio-account", "twilio-key", "twilio-billing", "number", "ai-key", "template", "deploy", "test", "campaign", "leads-template", "leads-fill", "leads-upload", "launch", "watch", "results", "done"];
/** old steps that no longer exist → where to continue */
const MOVED: Record<string, string> = { dashboard: "voice", leads: "voice", credentials: "vapi-account" };
const fromLegacy = (n: number | undefined) => {
    const id = LEGACY_IDS[Math.max(0, Math.min(LEGACY_IDS.length - 1, Math.floor(n ?? 0)))];
    return MOVED[id] ?? id;
};
const ID = /^[a-z0-9-]{1,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function session() {
    const p = await payload();
    if (!p) throw new HttpError(401, "Not signed in");
    const userId = typeof p.userId === "string" && UUID.test(p.userId) ? p.userId : null;
    return { userId, name: String(p.name || ""), viewingAs: typeof p.viewingAs === "string" ? p.viewingAs : null };
}

function read(meta: Record<string, unknown> | undefined): Guide | null {
    const g = meta?.voice_guide as Guide | undefined;
    if (g?.status) return { status: g.status, stepId: ID.test(g.stepId) ? g.stepId : "welcome", maxStepId: g.maxStepId && ID.test(g.maxStepId) ? g.maxStepId : undefined };
    const old = meta?.onboarding as Legacy | undefined;
    if (old?.status) return { status: old.status, stepId: fromLegacy(old.step), maxStepId: fromLegacy(old.maxStep ?? old.step) };
    return null;
}

export const GET = handle(async () => {
    const s = await session();
    // developer "view as" and the no-database demo never get the guide
    if (s.viewingAs || !s.userId || !supabaseConfigured()) return { show: false, status: "done", stepId: "welcome", name: s.name };
    const u = await auth.getUser(s.userId).catch(() => null);
    const g = read(u?.user_metadata);
    const status = g?.status ?? "done";
    return { show: status === "active", status, stepId: g?.stepId ?? "welcome", maxStepId: g?.maxStepId ?? g?.stepId ?? "welcome", name: String(u?.user_metadata?.name || s.name || "") };
});

/** PATCH { stepId?, maxStepId?, status? } — saves progress, or finishes / skips (both permanent). */
export const PATCH = handle(async (req) => {
    const s = await session();
    if (s.viewingAs || !s.userId) return { ok: true };
    const body = (await req.json().catch(() => ({}))) as Partial<Guide>;
    const u = await auth.getUser(s.userId);
    const cur = read(u.user_metadata) ?? { status: "done" as const, stepId: "welcome" };
    if (cur.status !== "active") return { ok: true, status: cur.status }; // finished / skipped is final
    const stepId = typeof body.stepId === "string" && ID.test(body.stepId) ? body.stepId : cur.stepId;
    const maxStepId = typeof body.maxStepId === "string" && ID.test(body.maxStepId) ? body.maxStepId : cur.maxStepId ?? stepId;
    const status = body.status === "done" || body.status === "skipped" ? body.status : "active";
    const next: Guide = { status, stepId, maxStepId };
    await auth.patchMetadata(s.userId, { voice_guide: next });
    return { ok: true, ...next };
});
