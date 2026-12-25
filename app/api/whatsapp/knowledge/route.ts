import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { extractKnowledgeText } from "@/lib/email/kb-extract";
import { MAX_KB_CHARS, MAX_KB_FILES, MAX_KB_FILE_BYTES } from "@/lib/whatsapp/knowledge";
import { readInput } from '@/lib/validation/input';

/**
 * Documents the WhatsApp AI answers from (text only, same extraction as the email Reply Agent).
 *   GET                       → the workspace's documents (name, size, length, a short preview)
 *   POST multipart { file }   → .pdf, .docx, .txt, .md or .csv up to 2 MB
 *   POST { filename, content } → pasted text
 *   DELETE ?id=               → removes one
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MIGRATION = "Documents for WhatsApp replies isn't switched on for your account yet. Please contact support.";
const missingTable = (e: unknown) => /whatsapp_knowledge_files|relation|does not exist|schema cache/i.test(String((e as any)?.message));

export const GET = handle(async () => {
    const s = await requireWhatsAppAccess();
    try {
        const rows = await db.get<any[]>(`whatsapp_knowledge_files?workspace_id=${eq(s.workspaceId)}&select=id,filename,mime_type,size_bytes,extracted_text,created_at&order=created_at.asc`);
        return {
            configured: true,
            limits: { files: MAX_KB_FILES, bytes: MAX_KB_FILE_BYTES },
            files: rows.map((r) => ({ id: r.id, filename: r.filename, size_bytes: r.size_bytes, chars: String(r.extracted_text || "").length, preview: String(r.extracted_text || "").slice(0, 160), created_at: r.created_at })),
        };
    } catch (e) {
        if (missingTable(e)) return { configured: false, message: MIGRATION, files: [] };
        throw e;
    }
});

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess({ admin: true });
    const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.knowledgeUpload, s.workspaceId, req);
    if (limited) return limited;
    const count = await db.count(`whatsapp_knowledge_files?workspace_id=${eq(s.workspaceId)}`).catch((e) => {
        if (missingTable(e)) throw new HttpError(503, MIGRATION);
        throw e;
    });
    if (count >= MAX_KB_FILES) throw new HttpError(400, `Up to ${MAX_KB_FILES} documents. Remove one first.`);

    let filename = "pasted-notes.md";
    let mime = "text/markdown";
    let size = 0;
    let text = "";
    if ((req.headers.get("content-type") || "").includes("multipart/form-data")) {
        const file = (await req.formData().catch(() => null))?.get("file");
        if (!(file instanceof File)) throw new HttpError(400, "Choose a file.");
        if (file.size > MAX_KB_FILE_BYTES) throw new HttpError(400, "That file is over 2 MB. Split it, or paste the important parts.");
        filename = file.name.slice(0, 200) || "document.txt";
        mime = file.type || "text/plain";
        size = file.size;
        const out = await extractKnowledgeText(filename, mime, Buffer.from(await file.arrayBuffer()));
        if ("error" in out) throw new HttpError(400, out.error);
        text = out.text;
    } else {
        const b = (await readInput(req, {}, { limits: { content: 1_000_000 } })) as { filename?: string; content?: string };
        text = String(b.content || "").trim();
        if (!text) throw new HttpError(400, "Paste some text first.");
        filename = String(b.filename || "").trim().slice(0, 200) || filename;
        size = Buffer.byteLength(text, "utf8");
    }
    const truncated = text.length > MAX_KB_CHARS;
    const [row] = await db.insert<any[]>("whatsapp_knowledge_files", {
        workspace_id: s.workspaceId,
        filename,
        mime_type: mime,
        size_bytes: size,
        extracted_text: text.slice(0, MAX_KB_CHARS),
        created_by: s.userId,
    });
    return { file: { id: row.id, filename: row.filename, size_bytes: row.size_bytes, chars: Math.min(text.length, MAX_KB_CHARS), preview: text.slice(0, 160), created_at: row.created_at }, truncated };
});

export const DELETE = handle(async (req) => {
    const s = await requireWhatsAppAccess({ admin: true });
    const id = new URL(req.url).searchParams.get("id") || "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, "Pick a document.");
    await db.remove(`whatsapp_knowledge_files?id=${eq(id)}&workspace_id=${eq(s.workspaceId)}`);
    return { ok: true };
});
