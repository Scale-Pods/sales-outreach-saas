/**
 * The changes a support admin may make for WhatsApp from the developer portal.
 * Each one touches only rows of the given workspace, never starts a campaign, and returns the row
 * before and after for the audit log. Retrying follows the customer's own retry rules.
 */
import { AdminFixError, runAdminFix, type AdminFixResult } from '@/lib/email/admin/fixes';
import type { AdminFixAction } from '@/lib/email/admin/diagnose';
import { enrolmentReason } from '@/lib/whatsapp/failures';

type Db = { from: (table: string) => any };

export const WHATSAPP_FIX_ACTIONS: readonly AdminFixAction[] = ['campaign.pause', 'lead.requeue', 'number.clear_error'];

export function isWhatsAppFixAction(value: unknown): value is AdminFixAction {
  return typeof value === 'string' && (WHATSAPP_FIX_ACTIONS as readonly string[]).includes(value);
}

/** Failures a retry cannot get past (same list as the customer's retry screen). */
export const NEVER_RETRY = new Set(['not_on_whatsapp', 'marketing_opt_out', 'handoff', 'invalid']);

const LEAD_COLS = 'id, workspace_id, campaign_id, status, current_step_order, next_send_at, retry_count, failure_code, failure_category, last_error';
const NUMBER_COLS = 'id, workspace_id, display_phone_number, status, last_error';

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

async function requireWhatsAppCampaign(db: Db, workspaceId: string, campaignId: string) {
  const campaign = await loadOne(db, 'campaigns', 'id, workspace_id, name, status, channel', workspaceId, campaignId);
  if (campaign.channel !== 'whatsapp') throw new AdminFixError(409, 'NOT_WHATSAPP', 'That is not a WhatsApp campaign');
  return campaign;
}

export async function runWhatsAppFix(
  db: Db,
  workspaceId: string,
  action: AdminFixAction,
  targetId: string,
  now: Date = new Date()
): Promise<AdminFixResult> {
  const nowIso = now.toISOString();

  switch (action) {
    case 'campaign.pause': {
      await requireWhatsAppCampaign(db, workspaceId, targetId);
      return runAdminFix(db, workspaceId, 'campaign.pause', targetId, { now });
    }

    case 'lead.requeue': {
      const before = await loadOne(db, 'campaign_leads', LEAD_COLS, workspaceId, targetId);
      await requireWhatsAppCampaign(db, workspaceId, before.campaign_id);
      const scheduled = (before.status === 'pending' || before.status === 'sent') && !!before.next_send_at;
      if (before.status !== 'failed' && !scheduled) {
        throw new AdminFixError(409, 'LEAD_DONE', `This lead is ${before.status}, so there is nothing to retry`);
      }
      if (before.status === 'failed' && NEVER_RETRY.has(enrolmentReason(before).category)) {
        throw new AdminFixError(409, 'WONT_DELIVER', 'This failure would happen again (not on WhatsApp, opted out, stopped by a person or a bad number).');
      }
      const patch: Record<string, unknown> = { next_send_at: nowIso, updated_at: nowIso };
      if (before.status === 'failed') {
        Object.assign(patch, {
          // a later step keeps its place in the sequence
          status: Number(before.current_step_order) > 1 ? 'sent' : 'pending',
          retry_count: 0,
          last_error: null,
          failure_code: null,
          failure_category: null,
        });
      }
      const after = await updateOne(db, 'campaign_leads', LEAD_COLS, workspaceId, targetId, patch);
      return {
        action,
        targetId,
        changed: true,
        message:
          before.status === 'failed'
            ? 'Put this lead back in line. It goes out on the next run while the campaign is sending.'
            : 'Moved this lead to the front: it goes out on the next run while the campaign is sending.',
        before,
        after,
      };
    }

    case 'number.clear_error': {
      const before = await loadOne(db, 'whatsapp_connections', NUMBER_COLS, workspaceId, targetId);
      if (before.status !== 'active') {
        throw new AdminFixError(409, 'NEEDS_RECONNECT', 'This number needs the customer to reconnect it; clearing the error would hide that.');
      }
      if (!before.last_error) {
        return { action, targetId, changed: false, message: 'There was no error to clear', before, after: before };
      }
      const after = await updateOne(db, 'whatsapp_connections', NUMBER_COLS, workspaceId, targetId, { last_error: null, updated_at: nowIso });
      return {
        action,
        targetId,
        changed: true,
        message: `Cleared the error on ${before.display_phone_number || 'the number'}. It shows again if the problem comes back.`,
        before,
        after,
      };
    }

    default:
      throw new AdminFixError(400, 'UNKNOWN_FIX', 'That fix is not on the allowed list');
  }
}
