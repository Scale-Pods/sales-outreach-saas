/**
 * Which inbound emails "Run on Unhandled Replies" takes up: the newest of each conversation that
 * this agent may answer and that nobody, person or agent, has answered yet.
 */
import { createAdminClient } from './supabase/admin';
import { escapeLikePattern } from './postgrest-filter';
import { isPlatformSystemMailer } from './reply-suppression';
import { parseDsnBounceClassification } from './transport-resilience';

export async function pickUnansweredReplies(
  workspaceId: string,
  agent: { id: string; audience?: string | null; campaign_scope?: string | null; campaign_ids?: string[] | null },
  limit: number
): Promise<any[]> {
  const admin = createAdminClient();
  const anyLead = agent.audience === 'lead_base';
  const scopedIds = Array.isArray(agent.campaign_ids) ? agent.campaign_ids : [];
  if (!anyLead && agent.campaign_scope === 'selected' && !scopedIds.length) return [];

  const [{ data: priorRuns }, { data: drafts }] = await Promise.all([
    admin.from('ai_agent_runs').select('thread_key').eq('workspace_id', workspaceId).eq('agent_id', agent.id).not('thread_key', 'is', null),
    admin.from('ai_reply_drafts').select('thread_key, status').eq('workspace_id', workspaceId).eq('agent_id', agent.id),
  ]);
  // a reply that was written and then never went leaves the conversation unanswered
  const byThread = new Map<string, string[]>();
  for (const d of (drafts || []) as { thread_key: string; status: string }[]) byThread.set(d.thread_key, [...(byThread.get(d.thread_key) || []), d.status]);
  const neverSent = (key: string) => {
    const statuses = byThread.get(key);
    return Boolean(statuses?.length) && statuses!.every((s) => s === 'cancelled' || s === 'failed');
  };
  const handled = new Set(((priorRuns || []) as { thread_key: string }[]).map((r) => r.thread_key).filter((k) => k && !neverSent(k)));

  let query = admin
    .from('messages')
    .select(
      `id, thread_key, message_id, campaign_id, campaign_lead_id, lead_id, email_account_id, from_email, subject, body_text,
       detected_intent, received_at, ai_triage_status, headers_json, campaigns ( id, name ), leads ( id, email, first_name, last_name, company )`
    )
    .eq('workspace_id', workspaceId)
    .eq('direction', 'inbound')
    .order('received_at', { ascending: false })
    .limit(limit * 5);
  if (!anyLead && agent.campaign_scope === 'selected') query = query.in('campaign_id', scopedIds);
  const { data: rows, error } = await query;
  if (error) throw error;

  const { data: inboxes } = await admin.from('email_accounts').select('email, reply_to_email').eq('workspace_id', workspaceId);
  const own = new Set<string>();
  for (const a of (inboxes || []) as { email?: string | null; reply_to_email?: string | null }[]) {
    for (const e of [a.email, a.reply_to_email]) if (e) own.add(e.toLowerCase().trim());
  }

  const seen = new Set<string>();
  const targets: any[] = [];
  for (const row of (rows || []) as any[]) {
    if (!row.thread_key || seen.has(row.thread_key)) continue;
    seen.add(row.thread_key);
    if (handled.has(row.thread_key) || row.ai_triage_status === 'prefiltered_machine') continue;
    if (!anyLead && (!row.lead_id || !row.campaign_id || !row.campaign_lead_id)) continue;
    const from = String(row.from_email || '').toLowerCase().trim();
    if (own.has(from) || isPlatformSystemMailer(from)) continue;
    if (parseDsnBounceClassification({ from: row.from_email, subject: row.subject || '', bodyText: row.body_text || '' }).isBounce) continue;

    let lead = Array.isArray(row.leads) ? row.leads[0] : row.leads;
    if (!row.lead_id) {
      // someone on the lead list whose email was never tied to them
      if (!from) continue;
      const { data } = await admin
        .from('leads')
        .select('id, email, first_name, last_name, company')
        .eq('workspace_id', workspaceId)
        .ilike('email', escapeLikePattern(from))
        .limit(1)
        .maybeSingle();
      if (!data) continue;
      lead = data;
      row.lead_id = (data as { id: string }).id;
    }

    const { count: answered } = await admin
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId)
      .eq('thread_key', row.thread_key)
      .eq('direction', 'outbound')
      .gt('received_at', row.received_at);
    if (answered) continue;

    targets.push({ ...row, leads: lead, retry_unsent: neverSent(row.thread_key) });
    if (targets.length >= limit) break;
  }
  return targets;
}
