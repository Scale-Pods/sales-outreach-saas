/**
 * Who may create an account. Shared by the browser (early feedback) and the server.
 * The database enforces the same rules (supabase/migrations/shared/20261210_company_domain_restrictions.sql):
 * keep the two lists identical.
 */
import { PLAN_LIMITS, type Tier } from "./plan-limits";

export type DomainTier = Tier;

/** Our own domain and its subdomains: no webmail block, no account cap, no free-tier lock. */
export const EXEMPT_DOMAINS = new Set(["scalepods.co"]);

export const BLOCKED_CONSUMER_DOMAINS = new Set([
    // public webmail
    "gmail.com", "googlemail.com",
    "outlook.com", "outlook.in", "hotmail.com", "hotmail.co.uk", "live.com", "live.in", "msn.com",
    "yahoo.com", "yahoo.in", "yahoo.co.in", "yahoo.co.uk", "ymail.com", "rocketmail.com",
    "icloud.com", "me.com", "mac.com",
    "proton.me", "protonmail.com", "pm.me",
    "zoho.com", "zohomail.com", "zohomail.in",
    "aol.com", "rediffmail.com", "rediff.com",
    "gmx.com", "gmx.net", "mail.com", "yandex.com", "yandex.ru", "tutanota.com", "fastmail.com",
    // disposable
    "tempmail.com", "temp-mail.org", "10minutemail.com", "guerrillamail.com", "sharklasers.com",
    "mailinator.com", "yopmail.com", "trashmail.com", "throwawaymail.com", "getnada.com",
    "maildrop.cc", "dispostable.com", "fakeinbox.com", "mohmal.com", "emailondeck.com",
]);

/** Accounts per company domain = the plan's users (lib/platform/plan-limits.ts). Keep get_domain_max_accounts() in SQL identical. */
export const DOMAIN_TIER_ACCOUNT_LIMITS: Record<DomainTier, number> = {
    free: PLAN_LIMITS.free.users,
    basic: PLAN_LIMITS.basic.users,
    growth: PLAN_LIMITS.growth.users,
    enterprise: PLAN_LIMITS.enterprise.users,
};

export function extractDomain(emailOrDomain: string): string {
    const v = String(emailOrDomain || "").trim().toLowerCase();
    return v.slice(v.lastIndexOf("@") + 1).replace(/\.+$/, "");
}

export function isDomainExempt(emailOrDomain: string): boolean {
    const d = extractDomain(emailOrDomain);
    return [...EXEMPT_DOMAINS].some((x) => d === x || d.endsWith(`.${x}`));
}

export function isBlockedConsumerDomain(emailOrDomain: string): boolean {
    return BLOCKED_CONSUMER_DOMAINS.has(extractDomain(emailOrDomain));
}

export function getMaxAccountsForTier(tier: string | null | undefined): number {
    return DOMAIN_TIER_ACCOUNT_LIMITS[tier as DomainTier] ?? DOMAIN_TIER_ACCOUNT_LIMITS.free;
}

export const BLOCKED_REASON = "Please use your work email. Personal and disposable addresses (Gmail, Outlook, Yahoo and so on) can't create an account.";

export function validateWorkEmail(email: string): { allowed: boolean; domain: string; isExempt: boolean; code?: "INVALID_EMAIL" | "BLOCKED_CONSUMER" | "OK"; reason?: string } {
    const domain = extractDomain(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim())) return { allowed: false, domain, isExempt: false, code: "INVALID_EMAIL", reason: "Enter a valid email address." };
    if (isDomainExempt(domain)) return { allowed: true, domain, isExempt: true, code: "OK" };
    if (isBlockedConsumerDomain(domain)) return { allowed: false, domain, isExempt: false, code: "BLOCKED_CONSUMER", reason: BLOCKED_REASON };
    return { allowed: true, domain, isExempt: false, code: "OK" };
}
