/** True unless a browser says this request was sent by a page on another address. */
export function sameOrigin(req: Request): boolean {
    const origin = req.headers.get("origin");
    if (!origin) return true; // servers and scripts send none; browsers always do on a POST
    const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host") || "";
    try {
        return new URL(origin).host === host;
    } catch {
        return false;
    }
}
