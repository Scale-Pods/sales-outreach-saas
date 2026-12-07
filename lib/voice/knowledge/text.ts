/** Knowledge-base text helpers (server): HTML → text, chunking, and a fallback crawler. */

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

/** In-app crawler, used only when the n8n crawl webhook can't be reached. Same-site links, breadth-first. */
export async function crawlSite(start: string, maxPages: number): Promise<{ chunks: Chunk[]; pages: number }> {
    const root = new URL(start);
    const queue = [root.href.split("#")[0]];
    const seen = new Set(queue);
    const chunks: Chunk[] = [];
    let pages = 0;
    while (queue.length && pages < maxPages) {
        const url = queue.shift()!;
        let html = "";
        try {
            const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; ScalePodsBot/1.0)" }, signal: AbortSignal.timeout(12_000), redirect: "follow" });
            if (!res.ok || !(res.headers.get("content-type") || "").includes("text/html")) continue;
            html = (await res.text()).slice(0, 2_000_000);
        } catch {
            continue;
        }
        pages++;
        const { title, text } = htmlToText(html);
        chunks.push(...chunkText(text, title || url, url));
        for (const m of html.matchAll(/href=["']([^"'#]+)["']/gi)) {
            try {
                const u = new URL(m[1], url);
                u.hash = "";
                if (u.host !== root.host || !/^https?:$/.test(u.protocol)) continue;
                if (/\.(png|jpe?g|gif|svg|webp|pdf|zip|mp4|mp3|css|js|ico|xml)$/i.test(u.pathname)) continue;
                if (!seen.has(u.href) && seen.size < 200) {
                    seen.add(u.href);
                    queue.push(u.href);
                }
            } catch {
                /* bad link */
            }
        }
    }
    return { chunks, pages };
}
