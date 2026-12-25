import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { activeConnectionWithToken } from "@/lib/whatsapp/connections";
import { MEDIA_RULES, finishMediaUpload, startMediaUpload, uploadHeaderMedia } from "@/lib/whatsapp/template-builder";
import { readInput } from '@/lib/validation/input';

/**
 * Header sample for a new template. Owner or admin. Two ways in:
 *   JSON { action: "start", format, type, size }        → { path, uploadUrl }: the browser PUTs the file
 *                                                          straight to private storage (no size limit here)
 *   JSON { action: "finish", format, path, filename }   → { handle, path, mime, filename } after Meta took it
 *   multipart { format, file }                           → the same result in one request, small files only
 */
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess({ admin: true });
    const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.templateMedia, s.workspaceId, req);
    if (limited) return limited;
    if ((req.headers.get("content-type") || "").includes("application/json")) {
        const b = (await readInput(req, {})) as { action?: string; format?: string; type?: string; size?: number; path?: string; filename?: string; connection_id?: string };
        if (b.action === "start") return startMediaUpload({ workspaceId: s.workspaceId, format: String(b.format), mime: String(b.type), size: Number(b.size) });
        if (b.action === "finish") {
            const found = await activeConnectionWithToken(s.workspaceId, b.connection_id || null);
            if (!found) throw new HttpError(409, "Connect a WhatsApp number first.");
            return finishMediaUpload({ workspaceId: s.workspaceId, token: found.token, format: String(b.format), path: String(b.path || ""), filename: b.filename });
        }
        throw new HttpError(400, "Unknown action.");
    }
    const found = await activeConnectionWithToken(s.workspaceId);
    if (!found) throw new HttpError(409, "Connect a WhatsApp number first.");
    const form = await req.formData().catch(() => null);
    const format = String(form?.get("format") || "").toUpperCase();
    const file = form?.get("file");
    if (!(format in MEDIA_RULES) || !(file instanceof File)) throw new HttpError(400, "Choose an image, video or document.");
    return uploadHeaderMedia({ workspaceId: s.workspaceId, token: found.token, format: format as keyof typeof MEDIA_RULES, file });
});
