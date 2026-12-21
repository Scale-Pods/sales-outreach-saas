import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { activeConnectionWithToken } from "@/lib/whatsapp/connections";
import { MEDIA_RULES, uploadHeaderMedia } from "@/lib/whatsapp/template-builder";

/**
 * POST multipart { format: IMAGE | VIDEO | DOCUMENT, file } → the header sample for a new template:
 * Meta's review handle, plus the stored copy that sends will use. Owner or admin.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess({ admin: true });
    const found = await activeConnectionWithToken(s.workspaceId);
    if (!found) throw new HttpError(409, "Connect a WhatsApp number first.");
    const form = await req.formData().catch(() => null);
    const format = String(form?.get("format") || "").toUpperCase();
    const file = form?.get("file");
    if (!(format in MEDIA_RULES) || !(file instanceof File)) throw new HttpError(400, "Choose an image, video or document.");
    return uploadHeaderMedia({ workspaceId: s.workspaceId, token: found.token, format: format as keyof typeof MEDIA_RULES, file });
});
