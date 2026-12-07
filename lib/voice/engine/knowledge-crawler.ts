import { db, eq } from "@/lib/supabase/admin";
import { ENGINE_TIMING } from "./config";
import { mapLimit, sleep } from "./shared";

/**
 * Website crawler for the knowledge base (was the crawl half of the n8n "Voice Knowledge Base"
 * workflow). The start page is fetched, its same-site links collected (shortest paths first, up
 * to the page limit chosen in the app), every page cleaned to text, split into ~1000-character
 * chunks and saved with voice_kb_ingest (workspace + agent scoped, full-text indexed).
 */

const UA = "Mozilla/5.0 (compatible; ScalePodsBot/1.0; +https://scalepods.ai)";
type Parsed = { protocol: string; host: string; path: string; search: string };
type Chunk = { title: string; url: string | null; content: string };

function normPath(p: string) {
    const out: string[] = [];
    for (const seg of p.split("/")) {
        if (seg === "..") out.pop();
        else if (seg !== ".") out.push(seg);
    }
    let r = out.join("/");
    if (!r.startsWith("/")) r = "/" + r;
    return r;
}
function parse(abs: string): Parsed | null {
    const m = /^(https?:)\/\/([^/?#]+)([^?#]*)(\?[^#]*)?/i.exec(String(abs).trim());
    if (!m) return null;
    return { protocol: m[1].toLowerCase(), host: m[2].toLowerCase(), path: normPath(m[3] || "/"), search: m[4] || "" };
}
function resolve(href: string, base: Parsed): Parsed | null {
    href = href.trim().replace(/&amp;/g, "&");
    if (/^https?:\/\//i.test(href)) return parse(href);
    if (href.startsWith("//")) return parse(base.protocol + href);
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return null; // mailto:, tel:, javascript:
    const origin = base.protocol + "//" + base.host;
    if (href.startsWith("/")) return parse(origin + href);
    if (href.startsWith("?")) return parse(origin + base.path + href);
    const dir = base.path.slice(0, base.path.lastIndexOf("/") + 1);
    return parse(origin + dir + href);
}
const str = (u: Parsed) => u.protocol + "//" + u.host + u.path + u.search;

/** Same-site links on the start page (deduped, files and admin pages skipped, shortest first). */
export function collectLinks(startUrl: string, html: string, maxPages: number): string[] {
    const root = parse(startUrl);
    if (!root) throw new Error(`Not a valid website address: ${startUrl}`);
    const max = Math.max(1, Math.min(50, Number(maxPages) || 10));
    const rootHref = str(root);
    const seen = new Set([rootHref]);
    const links: string[] = [];
    const re = /href=["']([^"'#]+)["']/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) && links.length < 400) {
        const u = resolve(m[1], root);
        if (!u || u.host !== root.host) continue;
        if (/\.(png|jpe?g|gif|svg|webp|pdf|zip|mp4|mp3|css|js|ico|xml|json|woff2?)$/i.test(u.path)) continue;
        if (/\/(wp-json|feed|cart|checkout|login|signin|account|tag|author|_next|cdn-cgi)\b/i.test(u.path)) continue;
        const href = str(u);
        if (seen.has(href)) continue;
        seen.add(href);
        links.push(href);
    }
    links.sort((a, b) => a.split("/").length - b.split("/").length || a.length - b.length);
    return [rootHref, ...links].slice(0, max);
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', mdash: "-", ndash: "-" };
function toText(html: string) {
    const title = ((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || "").replace(/\s+/g, " ").trim();
    const body = html
        .replace(/<(script|style|noscript|svg|iframe|template)[\s\S]*?<\/\1>/gi, " ")
        .replace(/<(nav|footer|header|form)[\s\S]*?<\/\1>/gi, " ")
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<\/(p|div|section|article|li|h[1-6]|tr|ul|ol|table)>/gi, "\n")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<[^>]+>/g, " ")
        .replace(/&(#?\w+);/g, (x, e: string) => ENT[e] || (e[0] === "#" ? String.fromCharCode(Number(e.slice(1)) || 32) : x));
    const text = body
        .split("\n")
        .map((l) => l.replace(/\s+/g, " ").trim())
        .filter((l) => l.length > 1)
        .join("\n");
    return { title, text };
}
function chunk(text: string, title: string, url: string | null): Chunk[] {
    const out: string[] = [];
    let cur = "";
    for (const p of text.split("\n")) {
        if (p.length > 1000) {
            if (cur) {
                out.push(cur);
                cur = "";
            }
            for (let i = 0; i < p.length; i += 1000) out.push(p.slice(i, i + 1000));
            continue;
        }
        if (cur && (cur + "\n" + p).length > 1000) {
            out.push(cur);
            cur = p;
        } else cur = cur ? cur + "\n" + p : p;
    }
    if (cur) out.push(cur);
    return out.filter((c) => c.length >= 20).map((content) => ({ title, url, content }));
}

async function fetchHtml(url: string): Promise<string> {
    try {
        const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15_000), redirect: "follow" });
        return (await r.text()).slice(0, 3_000_000);
    } catch {
        return "";
    }
}

/** Fetches the start page + its same-site links and turns them into chunks (no database). */
export async function crawlSite(url: string, maxPages: number): Promise<{ chunks: Chunk[]; pages: number }> {
    const start = await fetchHtml(url);
    const urls = collectLinks(url, start, maxPages);
    // 4 pages at a time with a short pause between batches (polite to the customer's site)
    const pages: { url: string; html: string }[] = [];
    for (let i = 0; i < urls.length; i += ENGINE_TIMING.crawlConcurrency) {
        const batch = urls.slice(i, i + ENGINE_TIMING.crawlConcurrency);
        pages.push(...(await mapLimit(batch, batch.length, async (u) => ({ url: u, html: await fetchHtml(u) }))));
        if (i + ENGINE_TIMING.crawlConcurrency < urls.length) await sleep(800);
    }
    const chunks: Chunk[] = [];
    const seenText = new Set<string>();
    let ok = 0;
    for (const p of pages) {
        if (!/<(html|body|p|div)/i.test(p.html)) continue;
        const { title, text } = toText(p.html);
        if (text.length < 40) continue;
        ok++;
        for (const c of chunk(text, title || p.url, p.url)) {
            if (seenText.has(c.content)) continue; // menus repeated on every page
            seenText.add(c.content);
            chunks.push(c);
        }
    }
    return { chunks: chunks.slice(0, 1500), pages: ok };
}

/** Crawls one website source end to end. Never throws: a failure is saved on the source. */
export async function crawlKnowledgeSource(sourceId: string): Promise<{ pages: number; chunks: number }> {
    try {
        const src = await db.rpc<{ source_id: string; url: string; max_pages: number } | null>("voice_kb_crawl_start", { p_source_id: sourceId });
        if (!src?.source_id || !src.url) return { pages: 0, chunks: 0 };
        const { chunks, pages } = await crawlSite(src.url, src.max_pages);
        await db.rpc("voice_kb_ingest", {
            p_source_id: sourceId,
            p_chunks: chunks,
            p_pages: pages,
            p_error: pages ? null : "Could not read any page of this website (blocked, empty or not HTML).",
        });
        return { pages, chunks: chunks.length };
    } catch (e) {
        await db.update(`voice_kb_sources?id=${eq(sourceId)}`, { status: "error", error: String((e as Error).message).slice(0, 300) }).catch(() => undefined);
        return { pages: 0, chunks: 0 };
    }
}
