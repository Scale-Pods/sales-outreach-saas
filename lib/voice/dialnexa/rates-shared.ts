/** Dialnexa's rates in rupees (client + server safe). Dialnexa has no pricing API, so the ScalePods team keeps them in the developer portal. */
export type DialnexaRates = {
    /** monthly rent of one phone number, rupees: the fallback for a country that has no rent of its own */
    numberRentInr: number;
    /** monthly rent per country (ISO code → rupees), e.g. IN 300, US 150 */
    rentByCountry: Record<string, number>;
    /** one minute of calling (agent, voice and telephony), rupees */
    perMinuteInr: number;
    source: string;
    updatedAt: string;
};

/** What Dialnexa's billing plan charges today; used until the team saves something in the developer portal. */
export const DEFAULT_DIALNEXA_RATES: DialnexaRates = { numberRentInr: 300, rentByCountry: { IN: 300, US: 150 }, perMinuteInr: 5.3, source: "Dialnexa billing plan (built in)", updatedAt: "2026-12-22T00:00:00.000Z" };

/** The rent of a number in this country: its own figure, else the fallback. */
export const rentFor = (r: DialnexaRates, iso: string) => r.rentByCountry?.[iso.toUpperCase()] ?? r.numberRentInr;

export const inrRate = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
