import { BLOCKED_REASON, isBlockedConsumerDomain, isDomainExempt, extractDomain } from "./domain-restrictions";
import { SupabaseError, db, supabaseConfigured } from "@/lib/supabase/admin";
import { syncCompanyTier } from "./domain-tier";

/** Server-side answer to "may this email sign up / sign in?", decided by the database. */
export type Admission = {
    allowed: boolean;
    domain: string;
    isExempt: boolean;
    isExhausted: boolean;
    tier: string;
    currentCount?: number;
    maxAccounts?: number;
    code: string;
    reason?: string;
};

type Row = { allowed: boolean; domain: string; is_exempt: boolean; is_exhausted: boolean; tier: string; current_count: number | null; max_accounts: number | null; code: string; reason: string | null };

/** `accountId` = an account that already exists (sign-in, email confirmation); omit for a new sign-up. */
export async function checkAdmission(email: string, accountId?: string): Promise<Admission> {
    const domain = extractDomain(email);
    const base = { domain, isExempt: isDomainExempt(domain), isExhausted: false };
    if (base.isExempt) return { ...base, allowed: true, tier: "enterprise", code: "OK" };
    const local: Admission = isBlockedConsumerDomain(domain)
        ? { ...base, allowed: false, tier: "free", code: "BLOCKED_CONSUMER", reason: BLOCKED_REASON }
        : { ...base, allowed: true, tier: "free", code: "OK" };
    if (!supabaseConfigured()) return local;
    // the limit follows the company's current plan; if this fails the stored tier still applies
    await syncCompanyTier(domain).catch((e) => console.error("[domain-tier]", (e as Error).message));
    try {
        const r = await db.rpc<Row>("check_domain_admissibility", { p_email: email, p_account_id: accountId ?? null });
        return {
            allowed: r.allowed,
            domain: r.domain,
            isExempt: r.is_exempt,
            isExhausted: r.is_exhausted,
            tier: r.tier,
            currentCount: r.current_count ?? undefined,
            maxAccounts: r.max_accounts ?? undefined,
            code: r.code,
            reason: r.reason ?? undefined,
        };
    } catch (e) {
        // Migration not applied yet: never lock existing users out, still refuse new webmail sign-ups.
        if (e instanceof SupabaseError && (e.code === "PGRST202" || e.status === 404)) return accountId ? { ...base, allowed: true, tier: "free", code: "OK" } : local;
        throw e;
    }
}
