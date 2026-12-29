import { HttpError, handle } from "@/lib/platform/api";
import { createAdminClient } from "@/lib/email/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { WA_GUIDE_STATUSES, WA_GUIDE_STEP_IDS, normalizeWaGuideState } from "@/lib/whatsapp/guide/steps";
import { readInput } from "@/lib/validation/input";

/** Where this person is in the WhatsApp setup guide, kept on their own account. */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function metadata(userId: string) {
    const admin = createAdminClient();
    const { data, error } = await admin.auth.admin.getUserById(userId);
    if (error || !data?.user) throw new HttpError(500, "Unable to load your profile.");
    return { admin, meta: (data.user.user_metadata ?? {}) as Record<string, unknown> };
}

export const GET = handle(async () => {
    const s = await requireWhatsAppAccess();
    const { meta } = await metadata(s.userId);
    return { state: normalizeWaGuideState(meta.whatsapp_guide) };
});

export const PATCH = handle(async (request: Request) => {
    const s = await requireWhatsAppAccess();
    const body = await readInput<Record<string, unknown>>(request, {});
    if (body.status !== undefined && !(WA_GUIDE_STATUSES as readonly unknown[]).includes(body.status)) throw new HttpError(400, "Invalid status.");
    if (body.stepId !== undefined && !(WA_GUIDE_STEP_IDS as readonly unknown[]).includes(body.stepId)) throw new HttpError(400, "Invalid step.");
    const { admin, meta } = await metadata(s.userId);
    const current = normalizeWaGuideState(meta.whatsapp_guide);
    const state = normalizeWaGuideState({ status: body.status ?? current.status, stepId: body.stepId ?? current.stepId });
    // only this key changes, so the email and voice guides keep their place
    const { error } = await admin.auth.admin.updateUserById(s.userId, { user_metadata: { ...meta, whatsapp_guide: state } });
    if (error) throw new HttpError(500, "Couldn't save the guide.");
    return { state };
});
