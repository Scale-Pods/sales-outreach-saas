/** Loads one stored email with its inbox, only if it belongs to this workspace. */
import { createAdminClient } from './supabase/admin';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadWorkspaceMessage(workspaceId: string, id: string) {
  if (!UUID.test(id)) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from('messages')
    .select('id, direction, message_id, from_email, to_email, email_accounts(*)')
    .eq('workspace_id', workspaceId)
    .eq('id', id)
    .maybeSingle();
  if (!data) return null;
  const account: any = Array.isArray((data as any).email_accounts) ? (data as any).email_accounts[0] : (data as any).email_accounts;
  return { message: data as any, account };
}

export async function workspaceOwnAddresses(workspaceId: string): Promise<string[]> {
  const admin = createAdminClient();
  const { data } = await admin.from('email_accounts').select('email, reply_to_email').eq('workspace_id', workspaceId);
  return (data || []).flatMap((a: any) => [a.email, a.reply_to_email]).filter(Boolean);
}
