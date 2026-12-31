/**
 * For a conversation in Unibox: why the autopilot reply agent's answer to the latest email did not go
 * by itself. Null when it went, is not due, or no autopilot agent took the conversation.
 */
import { createAdminClient } from './supabase/admin';
import { HOLDING_MODEL } from './reply-policy';

type Run = { agent_id: string; outcome: string; summary: string | null };

/** The reason in plain words, from what the agent logged. */
function reasonFrom(run: Run | undefined): string | null {
  const summary = String(run?.summary || '');
  if (summary.startsWith('Reply not sent: ')) return summary.slice('Reply not sent: '.length).replace(/\. It waits in Unibox as a draft\.$/, '');
  const age = summary.match(/exceeded_agent_max_reply_age:(\d+)h/);
  if (age) return `their email was more than ${age[1]} hours old`;
  if (summary.startsWith('Held: another workspace')) return 'this inbox is also connected in another workspace, which answers it';
  if (summary.startsWith('Held for a person')) return 'the AI asked for a person to answer';
  if (/\(conf=[\d.]+ < 0\.80\)/.test(summary)) return 'the AI was not sure what they meant';
  if (run?.outcome === 'skipped_cap') return 'it reached its reply limit for this person';
  if (summary.startsWith('No text to read')) return 'they typed nothing for it to answer';
  if (run?.outcome === 'error') return 'the AI could not write a reply';
  return null;
}

export async function agentReplyNote(workspaceId: string, threadKey: string): Promise<string | null> {
  const admin = createAdminClient();
  const newest = async (direction: 'inbound' | 'outbound') => {
    const { data } = await admin
      .from('messages')
      .select('received_at')
      .eq('workspace_id', workspaceId)
      .eq('thread_key', threadKey)
      .eq('direction', direction)
      .order('received_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    return (data as { received_at?: string } | null)?.received_at || null;
  };
  const [theirs, ours] = await Promise.all([newest('inbound'), newest('outbound')]);
  if (!theirs || (ours && new Date(ours) >= new Date(theirs))) return null;

  const [{ data: draftRows }, { data: runRows }] = await Promise.all([
    admin
      .from('ai_reply_drafts')
      .select('agent_id, status, created_at, model_used')
      .eq('workspace_id', workspaceId)
      .eq('thread_key', threadKey)
      .order('created_at', { ascending: false })
      .limit(20),
    admin
      .from('ai_agent_runs')
      .select('agent_id, outcome, summary, created_at')
      .eq('workspace_id', workspaceId)
      .eq('thread_key', threadKey)
      .in('outcome', ['drafted', 'skipped_negative', 'skipped_cap', 'error'])
      .order('created_at', { ascending: false })
      .limit(20),
  ]);
  const since = (row: { created_at: string }) => new Date(row.created_at).getTime() >= new Date(theirs).getTime();
  const draft = ((draftRows || []) as { agent_id: string | null; status: string; created_at: string; model_used: string | null }[]).find(
    (d) => d.agent_id && d.model_used !== HOLDING_MODEL && since(d)
  );
  const runs = ((runRows || []) as (Run & { created_at: string })[]).filter(since);
  const agentId = draft?.agent_id || runs[0]?.agent_id;
  if (!agentId) return null;

  const { data: agent } = await admin.from('workspace_agents').select('mode').eq('id', agentId).eq('workspace_id', workspaceId).maybeSingle();
  if ((agent as { mode?: string } | null)?.mode !== 'autopilot') return null;

  const reason = reasonFrom(runs.find((r) => r.agent_id === agentId));
  if (!draft) return reason ? `Autopilot did not reply: ${reason}.` : null;
  if (draft.status === 'scheduled') return 'Autopilot’s reply is queued and will send by itself shortly.';
  if (draft.status === 'pending') return reason ? `Autopilot did not send this: ${reason}. It waits for you.` : null;
  if (draft.status === 'cancelled' || draft.status === 'failed') {
    return reason
      ? `Autopilot’s reply was not sent: ${reason}.`
      : 'Autopilot’s reply was cancelled before it went. Run on Unhandled Replies writes it again.';
  }
  return null;
}
