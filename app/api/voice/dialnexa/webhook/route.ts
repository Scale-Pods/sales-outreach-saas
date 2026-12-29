import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { ensureDialnexaWebhook } from "@/lib/voice/dialnexa/server";
import { publicAppUrl } from "@/lib/voice/engine/config";

/** Sets up the webhook that sends each finished call (transcript, summary) back to ScalePods. */
export const POST = handle(async () => {
    const s = await requireRealWorkspace();
    if (!publicAppUrl()) throw new HttpError(400, "ScalePods has no public https address configured yet (APP_PUBLIC_URL), so Dialnexa cannot reach it. Ask ScalePods support.");
    const ok = await ensureDialnexaWebhook(s.workspaceId);
    if (!ok) throw new HttpError(502, "Dialnexa did not accept the webhook. Try again in a minute.");
    return { ok: true, webhook: true };
});
