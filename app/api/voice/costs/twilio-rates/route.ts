import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { storedCredential } from "@/lib/voice/vapi/server";

/**
 * Twilio's own outbound price per minute for a destination country, read from Twilio's Pricing API with the
 * workspace's connected Twilio account (so it is the rate that account is charged). No country → the list of countries.
 */
export const GET = handle(async (req) => {
    const s = await requireRealWorkspace();
    const c = await storedCredential(s.workspaceId, "twilio");
    if (!c?.accountSid || !c?.authToken) throw new HttpError(400, "Connect Twilio first (Agent studio → Setup) to see its exact call prices.");
    const auth = { Authorization: "Basic " + Buffer.from(`${c.accountSid}:${c.authToken}`).toString("base64") };
    const get = async (path: string) => {
        const r = await fetch(`https://pricing.twilio.com/v1${path}`, { headers: auth, signal: AbortSignal.timeout(20_000), cache: "no-store" }).catch(() => {
            throw new HttpError(502, "Could not reach Twilio.");
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new HttpError(r.status === 401 ? 400 : 502, r.status === 401 ? "Twilio rejected the saved Account SID / Auth Token." : `Twilio: ${j.message || r.status}`);
        return j as any;
    };

    const country = (new URL(req.url).searchParams.get("country") || "").toUpperCase();
    if (!country) {
        const j = await get("/Voice/Countries?PageSize=300");
        return { countries: (j.countries ?? []).map((x: any) => ({ code: x.iso_country, name: x.country })).sort((a: any, b: any) => a.name.localeCompare(b.name)) };
    }
    if (!/^[A-Z]{2}$/.test(country)) throw new HttpError(400, "Pick a country.");
    const j = await get(`/Voice/Countries/${country}`);
    const rows = new Map<string, number>();
    for (const p of j.outbound_prefix_prices ?? []) {
        const price = Number(p.current_price ?? p.base_price);
        if (!Number.isFinite(price)) continue;
        const name = String(p.friendly_name || "Other");
        rows.set(name, Math.min(rows.get(name) ?? Infinity, price));
    }
    const list = [...rows.entries()].map(([name, price]) => ({ name, price })).sort((a, b) => a.price - b.price);
    return { country: j.country, code: country, unit: j.price_unit || "USD", low: list[0]?.price ?? null, high: list.at(-1)?.price ?? null, items: list.slice(0, 40) };
});
