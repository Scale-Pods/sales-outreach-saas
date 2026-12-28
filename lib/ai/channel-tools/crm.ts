/** What the sidebar assistant can read in the leads and the Sales CRM, and the deal change it can propose. */
import { z } from 'zod';
import { db, eq } from '@/lib/supabase/admin';
import { getWorkspaceEntitlements } from '@/lib/email/billing/quotas';
import { CRM_DEAL_STAGES, STAGE_LABELS, type CrmDealStage } from '@/lib/email/crm-pipeline';
import { findPerson } from '@/lib/outreach/person';
import { restStore } from '@/lib/outreach/store';
import { leadSearchFilter } from '@/lib/crm/server';
import { contactLabel, crmContactHref } from '@/lib/crm/shared';
import { proposal, refuse, staged } from './card';

export const hasSalesCrm = async (workspaceId: string) => Boolean((await getWorkspaceEntitlements(workspaceId)).features.sales_crm);
export const NO_CRM = 'The Sales CRM is part of the Growth and Enterprise plans.';

type Lead = { id: string; email: string | null; first_name: string | null; last_name: string | null; company: string | null; phone_e164: string | null };
const LEAD_COLS = 'id,email,first_name,last_name,company,phone_e164';
export type Deal = { id: string; lead_id: string | null; title: string; stage: CrmDealStage };

const inList = (ids: string[]) => `in.(${ids.map(encodeURIComponent).join(',')})`;

async function searchLeads(workspaceId: string, search: string, limit: number): Promise<Lead[]> {
  const filter = search ? leadSearchFilter(search) : '';
  return db.get<Lead[]>(`leads?workspace_id=${eq(workspaceId)}${filter ? `&or=(${encodeURIComponent(filter)})` : ''}&select=${LEAD_COLS}&order=created_at.desc&limit=${limit}`);
}

/** One person's deals, across their email-only and phone-only records (the CRM's own rule). */
export async function dealsOfLead(workspaceId: string, leadId: string): Promise<Deal[]> {
  const person = await findPerson(restStore, workspaceId, { leadId });
  const phones = person.phones.filter((p) => !person.sharedPhones.includes(p));
  const found = new Map<string, Deal>();
  const lookups: [string, string[]][] = [
    ['lead_id', person.ownLeadIds],
    ['contact_email', person.emails],
    ['contact_phone', phones],
  ];
  for (const [column, values] of lookups) {
    if (!values.length) continue;
    const rows = await restStore
      .select<Deal>('crm_deals', 'id,lead_id,title,stage', [['workspace_id', 'eq', workspaceId], [column, 'in', values]], { limit: 50 })
      // deals carry no phone number until the CRM's script has run
      .catch((e) => {
        if (column === 'contact_phone') return [] as Deal[];
        throw e;
      });
    for (const d of rows) found.set(d.id, d);
  }
  return [...found.values()];
}

export async function findPeople(workspaceId: string, args: { query?: unknown; limit?: unknown }) {
  const query = String(args.query ?? '').trim();
  const limit = Math.min(25, Math.max(1, Number(args.limit) || 10));
  const leads = await searchLeads(workspaceId, query, limit);
  const deals = leads.length && (await hasSalesCrm(workspaceId))
    ? await db.get<Deal[]>(`crm_deals?workspace_id=${eq(workspaceId)}&lead_id=${inList(leads.map((l) => l.id))}&select=id,lead_id,title,stage&limit=100`)
    : [];
  return {
    ok: true,
    data: {
      shown: leads.length,
      people: leads.map((l) => ({
        lead_id: l.id,
        name: contactLabel(l),
        company: l.company,
        has_email: Boolean(l.email),
        has_whatsapp_number: Boolean(l.phone_e164),
        deals: deals.filter((d) => d.lead_id === l.id).map((d) => ({ deal_id: d.id, stage: STAGE_LABELS[d.stage] ?? d.stage })),
      })),
    },
    sources: [{ type: 'workspace_data' as const, title: 'Leads', url: '/dashboard/leads' }],
  };
}

export async function listLeadLists(workspaceId: string) {
  const lists = await db.get<{ id: string; name: string }[]>(`lead_lists?workspace_id=${eq(workspaceId)}&select=id,name&order=created_at.desc&limit=30`);
  const counts = await Promise.all(lists.map((l) => db.count(`lead_list_members?list_id=${eq(l.id)}&select=lead_id`)));
  return { ok: true, data: { lists: lists.map((l, i) => ({ id: l.id, name: l.name, leads: counts[i] })) } };
}

export const StageArgs = z.object({
  lead_id: z.string().uuid().optional(),
  person: z.string().trim().max(200).optional(),
  deal_id: z.string().uuid().optional(),
  stage: z.enum(CRM_DEAL_STAGES),
});

export async function proposeDealStage(workspaceId: string, rawArgs: unknown) {
  const args = StageArgs.safeParse(rawArgs);
  if (!args.success) return refuse(`Say who, and which stage: ${CRM_DEAL_STAGES.join(', ')}.`);
  if (!(await hasSalesCrm(workspaceId))) return refuse(NO_CRM);
  const { lead_id, person, deal_id, stage } = args.data;
  if (!lead_id && !person) return refuse('Say who it is: a name, company, email or phone number.');

  const leads = lead_id
    ? await db.get<Lead[]>(`leads?workspace_id=${eq(workspaceId)}&id=${eq(lead_id)}&select=${LEAD_COLS}&limit=1`)
    : await searchLeads(workspaceId, person!, 6);
  if (!leads.length) return refuse(`Nobody in your leads matches "${person ?? lead_id}".`);
  if (leads.length > 1) {
    return refuse('More than one person matches. Ask which one, then call again with their lead_id.', {
      people: leads.map((l) => ({ lead_id: l.id, name: contactLabel(l), company: l.company })),
    });
  }
  const lead = leads[0];
  const deals = await dealsOfLead(workspaceId, lead.id);
  const picked = deal_id ? deals.find((d) => d.id === deal_id) : deals.length === 1 ? deals[0] : null;
  if (deal_id && !picked) return refuse('That deal is not this person’s.');
  if (!picked && deals.length > 1) {
    return refuse('This person has more than one deal. Ask which one, then call again with its deal_id.', {
      deals: deals.map((d) => ({ deal_id: d.id, title: d.title, stage: STAGE_LABELS[d.stage] ?? d.stage })),
    });
  }
  const name = contactLabel(lead);
  if (picked?.stage === stage) return refuse(`${name}'s deal is already at ${STAGE_LABELS[stage]}.`);

  return staged(
    proposal({
      channel: 'crm',
      action_name: 'set_deal_stage',
      title: picked ? `Move ${name} to ${STAGE_LABELS[stage]}` : `New deal for ${name}: ${STAGE_LABELS[stage]}`,
      entity_id: lead.id,
      payload: {
        lead_id: lead.id,
        deal_id: picked?.id ?? null,
        stage,
        card: {
          facts: [
            { label: 'Person', value: [name, lead.company].filter(Boolean).join(', ') },
            { label: 'Deal', value: picked ? picked.title : 'They have no deal yet, so one is created' },
            { label: 'Stage', value: picked ? `${STAGE_LABELS[picked.stage] ?? picked.stage} → ${STAGE_LABELS[stage]}` : STAGE_LABELS[stage] },
          ],
          note: 'Updates the Sales CRM. No message is sent.',
          result_route: crmContactHref(lead.id),
          result_label: 'Open in CRM',
        },
      },
    }),
  );
}
