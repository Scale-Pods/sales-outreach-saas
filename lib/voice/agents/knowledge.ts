import { db, eq } from "@/lib/supabase/admin";

/**
 * The agent's knowledge base as plain text: FAQs and pasted text first (most precise), then
 * documents, then website pages, up to `budget` characters. Used by the prompt writer and written
 * into the live agent's prompt at deploy, so calls have the facts without waiting for a search.
 */
type Src = { id: string; kind: string; title: string; url: string | null };
type Chunk = { source_id: string; title: string | null; url: string | null; content: string };

export async function loadKnowledge(ws: string, agentId: string, budget: number) {
    const sources = await db
        .get<Src[]>(`voice_kb_sources?workspace_id=${eq(ws)}&status=eq.ready&or=(agent_id.eq.${agentId},agent_id.is.null)&select=id,kind,title,url&order=created_at.asc&limit=200`)
        .catch(() => [] as Src[]);
    if (!sources.length) return { sources, text: "", truncated: false };
    const rank: Record<string, number> = { faq: 0, text: 1, file: 2, website: 3 };
    const ordered = [...sources].sort((a, b) => (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9));
    let used = 0;
    let truncated = false;
    const parts: string[] = [];
    // source by source, so a large website can never crowd out the FAQs
    for (const s of ordered) {
        const body: string[] = [];
        for (let from = 0; from < 5_000 && !truncated; from += 500) {
            const page = await db
                .get<Chunk[]>(`voice_kb_chunks?workspace_id=${eq(ws)}&source_id=${eq(s.id)}&select=source_id,title,url,content&order=id.asc&limit=500&offset=${from}`)
                .catch(() => [] as Chunk[]);
            for (const c of page) {
                const piece = (c.title && c.title !== s.title ? `[${c.title}] ` : "") + c.content.trim();
                if (used + piece.length > budget) {
                    truncated = true;
                    break;
                }
                used += piece.length;
                body.push(piece);
            }
            if (page.length < 500) break;
        }
        if (body.length) parts.push(`## ${s.kind.toUpperCase()}: ${s.url || s.title}\n${body.join("\n\n")}`);
        if (truncated) break;
    }
    return { sources, text: parts.join("\n\n"), truncated };
}
