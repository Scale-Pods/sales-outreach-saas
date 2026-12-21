/**
 * The short list of changes a support admin may make in a customer's workspace from the Diagnose tab.
 *
 * Rules every fix follows:
 * - It only touches rows that belong to the given workspace (every query filters on workspace_id).
 * - It never launches a campaign, and it only puts one lead back in line (lead.requeue) when asked;
 *   that lead still only sends while its campaign is running. Turning an inbox back on
 *   (inbox.resume) is allowed for developers fixing problems, but only while the inbox is still
 *   connected, so it can never hide a "needs reconnect". Undoing a pause from the audit log
 *   (lib/email/admin/undo.ts) puts back the customer's own earlier setting.
 * - It returns the row before and after, so the audit log shows exactly what changed.
 */
import type { AdminFixAction } from './diagnose';

type Db = { from: (table: string) => any };

export const ADMIN_FIX_ACTIONS: readonly AdminFixAction[] = [
  'inbox.pause',
  'inbox.resume',
  'inbox.clear_error',
  'webhook.pause',
  'verification.retry',
  'campaign.pause',
  'lead.requeue',
] as const;

export function isAdminFixAction(value: unknown): value is AdminFixAction {
  return typeof value === 'string' && (ADMIN_FIX_ACTIONS as readonly string[]).includes(value);
}

export class AdminFixError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export interface AdminFixResult {
  action: AdminFixAction;
  targetId: string;
  changed: boolean;
  message: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface AdminFixDeps {
  /** Advances one verification job (lib/email/verification-jobs processVerificationJob). */
  advanceVerificationJob?: (jobId: string) => Promise<any>;
  now?: Date;
}

const INBOX_COLS = 'id, workspace_id, email, is_active, status, connection_status, pause_reason, last_error, last_sync_error';
const WEBHOOK_COLS = 'id, workspace_id, name, is_active';
const CAMPAIGN_COLS = 'id, workspace_id, name, status, pause_reason';
const LEAD_COLS = 'id, workspace_id, campaign_id, status, next_send_at, dispatch_lock_until, retry_count, last_error, last_dispatch_error';
const VJOB_COLS = 'id, workspace_id, status, processed_emails, total_emails, error_message';

async function loadOne(db: Db, table: string, cols: string, workspaceId: string, id: string) {
  const { data, error } = await db.from(table).select(cols).eq('id', id).eq('workspace_id', workspaceId).maybeSingle();
  if (error) throw new AdminFixError(500, 'LOOKUP_FAILED', error.message || 'Lookup failed');
  if (!data) throw new AdminFixError(404, 'NOT_FOUND', 'That item does not exist in this workspace');
  return data as Record<string, any>;
}

async function updateOne(db: Db, table: string, cols: string, workspaceId: string, id: string, patch: Record<string, unknown>) {
  const { data, error } = await db.from(table).update(patch).eq('id', id).eq('workspace_id', workspaceId).select(cols);
  if (error) throw new AdminFixError(500, 'UPDATE_FAILED', error.message || 'Update failed');
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new AdminFixError(409, 'NOT_UPDATED', 'Nothing was changed; the item may have moved on');
  return row as Record<string, any>;
}

export async function runAdminFix(
  db: Db,
  workspaceId: string,
  action: AdminFixAction,
  targetId: string,
  deps: AdminFixDeps = {}
): Promise<AdminFixResult> {
  const nowIso = (deps.now ?? new Date()).toISOString();

  switch (action) {
    case 'inbox.pause': {
      const before = await loadOne(db, 'email_accounts', INBOX_COLS, workspaceId, targetId);
      if (!before.is_active) {
        return { action, targetId, changed: false, message: `${before.email} was already paused`, before, after: before };
      }
      const after = await updateOne(db, 'email_accounts', INBOX_COLS, workspaceId, targetId, {
        is_active: false,
        pause_reason: 'Paused by ScalePods support',
        updated_at: nowIso,
      });
      return { action, targetId, changed: true, message: `Paused ${before.email}. The customer can turn it back on in Inboxes.`, before, after };
    }

    case 'inbox.resume': {
      const before = await loadOne(db, 'email_accounts', INBOX_COLS, workspaceId, targetId);
      if (before.connection_status === 'needs_reconnect' || before.status === 'needs_reconnect') {
        throw new AdminFixError(409, 'NEEDS_RECONNECT', `${before.email} needs the customer to reconnect it before it can send again.`);
      }
      if (before.is_active) {
        return { action, targetId, changed: false, message: `${before.email} was already on`, before, after: before };
      }
      const after = await updateOne(db, 'email_accounts', INBOX_COLS, workspaceId, targetId, {
        is_active: true,
        pause_reason: null,
        updated_at: nowIso,
      });
      return { action, targetId, changed: true, message: `Turned ${before.email} back on. It sends again on the next run.`, before, after };
    }

    case 'inbox.clear_error': {
      const before = await loadOne(db, 'email_accounts', INBOX_COLS, workspaceId, targetId);
      if (before.connection_status === 'needs_reconnect' || before.status === 'needs_reconnect') {
        throw new AdminFixError(409, 'NEEDS_RECONNECT', 'This inbox needs the customer to reconnect it; clearing the error would hide that.');
      }
      if (!before.last_error && !before.last_sync_error) {
        return { action, targetId, changed: false, message: `${before.email} had no error to clear`, before, after: before };
      }
      const after = await updateOne(db, 'email_accounts', INBOX_COLS, workspaceId, targetId, {
        last_error: null,
        last_sync_error: null,
        updated_at: nowIso,
      });
      return { action, targetId, changed: true, message: `Cleared the error on ${before.email}. It shows again if the problem comes back.`, before, after };
    }

    case 'webhook.pause': {
      const before = await loadOne(db, 'webhooks', WEBHOOK_COLS, workspaceId, targetId);
      if (!before.is_active) {
        return { action, targetId, changed: false, message: 'The webhook was already paused', before, after: before };
      }
      const after = await updateOne(db, 'webhooks', WEBHOOK_COLS, workspaceId, targetId, { is_active: false });
      return { action, targetId, changed: true, message: `Paused webhook "${before.name || targetId}". The customer can turn it back on in Settings, then Webhooks & API.`, before, after };
    }

    case 'verification.retry': {
      const before = await loadOne(db, 'verification_jobs', VJOB_COLS, workspaceId, targetId);
      if (['completed', 'resolved', 'failed', 'cancelled'].includes(String(before.status))) {
        return { action, targetId, changed: false, message: `The verification job is already ${before.status}`, before, after: before };
      }
      if (!deps.advanceVerificationJob) {
        throw new AdminFixError(500, 'NOT_CONFIGURED', 'Verification runner is not available');
      }
      // The runner holds a per-job lock, so this cannot run alongside the engine or charge twice.
      await deps.advanceVerificationJob(targetId);
      const after = await loadOne(db, 'verification_jobs', VJOB_COLS, workspaceId, targetId);
      return {
        action,
        targetId,
        changed: after.status !== before.status || after.processed_emails !== before.processed_emails,
        message: `Verification job is now ${after.status} (${after.processed_emails ?? 0} of ${after.total_emails ?? 0} checked).`,
        before,
        after,
      };
    }

    case 'campaign.pause': {
      const before = await loadOne(db, 'campaigns', CAMPAIGN_COLS, workspaceId, targetId);
      if (before.status !== 'active') {
        return { action, targetId, changed: false, message: `"${before.name}" is ${before.status}, not sending`, before, after: before };
      }
      const after = await updateOne(db, 'campaigns', CAMPAIGN_COLS, workspaceId, targetId, {
        status: 'paused',
        pause_reason: 'Paused by ScalePods support',
        updated_at: nowIso,
      });
      return { action, targetId, changed: true, message: `Paused "${before.name}". Resume it from the customer's Campaigns page.`, before, after };
    }

    case 'lead.requeue': {
      const before = await loadOne(db, 'campaign_leads', LEAD_COLS, workspaceId, targetId);
      if (!['failed', 'queued', 'pending'].includes(String(before.status))) {
        throw new AdminFixError(409, 'LEAD_DONE', `This lead is ${before.status}, so there is nothing to retry`);
      }
      const after = await updateOne(db, 'campaign_leads', LEAD_COLS, workspaceId, targetId, {
        status: 'pending',
        dispatch_lock_until: null,
        retry_count: 0,
        next_send_at: nowIso,
        last_error: null,
        last_dispatch_error: null,
        updated_at: nowIso,
      });
      return {
        action,
        targetId,
        changed: true,
        message:
          before.status === 'pending'
            ? 'Moved this lead to the front: it goes out on the next run while the campaign is sending.'
            : `Put this ${before.status} lead back in line. It goes out on the next run while the campaign is sending.`,
        before,
        after,
      };
    }

    default:
      throw new AdminFixError(400, 'UNKNOWN_FIX', 'That fix is not on the allowed list');
  }
}
