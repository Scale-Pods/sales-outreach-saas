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
import { checkTemplate, variableCount, type TemplateDraft } from "./template-rules";

export const MEDIA_BUCKET = "whatsapp-media";

export const MEDIA_RULES: Record<"IMAGE" | "VIDEO" | "DOCUMENT", { types: string[]; maxBytes: number; label: string }> = {
    IMAGE: { types: ["image/jpeg", "image/png"], maxBytes: 5 * 1024 * 1024, label: "JPG or PNG, up to 5 MB" },
    VIDEO: { types: ["video/mp4"], maxBytes: 16 * 1024 * 1024, label: "MP4, up to 16 MB" },
    DOCUMENT: { types: ["application/pdf"], maxBytes: 16 * 1024 * 1024, label: "PDF, up to 16 MB" },
};

/** Uploads the sample to Meta for review and keeps a copy for sending. */
export async function uploadHeaderMedia(input: { workspaceId: string; token: string; format: "IMAGE" | "VIDEO" | "DOCUMENT"; file: File }) {
    const rule = MEDIA_RULES[input.format];
    if (!rule.types.includes(input.file.type)) throw new HttpError(400, `For a ${input.format.toLowerCase()} header, use ${rule.label}.`);
    if (input.file.size > rule.maxBytes) throw new HttpError(400, `That file is too big: ${rule.label}.`);
    const { appId } = metaConfig();
    if (!appId) throw new HttpError(503, "META_APP_ID isn't set on the server.");
    const bytes = await input.file.arrayBuffer();

    let handle: string;
    try {
        const session = await graph<{ id: string }>(
            `${encodeURIComponent(appId)}/uploads?file_length=${bytes.byteLength}&file_type=${encodeURIComponent(input.file.type)}`,
            input.token,
            { method: "POST" },
        );
        const { graphVersion } = metaConfig();
        const res = await fetch(`https://graph.facebook.com/${graphVersion}/${session.id}`, {
            method: "POST",
            headers: { Authorization: `OAuth ${input.token}`, file_offset: "0", "Content-Type": input.file.type },
            body: bytes,
            signal: AbortSignal.timeout(60_000),
        });
        const json = (await res.json().catch(() => ({}))) as { h?: string; error?: { message?: string } };
        if (!res.ok || !json.h) throw new MetaApiError(res.status || 502, json.error?.message || "Meta didn't accept the file.");
        handle = json.h;
    } catch (e) {
        throw new HttpError(502, `Meta couldn't take the sample: ${e instanceof MetaApiError ? e.message : "upload failed"}`);
    }

    const ext = input.file.type === "application/pdf" ? "pdf" : input.file.type === "video/mp4" ? "mp4" : input.file.type === "image/png" ? "png" : "jpg";
    const path = `${input.workspaceId}/${crypto.randomUUID()}.${ext}`;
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
        // Meta wants quick replies and call-to-action buttons grouped, not mixed
        const ordered = [...t.buttons.filter((b) => b.type === "QUICK_REPLY"), ...t.buttons.filter((b) => b.type !== "QUICK_REPLY")];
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
