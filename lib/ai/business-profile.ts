/**
 * The one business profile (AI copilot, "Your business"), used by email and WhatsApp.
 *
 * Nothing is copied: it is the company name, offer, tone and booking link email already keeps in
 * workspace_ai_settings, plus the description from workspace_ai_memory. WhatsApp reads it only after
 * the team saves the page with "Use on WhatsApp too" on (setting "ai.business_profile"), and only
 * where its own field is empty. Pure rules here, so they can be tested.
 */
import { DEFAULT_AI_SETTINGS } from '@/lib/email/ai-settings-defaults';
import type { AiConfig } from '@/lib/saas/channels';

export const BUSINESS_PROFILE_KEY = 'ai.business_profile';
export const COPILOT_PATH = '/dashboard/copilot';
export type BusinessSharing = { whatsapp: boolean | null };

export type BusinessProfile = {
  companyName: string;
  offer: string;
  tone: string;
  bookingLink: string;
  description: string;
};

const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);

export function businessProfileFrom(settings: Record<string, any> | null | undefined, memory?: Record<string, any> | null): BusinessProfile {
  const tone = text(settings?.tone_guidelines, 1000);
  const link = text(settings?.booking_link, 500);
  return {
    companyName: text(settings?.company_name, 120),
    offer: text(settings?.offer_summary, 2000),
    // the tone every workspace starts with is not something they wrote
    tone: tone === DEFAULT_AI_SETTINGS.tone_guidelines ? '' : tone,
    bookingLink: /^https:\/\//i.test(link) && !isExampleLink(link) ? link : '',
    description: text(memory?.business_description, 2000),
  };
}

/** The example links the settings screens show are not real ones. */
export function isExampleLink(link: string): boolean {
  return /^https:\/\/cal\.com\/(your-team|your-name|example)\b/i.test(link);
}

export function profileAsText(p: BusinessProfile): string {
  return [p.description, p.offer ? `What we offer: ${p.offer}` : ''].filter(Boolean).join('\n\n');
}

type Setup = { config: AiConfig; kb: { companyBrief: string }; company: string };

/**
 * WhatsApp's settings with the gaps filled from the business profile. A value saved on WhatsApp always
 * wins. `ownTone` says whether the tone in `config` was chosen for WhatsApp (not just the starting one).
 * With no profile (sharing off) only an emptied tone is put back to the starting one.
 */
export function withBusinessProfile<T extends Setup>(setup: T, profile: BusinessProfile | null | undefined, ownTone: boolean, startingTone: string): T {
  const own = ownTone ? String(setup.config.tone || '').trim() : '';
  if (!profile) {
    return { ...setup, config: { ...setup.config, tone: String(setup.config.tone || '').trim() || startingTone } };
  }
  const link = String(setup.config.bookingLink || '').trim();
  return {
    ...setup,
    company: profile.companyName || setup.company,
    config: {
      ...setup.config,
      tone: own || profile.tone || startingTone,
      bookingLink: link && !isExampleLink(link) ? link : profile.bookingLink || link,
    },
    kb: { ...setup.kb, companyBrief: String(setup.kb.companyBrief || '').trim() || profileAsText(profile) },
  };
}

/** A few lines for the sidebar assistant, so copy for either channel starts from the same facts. */
export function profileForAssistant(p: BusinessProfile, memory?: Record<string, any> | null): string {
  const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => text(x, 200)).filter(Boolean).slice(0, 8) : []);
  const icps = list(memory?.icps);
  const proof = list(memory?.case_studies);
  const lines = [
    p.companyName ? `Company: ${p.companyName}` : '',
    p.description ? `About: ${p.description}` : '',
    p.offer ? `Offer: ${p.offer}` : '',
    p.tone ? `Tone: ${p.tone}` : '',
    p.bookingLink ? `Booking link: ${p.bookingLink}` : '',
    memory?.guidance_rules ? `Copywriting rules (for new copy only): ${text(memory.guidance_rules, 1500)}` : '',
    icps.length ? `Ideal customers: ${icps.join('; ')}` : '',
    proof.length ? `Proof: ${proof.join('; ')}` : '',
  ].filter(Boolean);
  return lines.join('\n');
}
