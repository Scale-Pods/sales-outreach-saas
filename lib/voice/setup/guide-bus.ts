"use client";

import { useEffect, useState } from "react";
import { usePersistentState } from "@/lib/saas/store";

/**
 * Links the setup guide to the pages it points at: the guide publishes its current step id, pages
 * (e.g. Agent studio → Setup) open the matching card. Shared confirmations ("I've created my Vapi
 * account", "card + auto-recharge added"…) are workspace settings in Supabase, so the guide and the
 * page tick together.
 */
let current: string | null = null;
const EVT = "sp:guide-step";

export function setGuideStep(id: string | null) {
    if (current === id) return;
    current = id;
    window.dispatchEvent(new CustomEvent(EVT, { detail: id }));
}

/** A page tells the guide the customer just did what the step asked ("Open the sheet", "Add leads from the sheet"…), so it moves on by itself. */
export const guideDid = (stepId: string) => window.dispatchEvent(new CustomEvent("sp:guide-did", { detail: stepId }));

/** The customer undid what a step needed ("Choose another file"), so the guide goes back from step `from` to step `to`. */
export const guideUndid = (from: string, to: string) => window.dispatchEvent(new CustomEvent("sp:guide-undid", { detail: { from, to } }));

export function useGuideStep() {
    const [id, setId] = useState<string | null>(current);
    useEffect(() => {
        const on = (e: Event) => setId((e as CustomEvent).detail ?? null);
        window.addEventListener(EVT, on);
        setId(current);
        return () => window.removeEventListener(EVT, on);
    }, []);
    return id;
}

export type SetupFlags = {
    accountCreated: boolean;
    billingConfirmed: boolean;
    twilioCreated: boolean;
    twilioBillingConfirmed: boolean;
    testCallPlaced: boolean;
    leadsTemplateDownloaded: boolean;
    leadsFilled: boolean;
    /** the customer chose "Option B: Google Sheet" for adding leads, so the Excel step is hidden (and the other way round) */
    leadsViaSheet: boolean;
    /** Maqsam: support enabled the SIP trunk. Dialnexa: account created / number bought. */
    maqsamEnabled: boolean;
    dialnexaCreated: boolean;
    dialnexaNumber: boolean;
    /** Dialnexa has no API to read KYC, so the customer confirms it once Dialnexa has approved it. */
    dialnexaKyc: boolean;
};
export const DEFAULT_FLAGS: SetupFlags = { accountCreated: false, billingConfirmed: false, twilioCreated: false, twilioBillingConfirmed: false, testCallPlaced: false, leadsTemplateDownloaded: false, leadsFilled: false, leadsViaSheet: false, maqsamEnabled: false, dialnexaCreated: false, dialnexaNumber: false, dialnexaKyc: false };

/** Setup confirmations the user ticks (things no API can tell us), stored for the workspace. */
export function useSetupFlags() {
    return usePersistentState<SetupFlags>("voice.setup", DEFAULT_FLAGS);
}
