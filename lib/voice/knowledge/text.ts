/** Knowledge-base text helpers (server): HTML → text and chunking for uploaded documents and pasted text (website crawling: lib/voice/engine/knowledge-crawler.ts). */

export type Chunk = { title: string; url: string | null; content: string };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', mdash: "—", ndash: "–", hellip: "…" };

export function htmlToText(html: string): { title: string; text: string } {
    const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").trim();
    const body = html
        .replace(/<(script|style|noscript|svg|iframe|template)[\s\S]*?<\/\1>/gi, " ")
        .replace(/<(nav|footer|header|form)[\s\S]*?<\/\1>/gi, " ")
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<\/(p|div|section|article|li|h[1-6]|tr|br|ul|ol|table)>/gi, "\n")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<[^>]+>/g, " ")
        .replace(/&(#?\w+);/g, (m, e) => ENTITIES[e] ?? (e.startsWith("#") ? String.fromCharCode(Number(e.slice(1)) || 32) : m));
    const text = body
        .split("\n")
        .map((l) => l.replace(/\s+/g, " ").trim())
        .filter((l) => l.length > 1)
        .join("\n");
    return { title: title.replace(/\s+/g, " ").slice(0, 200), text };
}

/** ~1000-character chunks on paragraph boundaries (good for full-text search + short answers). */
export function chunkText(text: string, title: string, url: string | null, size = 1000): Chunk[] {
    const paras = text.replace(/\r/g, "").split(/\n{1,}/).map((p) => p.trim()).filter(Boolean);
    const out: Chunk[] = [];
    let cur = "";
    for (const p of paras) {
        if (p.length > size) {
            if (cur) out.push({ title, url, content: cur }), (cur = "");
            for (let i = 0; i < p.length; i += size) out.push({ title, url, content: p.slice(i, i + size) });
            continue;
        }
        if ((cur + "\n" + p).length > size && cur) {
            out.push({ title, url, content: cur });
            cur = p;
        } else cur = cur ? `${cur}\n${p}` : p;
    }
    if (cur) out.push({ title, url, content: cur });
    return out.filter((c) => c.content.length >= 20).slice(0, 1500);
}
