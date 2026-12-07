import { HttpError, handle, requireSession, requireWorkspace } from "@/lib/platform/api";
import { storedCredential, twilio } from "@/lib/voice/vapi/server";
import { listVoiceNumbers, saveNumber } from "@/lib/voice/twilio/records";

/**
 * Twilio helper for the voice setup flow. Credentials travel in the request body and are
 * only used for this request.
 *  - verify : check SID/token, return account status (trial / full) + owned voice numbers
 *  - countries : countries + number types this account can buy
 *  - search    : available voice numbers for a country / type (Local, Mobile, TollFree)
 *  - buy       : purchase one number (charges the tenant's Twilio balance); AddressSid / BundleSid for regulated countries
 */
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
