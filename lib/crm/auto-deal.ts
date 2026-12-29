/**
 * A reply that says "interested" (or a meeting is booked), on either channel, opens a deal for that person
 * or moves their open one forward.
 *
 * Nothing here runs until 20270124_shared_crm.sql has: without it no deal is created or moved. The
 * workspace can switch creating off; a deal that already exists still moves forward. Runs only when a
 * reply comes in or a teammate marks one, never when a screen is opened.
 */
import { createHash } from 'crypto';
import { findPerson } from '@/lib/outreach/person';
import { isNotSetUp, type Store } from '@/lib/outreach/store';
import { dealTitle, type DealChannel } from './shared';

export type ReplyStage = 'interested' | 'meeting_booked';
export const isReplyStage = (s: unknown): s is ReplyStage => s === 'interested' || s === 'meeting_booked';

/** A reply only ever moves a deal forward from these stages, and never past a meeting booked. */
const BEHIND: Record<ReplyStage, string[]> = { interested: ['lead'], meeting_booked: ['lead', 'interested'] };
const CHANNEL_WORD: Record<DealChannel, string> = { email: 'an email', whatsapp: 'a WhatsApp' };

export async function crmSettings(store: Store, workspaceId: string): Promise<{ ready: boolean; autoDeals: boolean }> {
  try {
    const [row] = await store.select<{ crm_auto_deals?: boolean | null }>('workspaces', 'crm_auto_deals', [['id', 'eq', workspaceId]], { limit: 1 });
    return { ready: true, autoDeals: row?.crm_auto_deals !== false };
  } catch (e) {
    if (isNotSetUp(e, 'crm_auto_deals')) return { ready: false, autoDeals: false };
    throw e;
  }
}

/** The same id every time, so two replies arriving together can't make two deals. */
export function stableId(...parts: string[]): string {
  const h = createHash('sha256').update(parts.join('|')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export type ReplyDealInput = {
  workspaceId: string;
  channel: DealChannel;
  /** what the reply says; anything but interested or meeting booked does nothing */
  status: string | null | undefined;
  leadId?: string | null;
  email?: string | null;
  phone?: string | null;
  campaignLeadId?: string | null;
  threadKey?: string | null;
};

export type ReplyDealResult = { created: string | null; moved: string[] };

type Lead = { id: string; email: string | null; first_name: string | null; last_name: string | null; company: string | null; phone_e164: string | null };

export async function applyReplyToDeals(
  store: Store,
  input: ReplyDealInput,
  hasCrm: (workspaceId: string) => Promise<boolean>
): Promise<ReplyDealResult> {
  const nothing: ReplyDealResult = { created: null, moved: [] };
  const { workspaceId: ws, status } = input;
  if (!isReplyStage(status)) return nothing;
  const settings = await crmSettings(store, ws);
  if (!settings.ready || !(await hasCrm(ws))) return nothing;

  const person = await findPerson(store, ws, { leadId: input.leadId, email: input.email, phone: input.phone });
  // an office number several people share doesn't say whose deal it is
  const phones = person.phones.filter((p) => !person.sharedPhones.includes(p));
  const found = new Map<string, { id: string; stage: string }>();
  const lookups: [string, string[]][] = [
    ['lead_id', person.ownLeadIds],
    ['contact_email', person.emails],
    ['contact_phone', phones],
  ];
  for (const [column, values] of lookups) {
    if (!values.length) continue;
    const rows = await store.select<{ id: string; stage: string }>('crm_deals', 'id,stage', [['workspace_id', 'eq', ws], [column, 'in', values]], { limit: 100 });
    for (const r of rows) found.set(r.id, r);
  }

  const note = (dealId: string, type: string, summary: string, id?: string) =>
    store.insert(
      'crm_activities',
      [{ ...(id ? { id } : {}), workspace_id: ws, deal_id: dealId, activity_type: type, summary }],
      id ? 'id' : undefined
    );

  if (found.size) {
    const moved: string[] = [];
    for (const deal of found.values()) {
      if (!BEHIND[status].includes(deal.stage)) continue;
      const done = await store.update('crm_deals', { stage: status, updated_at: new Date().toISOString() }, [
        ['id', 'eq', deal.id],
        ['workspace_id', 'eq', ws],
        ['stage', 'eq', deal.stage],
      ]);
      if (!done.length) continue;
      moved.push(deal.id);
      await note(deal.id, 'stage_change', `Moved stage from "${deal.stage}" to "${status}" after ${CHANNEL_WORD[input.channel]} reply`);
    }
    return { created: null, moved };
  }

  if (!settings.autoDeals) return nothing;
  const leadId = input.leadId || person.ownLeadIds[0];
  if (!leadId) return nothing; // someone who isn't in your leads
  const [lead] = await store.select<Lead>('leads', 'id,email,first_name,last_name,company,phone_e164', [['workspace_id', 'eq', ws], ['id', 'eq', leadId]], { limit: 1 });
  if (!lead) return nothing;
  const [enrolment] = input.campaignLeadId
    ? await store.select<{ assigned_to_user_id?: string | null }>('campaign_leads', 'assigned_to_user_id', [['workspace_id', 'eq', ws], ['id', 'eq', input.campaignLeadId]], { limit: 1 })
    : [];

  const id = stableId('crm-auto-deal', ws, [...person.ownLeadIds].sort()[0] ?? leadId);
  const contactName = [lead.first_name, lead.last_name].filter(Boolean).join(' ').trim();
  await store.insert(
    'crm_deals',
    [
      {
        id,
        workspace_id: ws,
        lead_id: lead.id,
        campaign_lead_id: input.campaignLeadId ?? null,
        thread_key: input.threadKey ?? null,
        title: dealTitle(lead),
        company: lead.company || null,
        contact_name: contactName || null,
        contact_email: lead.email?.toLowerCase() || person.emails[0] || null,
        contact_phone: lead.phone_e164 || phones[0] || null,
        source_channel: input.channel,
        stage: status,
        value_cents: 0,
        owner_user_id: enrolment?.assigned_to_user_id ?? null,
      },
    ],
    'id'
  );
  await note(id, 'deal_created', `Created from ${CHANNEL_WORD[input.channel]} reply`, stableId('crm-auto-deal-created', id));
  return { created: id, moved: [] };
}

async function planHasCrm(workspaceId: string): Promise<boolean> {
  const { getWorkspaceEntitlements } = await import('@/lib/email/billing/quotas');
  return Boolean((await getWorkspaceEntitlements(workspaceId)).features.sales_crm);
}

/** For the places a reply comes in: the deal is a follow-on, so a failure here never stops the reply. */
export async function dealFromReply(store: Store, input: ReplyDealInput, hasCrm = planHasCrm): Promise<ReplyDealResult | null> {
  try {
    return await applyReplyToDeals(store, input, hasCrm);
  } catch (e) {
    console.error('[crm] deal from reply:', (e as Error)?.message);
    return null;
  }
}
