import { shownPhone } from '../leads/shown-phone';

/**
 * What the one Sales CRM needs on both channels. No server or browser code, so the routes, the screens
 * and the tests share it.
 */
export type DealChannel = 'email' | 'whatsapp';
export const DEAL_CHANNELS: DealChannel[] = ['email', 'whatsapp'];
export const CHANNEL_LABEL: Record<DealChannel, string> = { email: 'Email', whatsapp: 'WhatsApp' };

export const CRM_PATH = '/dashboard/crm';
/** What a campaign's CRM status becomes when its deal moves to a stage. */
export const CAMPAIGN_STATUS_OF_STAGE: Record<string, string> = {
  lead: 'lead',
  interested: 'interested',
  meeting_booked: 'meeting_booked',
  meeting_completed: 'meeting_completed',
  proposal_sent: 'interested',
  won: 'won',
  lost: 'lost',
};
export const CRM_SCRIPT = 'supabase/migrations/shared/20270124_shared_crm.sql';

/**
 * Which channel a deal came from: what it was saved with, else its campaign, else an email thread.
 * Null when nothing says (a deal added by hand).
 */
/** The channel a campaign sends on. */
export function campaignChannel(campaign?: { channel?: string | null; voice_enabled?: boolean | null } | null): 'email' | 'whatsapp' | 'voice' {
  if (campaign?.voice_enabled) return 'voice';
  return campaign?.channel === 'whatsapp' ? 'whatsapp' : 'email';
}

export function dealChannel(
  deal: { source_channel?: string | null; thread_key?: string | null },
  campaign?: { channel?: string | null; voice_enabled?: boolean | null } | null
): DealChannel | null {
  if (deal.source_channel === 'email' || deal.source_channel === 'whatsapp') return deal.source_channel;
  if (campaign && !campaign.voice_enabled) return campaign.channel === 'whatsapp' ? 'whatsapp' : 'email';
  return deal.thread_key ? 'email' : null;
}

/** The digits of a search that looks like a phone number (spaces, +, - and brackets allowed), else null. */
export function phoneDigits(search: string | null | undefined): string | null {
  const s = String(search || '').trim();
  if (!s || !/^[\d\s()+.\-]+$/.test(s)) return null;
  const digits = s.replace(/\D/g, '').replace(/^00/, '');
  return digits.length >= 4 ? digits : null;
}

const onlyDigits = (v: unknown) => String(v ?? '').replace(/\D/g, '');

export type SearchableContact = {
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  contact_name?: string | null;
  company?: string | null;
  phone?: string | null;
  phone_e164?: string | null;
  contact_phone?: string | null;
};

/** Search by name, company, email or any part of a phone number. */
export function matchesContact(c: SearchableContact, search: string, extra: (string | null | undefined)[] = []): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  const full = [c.first_name, c.last_name].filter(Boolean).join(' ');
  const words = [c.email, c.first_name, c.last_name, full, c.contact_name, c.company, ...extra];
  if (words.some((w) => String(w || '').toLowerCase().includes(q))) return true;
  const digits = phoneDigits(q);
  return Boolean(digits) && [c.phone, c.phone_e164, c.contact_phone].some((p) => onlyDigits(p).includes(digits!));
}

/** A person's name, else what we can reach them on. Never "null" for a lead with a phone and no email. */
export function contactLabel(c: SearchableContact): string {
  const name = [c.first_name, c.last_name].filter(Boolean).join(' ').trim() || String(c.contact_name || '').trim();
  return name || c.email || shownPhone(c.phone_e164) || shownPhone(c.contact_phone) || shownPhone(c.phone) || 'Contact';
}

export function dealTitle(c: SearchableContact): string {
  const name = [c.first_name, c.last_name].filter(Boolean).join(' ').trim() || String(c.contact_name || '').trim();
  const company = String(c.company || '').trim();
  const title = company ? `${company}${name ? ` — ${name}` : ''}` : contactLabel(c);
  return title.slice(0, 180);
}

export const whatsappChatHref = (phone: string) => `/dashboard/whatsapp/messages?contact=${encodeURIComponent(phone)}`;
export const emailThreadHref = (threadKey: string) => `/dashboard/email?tab=unibox&thread=${encodeURIComponent(threadKey)}`;
export const crmContactHref = (leadId: string) => `${CRM_PATH}?lead=${encodeURIComponent(leadId)}`;
