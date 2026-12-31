/**
 * One mailbox connected in two workspaces brings the same incoming email into both. Only one of them
 * may answer it by itself. Ask here right before an automatic reply is sent or queued; replies a
 * person sends are never affected.
 */
import { createHash } from 'crypto';
import { escapeLikePattern } from './postgrest-filter';

const CLAIM_SECONDS = 30 * 24 * 3600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type InboundRow = { email_account_id: string | null; message_id: string | null; in_reply_to: string | null; to_email: string | null };

/** False when another workspace with the same mailbox is the one to answer this email. */
export async function mayAnswerAutomatically(
  admin: any,
  params: { workspaceId: string; messageKey: string | null | undefined }
): Promise<boolean> {
  const key = (params.messageKey || '').trim();
  if (!key) return true;

  const found = await admin
    .from('messages')
    .select('email_account_id, message_id, in_reply_to, to_email')
    .eq('workspace_id', params.workspaceId)
    .eq(UUID.test(key) ? 'id' : 'message_id', key)
    .limit(1)
    .maybeSingle();
  const inbound = found.data as InboundRow | null;
  if (!inbound?.message_id) return true;

  let mailbox = '';
  if (inbound.email_account_id) {
    const { data } = await admin.from('email_accounts').select('email').eq('id', inbound.email_account_id).maybeSingle();
    mailbox = (data as { email?: string } | null)?.email || '';
  }
  mailbox = (mailbox || inbound.to_email || '').trim().toLowerCase();
  if (!mailbox) return true;

  const { data: copies } = await admin
    .from('email_accounts')
    .select('workspace_id, is_active, status')
    .ilike('email', escapeLikePattern(mailbox))
    .neq('workspace_id', params.workspaceId);
  const others = ((copies || []) as { workspace_id: string; is_active: boolean; status: string }[])
    .filter((a) => a.is_active !== false && a.status !== 'disconnected')
    .map((a) => a.workspace_id);
  if (!others.length) return true;

  // The workspace that sent the email they are replying to is the one to answer it.
  if (inbound.in_reply_to) {
    const { data: sent } = await admin
      .from('messages')
      .select('workspace_id')
      .in('workspace_id', [params.workspaceId, ...others])
      .eq('direction', 'outbound')
      .eq('message_id', inbound.in_reply_to)
      .limit(5);
    const senders = ((sent || []) as { workspace_id: string }[]).map((m) => m.workspace_id);
    if (senders.length && !senders.includes(params.workspaceId)) return false;
  }

  // Otherwise the first to ask takes it. The claim is one row in worker_locks, so two syncs running
  // at the same moment cannot both get it.
  const lockKey = `ai-reply:${createHash('sha256').update(`${mailbox}|${inbound.message_id}`).digest('hex')}`;
  const claimed = await admin.rpc('try_acquire_worker_lock_owned', {
    p_lock_key: lockKey,
    p_ttl_seconds: CLAIM_SECONDS,
    p_owner_token: params.workspaceId,
  });
  if (!claimed.error && claimed.data) return true;

  const { data: holder } = await admin.from('worker_locks').select('owner_token').eq('lock_key', lockKey).maybeSingle();
  if ((holder as { owner_token?: string } | null)?.owner_token === params.workspaceId) return true;
  // Held by the other workspace, or the claim could not be made: leave it for a person.
  return false;
}
