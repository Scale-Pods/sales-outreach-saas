import { HttpError, handle, requireSession, requireWorkspace } from "@/lib/platform/api";
import { storedCredential, twilio, vapi } from "@/lib/voice/vapi/server";
import { assertCanAddNumber } from "@/lib/platform/plan";
import { listVoiceNumbers, saveNumber } from "@/lib/voice/twilio/records";
import { numberUsage, releaseNumber } from "@/lib/voice/twilio/release";

/**
 * Twilio helper for the voice setup flow. Credentials travel in the request body and are
 * only used for this request.
 *  - verify : check SID/token, return account status (trial / full) + owned voice numbers
 *  - countries : countries + number types this account can buy
 *  - search    : available voice numbers for a country / type (Local, Mobile, TollFree)
 *  - buy       : purchase one number (charges the tenant's Twilio balance); AddressSid / BundleSid for regulated countries
 *  - usage     : where one owned number is in use (live campaigns, agents, Vapi)
 *  - release   : give a number back to Twilio; needs its last 4 digits, refused while a live campaign uses it
 *  - geo       : which countries this account may call (Twilio Voice Geo Permissions), for the given ISO codes
 *  - geo-set   : turn calling to one country on / off (regular numbers only; premium and toll-fraud ranges stay off),
 *                so users don't have to open Twilio Console → Voice → Geo permissions
 */
const ISO = /^[A-Z]{2}$/;

/** Twilio Voice Dialing Permissions API (voice.twilio.com, not the 2010 REST API). */
async function dialing<T = any>(sid: string, token: string, path: string, form?: Record<string, string>): Promise<T> {
    if (!/^AC[0-9a-f]{32}$/i.test(sid) || !token) throw new HttpError(400, "Connect Twilio first.");
    const res = await fetch(`https://voice.twilio.com/v1/DialingPermissions${path}`, {
        method: form ? "POST" : "GET",
        headers: {
            Authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64"),
            ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        },
        body: form ? new URLSearchParams(form).toString() : undefined,
        signal: AbortSignal.timeout(20_000),
        cache: "no-store",
    }).catch(() => {
        throw new HttpError(502, "Could not reach Twilio.");
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        if (res.status === 401) throw new HttpError(400, "Twilio rejected the Account SID / Auth Token.");
        if (res.status === 403) throw new HttpError(403, "Your Twilio account can't change calling countries by API. Open Twilio Console → Voice → Settings → Geo permissions.");
        throw new HttpError(400, `Twilio: ${data?.message || `HTTP ${res.status}`}`);
    }
    return data as T;
}

export const POST = handle(async (req) => {
    await requireSession();
    const body = await req.json().catch(() => ({}));
    const { action, accountSid, authToken, areaCode, phoneNumber } = body;
    const extra = body as Record<string, string>;
    let sid = String(accountSid || "").trim();
    let token = String(authToken || "").trim();
    const workspaceId = (await requireWorkspace()).workspaceId;
    if (!sid || !token) {
        // fall back to the Twilio keys saved for the workspace
        const saved = await storedCredential(workspaceId, "twilio");
        sid = sid || saved?.accountSid || "";
        token = token || saved?.authToken || "";
    }

    if (action === "verify") {
        // the account's numbers are also copied to Supabase (twilio_phone_numbers)
        const [account, numbers] = await Promise.all([twilio<any>(sid, token, ".json"), listVoiceNumbers(workspaceId, sid, token)]);
        return {
            ok: true,
            friendlyName: account.friendly_name,
            type: account.type, // "Trial" | "Full"
            status: account.status,
            numbers,
        };
    }

    if (action === "capacity") {
        // Twilio has no API for its limits; this is what is happening on the account right now
        const count = async (status: string) => (await twilio<{ calls?: unknown[] }>(sid, token, `/Calls.json?Status=${status}&PageSize=200`)).calls?.length ?? 0;
        const [inProgress, ringing, queued] = await Promise.all([count("in-progress"), count("ringing"), count("queued")]);
        return { inProgress, ringing, queued };
    }

    if (action === "usage") {
        const { number, inVapi, activeCampaigns, agents } = await numberUsage(workspaceId, sid, token, String(extra.numberSid || ""));
        return { number, inVapi, activeCampaigns, agents };
    }

    if (action === "release") return releaseNumber(workspaceId, sid, token, String(extra.numberSid || ""), String(extra.confirm || ""));

    if (action === "geo") {
        const codes = String(extra.countries || "IN,US,GB,AE,CA,AU")
            .toUpperCase()
            .split(",")
            .map((c) => c.trim())
            .filter((c) => ISO.test(c))
            .slice(0, 20);
        const countries = await Promise.all(
            codes.map(async (code) => {
                try {
                    const c = await dialing<any>(sid, token, `/Countries/${code}`);
                    return { code, name: String(c.name || code), enabled: !!c.low_risk_numbers_enabled };
                } catch (e) {
                    return { code, name: code, enabled: null, error: (e as Error).message.slice(0, 160) };
                }
            }),
        );
        return { countries };
    }

    if (action === "geo-set") {
        const code = String(extra.country || "").toUpperCase();
        if (!ISO.test(code)) throw new HttpError(400, "Pick a country.");
        const enabled = String(extra.enabled) === "true";
        await dialing(sid, token, "/BulkCountryUpdates", {
            UpdateRequest: JSON.stringify([{ iso_code: code, low_risk_numbers_enabled: enabled, high_risk_special_numbers_enabled: false, high_risk_tollfraud_numbers_enabled: false }]),
        });
        const c = await dialing<any>(sid, token, `/Countries/${code}`).catch(() => null);
        return { ok: true, code, enabled: c ? !!c.low_risk_numbers_enabled : enabled };
    }

    // countries where this Twilio account can buy numbers, with the number types each one offers
    if (action === "countries") {
        const r = await twilio<any>(sid, token, "/AvailablePhoneNumbers.json");
        return {
            countries: (r.countries ?? [])
                .map((c: any) => ({
                    code: c.country_code as string,
                    name: c.country as string,
                    types: Object.keys(c.subresource_uris ?? {}).map((k) => (k === "toll_free" ? "TollFree" : k === "mobile" ? "Mobile" : k === "local" ? "Local" : null)).filter(Boolean),
                }))
                .sort((x: any, y: any) => x.name.localeCompare(y.name)),
        };
    }

    if (action === "search") {
        const country = String(extra.country || "US").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2) || "US";
        const type = ["Local", "Mobile", "TollFree"].includes(String(extra.type)) ? String(extra.type) : "Local";
        const ac = String(areaCode || "").replace(/\D/g, "").slice(0, 6);
        const contains = String(extra.contains || "").replace(/[^\d*]/g, "").slice(0, 10);
        const res = await twilio<any>(sid, token, `/AvailablePhoneNumbers/${country}/${type}.json`, {
            query: { VoiceEnabled: "true", PageSize: "30", ...(ac && country === "US" ? { AreaCode: ac } : {}), ...(contains || (ac && country !== "US") ? { Contains: contains || ac } : {}) },
        });
        return {
            numbers: (res.available_phone_numbers ?? []).map((n: any) => ({
                number: n.phone_number,
                friendlyName: n.friendly_name,
                locality: [n.locality, n.region, n.iso_country].filter(Boolean).join(", "),
                addressRequired: !!n.address_requirements && n.address_requirements !== "none",
                addressRequirement: n.address_requirements ?? "none", // none | any | local | foreign
                beta: !!n.beta,
            })),
        };
    }

    if (action === "buy") {
        const e164 = String(phoneNumber || "").replace(/[^\d+]/g, "");
        if (!/^\+\d{6,15}$/.test(e164)) throw new HttpError(400, "Pick a number from the search results");
        const form: Record<string, string> = { PhoneNumber: e164, FriendlyName: "ScalePods voice agent" };
        const addressSid = String(extra.addressSid || "").trim();
        const bundleSid = String(extra.bundleSid || "").trim();
        if (addressSid) form.AddressSid = addressSid;
        if (bundleSid) form.BundleSid = bundleSid;
        // checked before Twilio charges for a number the plan could not use
        const vapiKey = (await storedCredential(workspaceId, "vapi"))?.apiKey;
        const connected = vapiKey ? (await vapi<any[]>(vapiKey, "/phone-number", { query: { limit: 100 } })).length : 0;
        await assertCanAddNumber(workspaceId, connected);
        try {
            const bought = await twilio<any>(sid, token, "/IncomingPhoneNumbers.json", { method: "POST", form });
            await saveNumber(workspaceId, {
                sid: bought.sid,
                number: bought.phone_number,
                friendlyName: bought.friendly_name,
                country: String(extra.country || "").toUpperCase().slice(0, 2) || null,
                type: String(extra.type || "") || null,
                addressSid: addressSid || null,
                bundleSid: bundleSid || null,
                purchased: true,
            });
            return { sid: bought.sid, number: bought.phone_number };
        } catch (e) {
            const msg = (e as Error).message || "";
            if (/address|bundle|regulat|21631|21649|21615/i.test(msg)) {
                throw new HttpError(400, `This country needs your business address or a regulatory bundle before Twilio sells the number. In Twilio open Phone Numbers → Regulatory Compliance, create it (approval can take 1–3 days), then paste its SID here and buy again. Twilio said: ${msg.replace(/^Twilio:\s*/, "")}`);
            }
            throw e;
        }
    }

    throw new HttpError(400, "Unknown action");
});
