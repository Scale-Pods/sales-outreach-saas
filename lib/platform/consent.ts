import { TERMS_VERSION } from "@/lib/legal/company";
import { auth } from "@/lib/supabase/admin";

export type Consents = {
    terms_version?: string;
    terms_accepted_at?: string;
    method?: "signup-form" | "google";
    marketing?: boolean;
    marketing_changed_at?: string;
    /** The cookie notice answer, so a returning user is not asked again on another browser or device. */
    cookies?: { analytics: boolean; at: string };
};

export async function readConsents(userId: string): Promise<Consents> {
    const user = await auth.getUser(userId);
    return (user.app_metadata?.consents ?? {}) as Consents;
}

/** Kept in app_metadata, which only the server can write, so it works as a record of what was agreed. */
export async function saveConsents(userId: string, change: Consents) {
    const consents: Consents = { ...(await readConsents(userId)), ...change };
    if (change.marketing !== undefined) consents.marketing_changed_at = new Date().toISOString();
    await auth.updateUser(userId, { app_metadata: { consents } });
}

/** Keeps the cookie notice answer on the account. Best effort: the browser cookie still holds it. */
export async function saveCookieChoice(userId: string, analytics: boolean) {
    await saveConsents(userId, { cookies: { analytics, at: new Date().toISOString() } }).catch(() => undefined);
}

/** After sign-in: the answer already given in this browser is kept on the account. */
export async function rememberBrowserCookieChoice(userId: string, consentCookie: string | undefined) {
    const m = /^v2a([01])$/.exec(consentCookie || "");
    if (m) await saveCookieChoice(userId, m[1] === "1");
}

export const acceptedTerms = (method: "signup-form" | "google"): Consents => ({
    terms_version: TERMS_VERSION,
    terms_accepted_at: new Date().toISOString(),
    method,
});
