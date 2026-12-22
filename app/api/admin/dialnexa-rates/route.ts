import { handle } from "@/lib/platform/api";
import { requirePlatformAdmin } from "@/lib/admin/server";
import { getDialnexaRates, resetDialnexaRates, saveDialnexaRates } from "@/lib/voice/dialnexa/rates";

/**
 * Developer portal: the Dialnexa rates customers see and their cost estimates use.
 *   GET → the current rates · PUT { numberRentInr, rentByCountry, perMinuteInr, source? } → save · DELETE → back to the built-in rates
 */
export const GET = handle(async () => {
    await requirePlatformAdmin();
    return { rates: await getDialnexaRates() };
});

export const PUT = handle(async (req) => {
    const admin = await requirePlatformAdmin();
    const b = (await req.json().catch(() => ({}))) as { numberRentInr?: unknown; perMinuteInr?: unknown; rentByCountry?: unknown; source?: unknown };
    return { ok: true, rates: await saveDialnexaRates(b, admin.email) };
});

export const DELETE = handle(async () => {
    await requirePlatformAdmin();
    await resetDialnexaRates();
    return { ok: true };
});
