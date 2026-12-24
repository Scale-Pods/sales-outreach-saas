/**
 * Submitting a template built in the app (header, body, footer, buttons) to Meta, and uploading the
 * header's media sample. Rules are checked first with the same code the builder shows live.
 *
 * Media headers: Meta reviews a sample uploaded through its Resumable Upload API (a "header handle").
 * The same file is kept in the private "whatsapp-media" storage bucket, so each send can attach it
 * through a short-lived link.
 */
import crypto from "node:crypto";
import { HttpError } from "@/lib/platform/api";
import { storage } from "@/lib/supabase/admin";
import { graph, MetaApiError, metaConfig } from "./meta";
import { editBlockers, joinReasons, orderButtons, type RawMetaComponent } from "./meta-template";
import { MEDIA_RULES, checkTemplate, variableCount, type TemplateDraft } from "./template-rules";

export const MEDIA_BUCKET = "whatsapp-media";

export { MEDIA_RULES } from "./template-rules";
type MediaFormat = keyof typeof MEDIA_RULES;
const EXT: Record<string, string> = { "application/pdf": "pdf", "video/mp4": "mp4", "image/png": "png", "image/jpeg": "jpg" };

export function checkMedia(format: string, mime: string, size: number): MediaFormat {
    const f = String(format || "").toUpperCase() as MediaFormat;
    const rule = MEDIA_RULES[f];
    if (!rule) throw new HttpError(400, "Choose an image, video or document header.");
    if (!rule.types.includes(mime)) throw new HttpError(400, `For a ${f.toLowerCase()} header, use ${rule.label}.`);
    if (!size || size > rule.maxBytes) throw new HttpError(400, size ? `That file is too big: ${rule.label}.` : "That file is empty.");
    return f;
}

/** Step 1 of an upload: where the browser puts the file (straight into private storage). */
export async function startMediaUpload(input: { workspaceId: string; format: string; mime: string; size: number }) {
    checkMedia(input.format, input.mime, input.size);
    const path = `${input.workspaceId}/${crypto.randomUUID()}.${EXT[input.mime]}`;
    return { path, uploadUrl: await storage.signedUploadUrl(MEDIA_BUCKET, path) };
}

/** Meta's Resumable Upload API: the "header handle" Meta's reviewers see with the template. */
async function metaHandle(token: string, bytes: ArrayBuffer, mime: string): Promise<string> {
    const { appId, graphVersion } = metaConfig();
    if (!appId) throw new HttpError(503, "META_APP_ID isn't set on the server.");
    try {
        const session = await graph<{ id: string }>(`${encodeURIComponent(appId)}/uploads?file_length=${bytes.byteLength}&file_type=${encodeURIComponent(mime)}`, token, { method: "POST" });
        const res = await fetch(`https://graph.facebook.com/${graphVersion}/${session.id}`, {
            method: "POST",
            headers: { Authorization: `OAuth ${token}`, file_offset: "0", "Content-Type": mime },
            body: bytes,
            signal: AbortSignal.timeout(60_000),
        });
        const json = (await res.json().catch(() => ({}))) as { h?: string; error?: { message?: string } };
        if (!res.ok || !json.h) throw new MetaApiError(res.status || 502, json.error?.message || "Meta didn't accept the file.");
        return json.h;
    } catch (e) {
        throw new HttpError(502, `Meta couldn't take the sample: ${e instanceof MetaApiError ? e.message : "upload failed"}`);
    }
}

/** Step 2: the stored file goes to Meta for review; the same file is attached to every send. */
export async function finishMediaUpload(input: { workspaceId: string; token: string; format: string; path: string; filename?: string }) {
    if (!input.path.startsWith(`${input.workspaceId}/`) || input.path.includes("..")) throw new HttpError(400, "That file isn't from this workspace.");
    const { bytes, contentType } = await storage.download(MEDIA_BUCKET, input.path).catch(() => {
        throw new HttpError(404, "The upload didn't arrive. Try again.");
    });
    const mime = contentType.split(";")[0].trim();
    checkMedia(input.format, mime, bytes.byteLength);
    const handle = await metaHandle(input.token, bytes, mime);
    return { handle, path: input.path, mime, filename: String(input.filename || input.path.split("/").pop()).slice(0, 120) };
}

/** One-request upload for small files (the server's request limit is about 4 MB on Vercel). */
export async function uploadHeaderMedia(input: { workspaceId: string; token: string; format: MediaFormat; file: File }) {
    checkMedia(input.format, input.file.type, input.file.size);
    const bytes = await input.file.arrayBuffer();
    const handle = await metaHandle(input.token, bytes, input.file.type);
    const path = `${input.workspaceId}/${crypto.randomUUID()}.${EXT[input.file.type]}`;
    await storage.upload(MEDIA_BUCKET, path, bytes, input.file.type);
    return { handle, path, mime: input.file.type, filename: input.file.name.slice(0, 120) };
}

/** Meta's components array for a draft that passed the checks. */
export function buildComponents(t: TemplateDraft) {
    const components: Record<string, unknown>[] = [];
    if (t.headerFormat === "TEXT") components.push({ type: "HEADER", format: "TEXT", text: t.headerText!.trim() });
    else if (t.headerFormat !== "NONE") components.push({ type: "HEADER", format: t.headerFormat, example: { header_handle: [t.headerMediaHandle] } });
    const n = variableCount(t.body);
    components.push({ type: "BODY", text: t.body.trim(), ...(n ? { example: { body_text: [t.samples.slice(0, n).map((v) => v.trim())] } } : {}) });
    if (t.footer?.trim()) components.push({ type: "FOOTER", text: t.footer.trim() });
    if (t.buttons.length) {
        const ordered = orderButtons(t.buttons);
        components.push({
            type: "BUTTONS",
            buttons: ordered.map((b) =>
                b.type === "URL"
                    ? { type: "URL", text: b.text.trim(), url: b.url.trim() }
                    : b.type === "PHONE_NUMBER"
                      ? { type: "PHONE_NUMBER", text: b.text.trim(), phone_number: b.phone_number.replace(/[\s-]/g, "") }
                      : { type: "QUICK_REPLY", text: b.text.trim() },
            ),
        });
    }
    return components;
}

export async function submitBuiltTemplate(input: { wabaId: string; token: string; draft: TemplateDraft }) {
    const errors = checkTemplate(input.draft).filter((i) => i.level === "error");
    if (errors.length) throw new HttpError(400, errors[0].message);
    const components = buildComponents(input.draft);
    try {
        const created = await graph<{ id?: string; status?: string; category?: string }>(`${encodeURIComponent(input.wabaId)}/message_templates`, input.token, {
            method: "POST",
            body: { name: input.draft.name, language: input.draft.language, category: input.draft.category, components },
        });
        return { components, metaId: created.id ?? null, status: String(created.status || "PENDING").toUpperCase(), category: created.category || input.draft.category };
    } catch (e) {
        throw new HttpError(400, `Meta didn't accept the template: ${e instanceof MetaApiError ? e.message : "unknown error"}`);
    }
}

/** Builds the POST /{template_id} body for editing an existing Meta template. Name & language are immutable. */
export function buildEditTemplatePayload(input: { draft: TemplateDraft; allowCategoryChange: boolean }) {
    const components = buildComponents(input.draft);
    return {
        components,
        ...(input.allowCategoryChange ? { category: input.draft.category } : {}),
    };
}

/** Translates Meta template-edit refusal errors into plain English. */
export function formatMetaEditError(status: number, message: string): string {
    const m = String(message || "");
    if (status === 429 || /edit.*limit|quota|too many|24 hour|once per|10 times|30 day/i.test(m)) {
        return `Meta refused the edit because of its edit limit: approved templates can be edited once per 24 hours and 10 times per 30 days. (${m || `HTTP ${status}`})`;
    }
    if (/category/i.test(m)) {
        return `Meta does not allow changing the category on an approved template. (${m})`;
    }
    if (/pending|in review/i.test(m)) {
        return `This template is already in review at Meta and cannot be edited right now. (${m})`;
    }
    return `Meta didn't accept the edit: ${m || `HTTP ${status}`}`;
}

/**
 * The template as Meta has it now, checked before an edit: an edit replaces the whole template, so it
 * is refused when the editor couldn't write part of it back (or when Meta's copy can't be read).
 */
export async function readTemplateForEdit(input: { metaId: string; token: string }) {
    let live: { status?: string; category?: string; parameter_format?: string; components?: RawMetaComponent[] };
    try {
        live = await graph(`${encodeURIComponent(input.metaId)}?fields=status,category,components`, input.token);
    } catch (e) {
        throw new HttpError(502, `Couldn't read the template from Meta, so it wasn't changed: ${e instanceof MetaApiError ? e.message : "unknown error"}`);
    }
    if (!live.components?.length) throw new HttpError(502, "Meta didn't return the template's layout, so it wasn't changed. Press Check status and try again.");
    const reasons = editBlockers({ components: live.components, category: live.category });
    if (reasons.length) throw new HttpError(409, `This template can't be edited here yet, because ${joinReasons(reasons)}. Editing it would remove that, so change it in WhatsApp Manager.`);
    return { status: String(live.status || "").toUpperCase(), category: live.category ? String(live.category).toUpperCase() : null };
}

/** Edits an existing REJECTED or APPROVED template via POST /{meta_template_id}. */
export async function editBuiltTemplate(input: { metaId: string; token: string; draft: TemplateDraft; currentStatus: string }) {
    const statusUpper = String(input.currentStatus || "").toUpperCase();
    if (statusUpper !== "APPROVED" && statusUpper !== "REJECTED") {
        throw new HttpError(409, "Only approved or rejected templates can be edited.");
    }
    const errors = checkTemplate(input.draft).filter((i) => i.level === "error");
    if (errors.length) throw new HttpError(400, errors[0].message);
    const allowCategoryChange = statusUpper === "REJECTED";
    const body = buildEditTemplatePayload({ draft: input.draft, allowCategoryChange });
    try {
        await graph(`${encodeURIComponent(input.metaId)}`, input.token, {
            method: "POST",
            body,
        });
        return {
            components: body.components,
            metaId: input.metaId,
            status: "PENDING" as const,
            category: allowCategoryChange ? input.draft.category : input.draft.category,
        };
    } catch (e) {
        const status = e instanceof MetaApiError ? e.status : 400;
        const msg = e instanceof MetaApiError ? e.message : "unknown error";
        throw new HttpError(status === 429 ? 429 : 400, formatMetaEditError(status, msg));
    }
}
