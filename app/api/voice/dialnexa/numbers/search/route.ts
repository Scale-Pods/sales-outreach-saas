import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { rentFor } from "@/lib/voice/dialnexa/rates-shared";
import { getDialnexaRates } from "@/lib/voice/dialnexa/rates";
import { dialnexaCountries, dialnexaCountriesProbe, dialnexaProviders, requireDialnexaKey, searchDialnexaNumbers, type NumberSearchType } from "@/lib/voice/dialnexa/server";

const TYPES: NumberSearchType[] = ["any", "local", "tollfree", "mobile"];

/**
 * No country → the countries Dialnexa sells numbers in.
 * With ?country=IN&type=mobile&region=Mumbai → numbers available to buy.
 */
export const GET = handle(async (req) => {
    const s = await requireRealWorkspace();
    const key = await requireDialnexaKey(s.workspaceId);
    const url = new URL(req.url);
    const country = (url.searchParams.get("country") ?? "").toUpperCase();
    if (!country) {
        // the monthly rent is the plan rate the ScalePods team keeps up to date (Dialnexa's price list is only a reference)
        const rates = await getDialnexaRates();
        const countries = (await dialnexaCountries(key)).map((c) => ({ ...c, rental: String(rentFor(rates, c.iso)) }));
        // an empty list says which fields Dialnexa sent, so the cause can be read off the screen
        const providers = await dialnexaProviders(key).catch(() => []);
        return countries.length ? { countries, providers } : { countries, providers, probe: await dialnexaCountriesProbe(key) };
    }
    if (!/^[A-Z]{2}$/.test(country)) throw new HttpError(400, "Pick a country.");
    const type = (url.searchParams.get("type") ?? "any") as NumberSearchType;
    if (!TYPES.includes(type)) throw new HttpError(400, "Pick any type, local, mobile or toll-free.");
    const region = (url.searchParams.get("region") ?? "").trim().slice(0, 60);
    const found = await searchDialnexaNumbers(key, { country, type, region: region || undefined });
    // a type this country does not sell: look in every type instead of showing an empty list
    if (!found.numbers.length && type !== "any") {
        const any = await searchDialnexaNumbers(key, { country, type: "any", region: region || undefined }).catch(() => null);
        if (any?.numbers.length) return { ...any, message: `No ${type === "tollfree" ? "toll-free" : type} numbers matched, so these are the other types available.` };
    }
    return found;
});
