/**
 * Server side of the one CRM: finding people by name or number, saying which channel a deal came from,
 * and reading one person's WhatsApp messages next to their email. Only reads.
 */
import { shownPhone } from '@/lib/leads/shown-phone';
import { fetchAllRows, queryInChunks } from '@/lib/email/chunked-supabase';
import { orIlikeContains, quotePostgrestValue } from '@/lib/email/postgrest-filter';
import { findPerson, type Person, type PersonRef } from '@/lib/outreach/person';
import { clientStore } from '@/lib/outreach/store';
import { readableBody } from '@/lib/whatsapp/chat';
import { templateTexts } from '@/lib/whatsapp/template-texts';
import { dealChannel, phoneDigits, type DealChannel } from './shared';

/** The PostgREST `or` that finds leads by name, company, email or part of a phone number. */
export function leadSearchFilter(search: string): string {
  const term = search.trim();
  const digits = phoneDigits(term);
  const parts = [orIlikeContains(['email', 'first_name', 'last_name', 'company', 'phone'], term)];
  if (digits) parts.push(orIlikeContains(['phone_e164'], digits));
  const [first, ...rest] = term.split(/\s+/);
  if (!digits && rest.length) {
    parts.push(`and(${orIlikeContains(['first_name'], first)},${orIlikeContains(['last_name'], rest.join(' '))})`);
  }
  return parts.filter(Boolean).join(',');
}

export async function matchingLeadIds(admin: any, workspaceId: string, search: string): Promise<string[]> {
  const { data } = await admin.from('leads').select('id').eq('workspace_id', workspaceId).or(leadSearchFilter(search)).limit(200);
  return (data || []).map((l: any) => l.id);
}

export type DealFacts = { contact_phone: string | null; channel: DealChannel | null };

/** Each deal with the number to reach its person on and the channel it came from. */
export async function withDealFacts<T extends Record<string, any>>(admin: any, workspaceId: string, deals: T[]): Promise<(T & DealFacts)[]> {
  const uniq = (xs: any[]) => [...new Set(xs.filter(Boolean))] as string[];
  const [leads, enrolments] = await Promise.all([
    queryInChunks(uniq(deals.map((d) => d.lead_id)), async (ids) => {
      const { data } = await admin.from('leads').select('id, phone, phone_e164').eq('workspace_id', workspaceId).in('id', ids);
      return (data || []) as any[];
    }),
    queryInChunks(uniq(deals.map((d) => d.campaign_lead_id)), async (ids) => {
      const { data } = await admin.from('campaign_leads').select('id, campaigns ( * )').eq('workspace_id', workspaceId).in('id', ids);
      return (data || []) as any[];
    }),
  ]);
  const leadById = new Map(leads.map((l) => [l.id, l]));
  const campaignByEnrolment = new Map(
    enrolments.map((e) => [e.id, Array.isArray(e.campaigns) ? e.campaigns[0] : e.campaigns])
  );
  return deals.map((d) => {
    const lead = d.lead_id ? leadById.get(d.lead_id) : null;
    return {
      ...d,
      contact_phone: shownPhone(d.contact_phone) ?? shownPhone(lead?.phone_e164) ?? shownPhone(lead?.phone),
      channel: dealChannel(d, campaignByEnrolment.get(d.campaign_lead_id)),
    };
  });
}

/** One person across their email-only and phone-only records, by the rule the stop checks use. */
export async function contactPerson(admin: any, workspaceId: string, ref: PersonRef): Promise<Person> {
  return findPerson(clientStore(admin), workspaceId, ref);
}

/** Numbers that are this person's alone. An office number shared by several people would mix their chats. */
export const ownPhones = (p: Person) => p.phones.filter((n) => !p.sharedPhones.includes(n));

export type CrmWhatsAppMessage = {
  id: string;
  direction: 'inbound' | 'outbound';
  contact: string;
  body: string;
  status: string;
  sent_at: string;
};

export async function whatsappMessages(admin: any, workspaceId: string, person: Person, limit = 60): Promise<CrmWhatsAppMessage[]> {
  const ors: string[] = [];
  const phones = ownPhones(person);
  if (phones.length) ors.push(`contact.in.(${phones.map(quotePostgrestValue).join(',')})`);
  if (person.ownLeadIds.length) ors.push(`lead_id.in.(${person.ownLeadIds.join(',')})`);
  if (!ors.length) return [];
  const { data, error } = await admin
    .from('channel_messages')
    .select('id, direction, contact, body, status, sent_at')
    .eq('workspace_id', workspaceId)
    .eq('channel', 'whatsapp')
    .or(ors.join(','))
    .order('sent_at', { ascending: false })
    .limit(limit);
  if (error) return []; // a workspace without the WhatsApp tables has no messages
  const rows = (data || []) as any[];
  const texts = await templateTexts(workspaceId, rows.map((r) => r.body)).catch(() => new Map<string, string>());
  return rows.map((r) => ({ ...r, body: readableBody(r.body, texts) ?? '' }));
}

export { fetchAllRows };
