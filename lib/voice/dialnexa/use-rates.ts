"use client";

import { useEffect, useState } from "react";
import { DEFAULT_DIALNEXA_RATES, type DialnexaRates } from "./rates-shared";

let shared: Promise<DialnexaRates> | null = null;

/** The Dialnexa rates the ScalePods team set in the developer portal (the built-in ones until they load). */
export function useDialnexaRates(): DialnexaRates {
    const [rates, setRates] = useState<DialnexaRates>(DEFAULT_DIALNEXA_RATES);
    useEffect(() => {
        shared ??= fetch("/api/voice/dialnexa/rates", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => (j?.rates ?? DEFAULT_DIALNEXA_RATES) as DialnexaRates)
            .catch(() => DEFAULT_DIALNEXA_RATES);
        let on = true;
        shared.then((r) => on && setRates(r));
        // fresh again on the next visit to a page
        const t = setTimeout(() => (shared = null), 30_000);
        return () => {
            on = false;
            clearTimeout(t);
        };
    }, []);
    return rates;
}
