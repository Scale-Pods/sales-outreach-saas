/**
 * A company's tier decides how many accounts its e-mail domain may have (Free/Basic 3, Growth 5,
 * Enterprise 10). It is the best plan any of its workspaces is on, including plans set from the
 * developer portal. The database also updates it on Razorpay events, but it can't see developer
 * plans or their expiry, so the app refreshes it before every admission check (server only).
 */
import { db, eq } from "@/lib/supabase/admin";
import { planFor } from "./plan";
import { TIERS, type Tier } from "./plan-limits";
import { isDomainExempt } from "./domain-restrictions";

export async function syncCompanyTier(domain: string): Promise<void> {
    if (!domain || isDomainExempt(domain)) return;
    const accounts = await db.get<{ id: string }[]>(`accounts?company_domain=${eq(domain)}&select=id&limit=100`);
    if (!accounts.length) return;
    const workspaces = await db.get<{ id: string }[]>(`workspaces?owner_id=in.(${accounts.map((a) => a.id).join(",")})&select=id&limit=100`);
    const tiers = await Promise.all(workspaces.map(async (w) => (await planFor(w.id)).tier));
    const best = tiers.reduce<Tier>((a, b) => (TIERS.indexOf(b) > TIERS.indexOf(a) ? b : a), "free");
    await db.update(`company_domains?domain=${eq(domain)}&is_exempt=is.false&tier=neq.${best}`, { tier: best });
}

/** Same, for the company that owns a workspace. Never throws: a plan change must not fail because of this. */
export async function syncCompanyTierOfWorkspace(workspaceId: string): Promise<void> {
    try {
        const owner = (await db.get<{ owner_id: string | null }[]>(`workspaces?id=${eq(workspaceId)}&select=owner_id`))[0]?.owner_id;
        if (!owner) return;
        const domain = (await db.get<{ company_domain: string | null }[]>(`accounts?id=${eq(owner)}&select=company_domain`))[0]?.company_domain;
        if (domain) await syncCompanyTier(domain);
    } catch (e) {
        console.error("[domain-tier]", (e as Error).message);
    }
}
