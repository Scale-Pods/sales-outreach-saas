const hostOf = (value: string) => {
    try {
        return new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`).host;
    } catch {
        return "";
    }
};

/** True unless a browser says this request was sent by a page on another address. */
export function sameOrigin(req: Request): boolean {
    const site = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
    if (site && site !== "same-origin" && site !== "none") return false;
    const origin = req.headers.get("origin")?.trim();
    if (!origin) return true; // servers and scripts send none; browsers do on a change
    if (!/^https?:\/\//i.test(origin)) return false;
    const own = [
        req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host"),
        process.env.NEXT_PUBLIC_APP_URL,
        process.env.APP_PUBLIC_URL,
        process.env.VERCEL_PROJECT_PRODUCTION_URL,
        process.env.VERCEL_URL,
        "sales.scalepods.tech",
    ];
    return own.some((value) => !!value && hostOf(value.trim()) === hostOf(origin));
}

const GUARDED = /^\/api\/(whatsapp|outreach|admin)(\/|$)/;
const VOICE = /^\/api\/admin\/(voice|maqsam-rates|dialnexa-rates)(\/|$)/;

/** A change to the WhatsApp, Outreach or portal APIs that didn't come from the app's own pages. */
export function refusedCrossSite(req: Request): boolean {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method || "GET")) return false;
    const path = new URL(req.url, "http://app").pathname;
    return GUARDED.test(path) && !VOICE.test(path) && !sameOrigin(req);
}
