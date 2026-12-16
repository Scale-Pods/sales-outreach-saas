/** Server side of first-party analytics: who is sending, and what is allowed in. */
import { UUID } from "@/lib/platform/api";
import { isPlatformAdmin, payload } from "@/lib/admin/server";

/** Only requests made by this site's own pages. */
export function sameOrigin(req: Request) {
    const origin = req.headers.get("origin");
    if (!origin) return req.headers.get("sec-fetch-site") === "same-origin";
    const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
    try {
        return new URL(origin).host === host;
    } catch {
        return false;
    }
}

const hits = new Map<string, { n: number; until: number }>();

/** Per-address limit held in memory only (the address is never stored). */
export function overLimit(req: Request, max = 90) {
    const ip = (req.headers.get("x-forwarded-for") || "local").split(",")[0].trim();
    const now = Date.now();
    if (hits.size > 5000) hits.clear();
    const h = hits.get(ip);
    if (!h || h.until < now) {
        hits.set(ip, { n: 1, until: now + 60_000 });
        return false;
    }
    return ++h.n > max;
}

/** The signed-in person, if any. `developer` = a platform admin, whose own use is never counted. */
export async function visitorIdentity() {
    const p = await payload();
    const uuid = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v : null);
    return {
        userId: uuid(p?.userId),
        workspaceId: uuid(p?.workspaceId),
        developer: isPlatformAdmin(String(p?.email || "")),
    };
}
