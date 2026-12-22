/**
 * Dialnexa's rate card (number rent and a minute of calling, in rupees). Dialnexa has no pricing API for
 * other apps, so the ScalePods team sets the two figures in the developer portal; they are kept in
 * platform_settings and every customer screen reads them. The plan's current figures are built in.
 */
import { HttpError } from "@/lib/platform/api";
import { SupabaseError, db } from "@/lib/supabase/admin";
import { DEFAULT_DIALNEXA_RATES, type DialnexaRates } from "./rates-shared";

export * from "./rates-shared";

const KEY = "dialnexa.rates";
let cached: { at: number; rates: DialnexaRates } | null = null;

const valid = (v: any): v is DialnexaRates => v && Number(v.numberRentInr) > 0 && Number(v.perMinuteInr) > 0;

export async function getDialnexaRates(): Promise<DialnexaRates> {
    if (cached && Date.now() - cached.at < 60_000) return cached.rates;
    const rows = await db.get<{ value: DialnexaRates }[]>(`platform_settings?key=eq.${KEY}&select=value`).catch(() => []);
    const v = rows[0]?.value;
    const rates = valid(v) ? { ...v, numberRentInr: Number(v.numberRentInr), perMinuteInr: Number(v.perMinuteInr), rentByCountry: v.rentByCountry && typeof v.rentByCountry === "object" ? v.rentByCountry : DEFAULT_DIALNEXA_RATES.rentByCountry } : DEFAULT_DIALNEXA_RATES;
    cached = { at: Date.now(), rates };
    return rates;
}

export async function saveDialnexaRates(input: { numberRentInr?: unknown; perMinuteInr?: unknown; rentByCountry?: unknown; source?: unknown }, by: string) {
    const numberRentInr = Math.round(Number(input.numberRentInr) * 100) / 100;
    const perMinuteInr = Math.round(Number(input.perMinuteInr) * 100) / 100;
    if (!(numberRentInr > 0 && numberRentInr <= 100_000)) throw new HttpError(400, "The number rent must be a rupee amount above 0.");
    if (!(perMinuteInr > 0 && perMinuteInr <= 1_000)) throw new HttpError(400, "The per-minute rate must be a rupee amount above 0 and at most 1,000.");
    const rentByCountry: Record<string, number> = {};
    for (const [k, v] of Object.entries((input.rentByCountry && typeof input.rentByCountry === "object" ? input.rentByCountry : {}) as Record<string, unknown>)) {
        const iso = k.trim().toUpperCase();
        const n = Math.round(Number(v) * 100) / 100;
        if (!/^[A-Z]{2}$/.test(iso)) throw new HttpError(400, `"${k}" is not a country code. Use two letters such as IN or US.`);
        if (!(n > 0 && n <= 100_000)) throw new HttpError(400, `The rent for ${iso} must be a rupee amount above 0.`);
        rentByCountry[iso] = n;
    }
    const value: DialnexaRates = { numberRentInr, rentByCountry, perMinuteInr, source: String(input.source || "Set in the developer portal").slice(0, 120), updatedAt: new Date().toISOString() };
    try {
        await db.insert("platform_settings", { key: KEY, value, updated_by: by, updated_at: value.updatedAt }, { upsert: "key" });
    } catch (e) {
        if (e instanceof SupabaseError && /platform_settings|schema cache|does not exist/i.test(e.message)) throw new HttpError(503, "Run supabase/migrations/shared/20261221_platform_settings.sql in the Supabase SQL editor first.");
        throw e;
    }
    cached = null;
    return value;
}

export async function resetDialnexaRates() {
    await db.remove(`platform_settings?key=eq.${KEY}`).catch(() => undefined);
    cached = null;
}
