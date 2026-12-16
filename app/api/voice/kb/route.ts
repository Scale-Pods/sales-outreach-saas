import { after } from "next/server";
import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { getAgent, missingTable } from "@/lib/voice/agents/server";
import { chunkText, htmlToText } from "@/lib/voice/knowledge/text";
import { crawlKnowledgeSource } from "@/lib/voice/engine/knowledge-crawler";
import { assertCanAddKnowledge } from "@/lib/platform/plan";
import type { Chunk } from "@/lib/voice/knowledge/text";

/**
 * Knowledge base per workspace + agent (voice_kb_sources / voice_kb_chunks).
 *  GET    ?agentId=                     sources for the agent (+ workspace-wide ones)
 *  POST   { agentId, kind: "website", url, maxPages }   -> crawled in the background by the voice engine
 *         { agentId, kind: "faq", items: [{q, a}] }
 *         { agentId, kind: "text" | "file", title, text } (files are read to text in the browser;
 *                                                          PDFs arrive as { base64 })
 *         { recrawl: sourceId }
 *  DELETE ?id=
 */
export const GET = handle(async (req) => {
    const s = await requireRealWorkspace();
    const agentId = new URL(req.url).searchParams.get("agentId");
    const filter = agentId ? `&or=(agent_id.eq.${(await getAgent(s.workspaceId, agentId)).id},agent_id.is.null)` : "";
    const sources = await db.get<any[]>(`voice_kb_sources?workspace_id=${eq(s.workspaceId)}${filter}&select=*&order=created_at.desc`).catch(missingTable);
    return { sources };
});

async function ingest(sourceId: string, chunks: Chunk[], pages: number, error?: string) {
    return db.rpc("voice_kb_ingest", { p_source_id: sourceId, p_chunks: chunks, p_pages: pages, p_error: error ?? null });
}

/** Crawls a website source in the background (the page polls the source until it is ready). */
function startCrawl(source: { id: string }) {
    after(() => crawlKnowledgeSource(source.id));
    return "engine";
}

async function pdfText(base64: string): Promise<string> {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(Buffer.from(base64, "base64")));
    const { text } = await extractText(pdf, { mergePages: true });
    return Array.isArray(text) ? text.join("\n") : text;
}

export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const b = (await req.json().catch(() => ({}))) as Record<string, any>;

    if (b.recrawl) {
        const src = (await db.get<any[]>(`voice_kb_sources?id=${eq(String(b.recrawl))}&workspace_id=${eq(s.workspaceId)}&kind=eq.website&select=*`))[0];
        if (!src) throw new HttpError(404, "Source not found");
        await db.update(`voice_kb_sources?id=${eq(src.id)}`, { status: "queued", error: null });
        return { source: src, crawler: startCrawl(src) };
    }

    const agent = b.agentId ? await getAgent(s.workspaceId, String(b.agentId)) : null;
    const base = { workspace_id: s.workspaceId, agent_id: agent?.id ?? null };
    const count = await db.get<any[]>(`voice_kb_sources?workspace_id=${eq(s.workspaceId)}&select=id&limit=201`).catch(missingTable);
    if (count.length >= 200) throw new HttpError(400, "Knowledge base limit reached (200 sources). Delete some first.");
    await assertCanAddKnowledge(s.workspaceId, String(b.kind));

    if (b.kind === "website") {
        let url: URL;
        try {
            url = new URL(/^https?:\/\//i.test(String(b.url)) ? String(b.url) : `https://${b.url}`);
        } catch {
            throw new HttpError(400, "Enter a valid website address, e.g. https://yourcompany.com");
        }
        if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(url.hostname)) throw new HttpError(400, "Use a public website address");
        const maxPages = Math.max(1, Math.min(50, Math.round(Number(b.maxPages) || 10)));
        const [src] = await db.insert<any[]>("voice_kb_sources", { ...base, kind: "website", title: url.hostname, url: url.href, max_pages: maxPages });
        const crawler = startCrawl(src);
        return { source: src, crawler };
    }

    let title = String(b.title || "").trim().slice(0, 200);
    let chunks: Chunk[] = [];
    if (b.kind === "faq") {
        const items = (Array.isArray(b.items) ? b.items : [])
            .map((x: any) => ({ q: String(x?.q || "").trim().slice(0, 500), a: String(x?.a || "").trim().slice(0, 3000) }))
            .filter((x: any) => x.q && x.a)
            .slice(0, 300);
        if (!items.length) throw new HttpError(400, "Add at least one question with an answer");
        title ||= `FAQs (${items.length})`;
        chunks = items.map((x: any) => ({ title: x.q, url: null, content: `Q: ${x.q}\nA: ${x.a}` }));
    } else if (b.kind === "text" || b.kind === "file") {
        let text = String(b.text || "");
        if (b.base64) {
            if (String(b.base64).length > 14_000_000) throw new HttpError(400, "File too large (max 10 MB)");
            text = await pdfText(String(b.base64)).catch(() => {
                throw new HttpError(400, "Could not read this PDF. If it is a scanned image, paste the text instead.");
            });
        } else if (/^\s*</.test(text) && /<\/(p|div|html|body)>/i.test(text)) text = htmlToText(text).text;
        text = text.replace(/\u0000/g, "").slice(0, 2_000_000);
        if (text.trim().length < 20) throw new HttpError(400, "No readable text found");
        title ||= b.kind === "file" ? "Document" : "Notes";
        chunks = chunkText(text, title, null);
    } else throw new HttpError(400, "Unknown knowledge type");

    const [src] = await db.insert<any[]>("voice_kb_sources", { ...base, kind: b.kind, title, status: "crawling" });
    const r = await ingest(src.id, chunks, 1);
    return { source: { ...src, ...(await db.get<any[]>(`voice_kb_sources?id=${eq(src.id)}&select=*`))[0] }, result: r };
});

export const DELETE = handle(async (req) => {
    const s = await requireRealWorkspace();
    const id = new URL(req.url).searchParams.get("id") || "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, "Missing id");
    await db.remove(`voice_kb_sources?id=${eq(id)}&workspace_id=${eq(s.workspaceId)}`);
    return { ok: true };
});
