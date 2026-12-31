/**
 * "Pause AI" for one person in email: a teammate takes over, so the AI and campaign messages stop for
 * that person until a date, or until someone turns them back on. Kept in contact_holds, the same
 * table WhatsApp's "Take over" uses, so campaign sending already respects it.
 */
import { escapeLikePattern } from './postgrest-filter';

export type EmailPause = { until: string | null; created_at: string; by: string | null };

const clean = (email: string | null | undefined) => String(email || '').trim().toLowerCase();
// before the WhatsApp migration that made contact_holds, nobody can be paused
const noTable = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || /contact_holds.*(does not exist|schema cache)/i.test(e.message || ''));

export async function emailPause(admin: any, workspaceId: string, email: string | null | undefined, now = Date.now()): Promise<EmailPause | null> {
  const contact = clean(email);
  if (!contact) return null;
  const { data, error } = await admin
    .from('contact_holds')
    .select('until, created_at, created_by_email')
    .eq('workspace_id', workspaceId)
    .in('channel', ['email', 'all'])
    .eq('contact', contact)
    .is('released_at', null);
  if (error) {
    if (noTable(error)) return null;
    // not knowing whether someone took over is no reason to send
    throw new Error(`Could not check whether AI is paused for this person: ${error.message}`);
  }
  const active = ((data || []) as { until: string | null; created_at: string; created_by_email?: string | null }[]).find(
    (h) => h.until === null || Date.parse(h.until) > now
  );
  return active ? { until: active.until, created_at: active.created_at, by: active.created_by_email ?? null } : null;
}

export async function pauseEmailContact(
  admin: any,
  input: { workspaceId: string; email: string; days: number | null; userId?: string | null; userEmail?: string | null; leadId?: string | null }
): Promise<EmailPause> {
  const row = {
    workspace_id: input.workspaceId,
    channel: 'email',
    contact: clean(input.email),
    lead_id: input.leadId ?? null,
    until: input.days === null ? null : new Date(Date.now() + input.days * 86_400_000).toISOString(),
    reason: null,
    created_by: input.userId ?? null,
    created_by_email: input.userEmail ?? null,
    created_at: new Date().toISOString(),
    released_at: null,
  };
  let { error } = await admin.from('contact_holds').upsert(row, { onConflict: 'workspace_id,channel,contact' });
  if (error && /created_by_email/.test(error.message || '')) {
    const { created_by_email: _by, ...older } = row;
    ({ error } = await admin.from('contact_holds').upsert(older, { onConflict: 'workspace_id,channel,contact' }));
  }
  if (error) throw new Error(error.message);
  return { until: row.until, created_at: row.created_at, by: row.created_by_email };
}

export async function resumeEmailContact(admin: any, workspaceId: string, email: string): Promise<void> {
  const { error } = await admin
    .from('contact_holds')
    .update({ released_at: new Date().toISOString() })
    .eq('workspace_id', workspaceId)
    .in('channel', ['email', 'all'])
    .eq('contact', clean(email))
    .is('released_at', null);
  if (error && !noTable(error)) throw new Error(error.message);

  // campaign messages that were put off for this pause are due again, not only when it would have ended
  const { data: leads } = await admin.from('leads').select('id').eq('workspace_id', workspaceId).ilike('email', escapeLikePattern(clean(email)));
  const ids = ((leads || []) as { id: string }[]).map((l) => l.id);
  if (!ids.length) return;
  const now = new Date().toISOString();
  await admin
    .from('campaign_leads')
    .update({ next_send_at: now, last_error: null, updated_at: now })
    .in('lead_id', ids)
    .eq('status', 'pending')
    .eq('last_error', 'A teammate took over this conversation.');
}
