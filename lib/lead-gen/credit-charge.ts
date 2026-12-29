/**
 * Lead generation on the central credit pool.
 * A lead is charged by the provider that revealed it, only when it comes back with a real email
 * (and/or phone) that the workspace did not already have. Masked previews cost nothing.
 * Phones cost more because providers bill them at a higher provider-credit rate
 * (PROVIDER_PRICING phoneCostPerLead / emailCostPerLead).
 */
import crypto from 'node:crypto';
import { creditsPerLead } from '@/lib/credits/pricing';
import { chargeWorkspaceCredits, isOutOfCredits } from '@/lib/credits/charge';
import { EMAIL_INCLUDED_WITH_PHONE, PROVIDER_PRICING } from './pricing';
import type { NormalizedLead } from './types';

type ChargeableProvider = 'hunter' | 'pdl' | 'apollo' | 'prospeo' | 'forager';
const CHARGEABLE: ChargeableProvider[] = ['hunter', 'pdl', 'apollo', 'prospeo', 'forager'];
const EMAIL = /^[^\s@*]+@[^\s@*]+\.[^\s@*]+$/;

function providerOf(lead: Partial<NormalizedLead>): ChargeableProvider | null {
  const p = String(lead.enriched_by || lead.source_provider || '').toLowerCase();
  return (CHARGEABLE as string[]).includes(p) ? (p as ChargeableProvider) : null;
}

export function hasRealEmail(lead: Partial<NormalizedLead> | null | undefined): boolean {
  if (!lead || lead.is_obfuscated_contact) return false;
  return EMAIL.test(String(lead.email || '').trim());
}

export function hasRealPhone(lead: Partial<NormalizedLead> | null | undefined): boolean {
  if (!lead || lead.is_obfuscated_contact) return false;
  const digits = String(lead.phone || '').replace(/\D/g, '');
  return digits.length >= 7 && !String(lead.phone || '').includes('*');
}

/** Phone reveal costs this many times an email reveal for the provider (at least 1). */
export function phoneMultiplier(provider: ChargeableProvider): number {
  const p = PROVIDER_PRICING[provider];
  const email = Number(p?.emailCostPerLead || 0);
  const phone = Number(p?.phoneCostPerLead || 0);
  if (!email || !phone) return 1;
  return Math.max(1, phone / email);
}

/** Credits for what this lead revealed beyond what `before` already had. */
export function leadRevealCredits(after: Partial<NormalizedLead>, before?: Partial<NormalizedLead> | null): number {
  const provider = providerOf(after);
  if (!provider) return 0;
  const per = creditsPerLead(provider);
  const newEmail = !after.already_owned && hasRealEmail(after) && !hasRealEmail(before);
  const newPhone = hasRealPhone(after) && !hasRealPhone(before);
  let credits = 0;
  // Prospeo and PDL return the email with the phone at the phone price, so the email isn't charged on top.
  if (newEmail && !(newPhone && EMAIL_INCLUDED_WITH_PHONE.has(provider))) credits += per;
  if (newPhone) credits += per * phoneMultiplier(provider);
  return Math.round(credits * 100) / 100;
}

/** Highest per-lead price among providers, for a pre-flight estimate. */
export function maxCreditsPerLead(providers: string[] | undefined, wantPhone: boolean): number {
  const list = (providers?.length ? providers : CHARGEABLE).filter((p): p is ChargeableProvider =>
    (CHARGEABLE as string[]).includes(p)
  );
  if (!list.length) return 0;
  return Math.max(
    ...list.map((p) => {
      if (!wantPhone) return creditsPerLead(p);
      const phone = phoneMultiplier(p);
      return creditsPerLead(p) * (EMAIL_INCLUDED_WITH_PHONE.has(p) ? phone : 1 + phone);
    })
  );
}

export interface LeadGenChargeSummary {
  credits: number;
  charged: number;
  leads: number;
  insufficient: boolean;
}

/**
 * Charges for revealed leads. The work is already done, so a short balance takes what is left
 * (allow_partial). `befores` is matched by index to `afters` when given.
 */
export async function chargeLeadGenCredits(params: {
  workspaceId: string;
  userId?: string | null;
  feature: 'leads.search' | 'leads.enrich';
  afters: Partial<NormalizedLead>[];
  befores?: Array<Partial<NormalizedLead> | null | undefined>;
  jobKey?: string | null;
}): Promise<LeadGenChargeSummary> {
  let credits = 0;
  let leads = 0;
  params.afters.forEach((lead, i) => {
    const c = leadRevealCredits(lead, params.befores?.[i]);
    if (c > 0) {
      credits += c;
      leads++;
    }
  });
  credits = Math.round(credits * 100) / 100;
  if (credits <= 0) return { credits: 0, charged: 0, leads: 0, insufficient: false };
  const res = await chargeWorkspaceCredits({
    workspaceId: params.workspaceId,
    userId: params.userId,
    feature: params.feature,
    credits,
    idempotencyKey: `${params.feature}:${params.jobKey || crypto.randomUUID()}`,
    allowPartial: true,
  });
  return { credits, charged: res.charged, leads, insufficient: res.insufficient };
}

/** Pre-flight: true when the workspace is known to have no credits left. */
export async function leadGenOutOfCredits(workspaceId: string): Promise<boolean> {
  return isOutOfCredits(workspaceId);
}
