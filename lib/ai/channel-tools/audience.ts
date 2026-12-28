/**
 * "These leads": who a proposal is for, named by a lead list, a campaign, a search, ids or everyone.
 * The card keeps this description and it is read again on Approve. Only this workspace's leads.
 */
import { z } from 'zod';
import { db, eq } from '@/lib/supabase/admin';
import { pages } from '@/lib/supabase/pages';
import { leadSearchFilter } from '@/lib/crm/server';

export const AUDIENCE_LIMIT = 5000;

export const AudienceSpec = z.object({
  lead_list: z.string().trim().max(200).optional(),
  campaign: z.string().trim().max(200).optional(),
  search: z.string().trim().max(200).optional(),
  lead_ids: z.array(z.string().uuid()).max(500).optional(),
  all: z.boolean().optional(),
});
export type AudienceSpec = z.infer<typeof AudienceSpec>;

export type Audience = { ids: string[]; label: string; more: boolean; withEmail: number; withPhone: number };

/** The one row whose name (or id) is what was asked for, else a plain sentence about what to pick. */
export function pickByName<T extends { id: string; name: string | null }>(rows: T[], wanted: string, what: string): { row: T } | { error: string } {
  const w = wanted.trim().toLowerCase();
  const exact = rows.filter((r) => r.id === wanted || String(r.name ?? '').trim().toLowerCase() === w);
  if (exact.length === 1) return { row: exact[0] };
  const close = exact.length ? exact : rows.filter((r) => String(r.name ?? '').toLowerCase().includes(w));
  if (close.length === 1) return { row: close[0] };
  const names = (close.length ? close : rows).slice(0, 10).map((r) => `"${r.name}"`).join(', ');
  if (!rows.length) return { error: `There are no ${what}s yet.` };
  return { error: close.length ? `More than one ${what} matches "${wanted}": ${names}. Ask which one.` : `No ${what} is called "${wanted}". There are: ${names}.` };
}

const chunks = <T,>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const inList = (ids: string[]) => `in.(${ids.map(encodeURIComponent).join(',')})`;

export async function resolveAudience(workspaceId: string, raw: unknown): Promise<Audience | { error: string }> {
  const parsed = AudienceSpec.safeParse(raw ?? {});
  if (!parsed.success) return { error: 'Say who it is for: a lead list, a campaign, a search, or all leads.' };
  const spec = parsed.data;
  const given = [spec.lead_list, spec.campaign, spec.search, spec.lead_ids?.length, spec.all].filter(Boolean).length;
  if (given !== 1) return { error: 'Say who it is for, one way only: a lead list, a campaign, a search, lead ids, or all leads.' };
  const ws = eq(workspaceId);
  const max = AUDIENCE_LIMIT / 1000;
  let ids: string[] = [];
  let label = '';
  let more = false;

  if (spec.lead_ids?.length) {
    ids = spec.lead_ids;
    label = 'The picked leads';
  } else if (spec.lead_list) {
    const lists = await db.get<{ id: string; name: string }[]>(`lead_lists?workspace_id=${ws}&select=id,name&limit=500`);
    const found = pickByName(lists, spec.lead_list, 'lead list');
    if ('error' in found) return found;
    const members = await pages<{ lead_id: string }>(`lead_list_members?list_id=${eq(found.row.id)}&select=lead_id&order=lead_id.asc`, max);
    ids = members.rows.map((r) => r.lead_id);
    more = members.more;
    label = `List "${found.row.name}"`;
  } else if (spec.campaign) {
    const campaigns = await db.get<{ id: string; name: string }[]>(`campaigns?workspace_id=${ws}&select=id,name&order=created_at.desc&limit=200`);
    const found = pickByName(campaigns, spec.campaign, 'campaign');
    if ('error' in found) return found;
    const rows = await pages<{ lead_id: string }>(`campaign_leads?campaign_id=${eq(found.row.id)}&select=lead_id&order=id.asc`, max);
    ids = rows.rows.map((r) => r.lead_id);
    more = rows.more;
    label = `Leads of "${found.row.name}"`;
  } else {
    const filter = spec.search ? leadSearchFilter(spec.search) : '';
    if (spec.search && !filter) return { error: 'That search is empty.' };
    const rows = await pages<{ id: string }>(`leads?workspace_id=${ws}${filter ? `&or=(${encodeURIComponent(filter)})` : ''}&select=id&order=id.asc`, max);
    ids = rows.rows.map((r) => r.id);
    more = rows.more;
    label = spec.search ? `Leads matching "${spec.search}"` : 'All your leads';
  }

  // only this workspace's own leads, and what each can be reached on
  const own: { id: string; email: string | null; phone_e164: string | null }[] = [];
  for (const part of chunks([...new Set(ids)].slice(0, AUDIENCE_LIMIT), 200)) {
    own.push(...(await db.get<typeof own>(`leads?workspace_id=${ws}&id=${inList(part)}&select=id,email,phone_e164`)));
  }
  if (!own.length) return { error: `${label} has no leads.` };
  return {
    ids: own.map((l) => l.id),
    label,
    more,
    withEmail: own.filter((l) => String(l.email ?? '').includes('@')).length,
    withPhone: own.filter((l) => l.phone_e164).length,
  };
}
