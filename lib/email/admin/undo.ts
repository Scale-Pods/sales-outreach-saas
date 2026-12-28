/**
 * Undo from the audit log: put back exactly what one admin change altered.
 *
 * Only changes whose audit row holds the full before and after state can be undone:
 * - admin.workspace.fix: inbox.pause, inbox.clear_error, webhook.pause
 *   (verification.retry ran checks and can't be taken back)
 * - admin.campaign.update: the campaign settings that change changed
 *
 * Safety rules:
 * - Within UNDO_WINDOW_MS of the change, and only once.
 * - Only while the item still looks exactly as that change left it. If the customer or
 *   anything else has touched those fields since, the undo is refused rather than
 *   overwrite their newer change.
 * - Never sets a campaign to active: launching sends stays blocked from the admin plane.
 *   Undoing an inbox or webhook pause does turn it back on; that is the point of the undo,
 *   and the confirmation says so.
 * - Every write filters on the workspace id from the audit row.
 */

import { CAMPAIGN_ALLOWED_PATCH_FIELDS } from '../campaign-schemas';
import { isValidUuid } from './mask';

type Db = { from: (table: string) => any };

export const UNDO_WINDOW_MS = 7 * 24 * 3600_000;
export const UNDO_ACTION = 'admin.audit.undo';

export interface AuditLogRow {
  id: string;
  action: string;
  target_workspace_id: string | null;
  ticket_id?: string | null;
  before_state: any;
  after_state: any;
  created_at: string;
}

export type UndoTable = 'email_accounts' | 'webhooks' | 'campaigns' | 'whatsapp_connections';

export interface UndoPlan {
  logId: string;
  workspaceId: string;
  table: UndoTable;
  targetId: string;
  /** Values to put back. */
  restore: Record<string, unknown>;
  /** What those fields must still be right now for the undo to go ahead. */
  expectCurrent: Record<string, unknown>;
  label: string;
  /** Shown in the confirmation: the undo lets something send again. */
  turnsSendingBackOn: boolean;
  /** Extra permission the admin needs for this kind of undo. */
  needsPermission: 'support.fix' | 'impersonate.write';
}

export type UndoCheck =
  | { ok: true; plan: UndoPlan }
  | { ok: false; code: 'NOT_UNDOABLE' | 'TOO_OLD' | 'NO_CHANGE' | 'WOULD_LAUNCH' | 'BAD_LOG'; message: string };

const FIX_FIELDS: Record<string, { table: UndoTable; fields: string[]; label: string; sendsAgain: boolean }> = {
  'inbox.pause': { table: 'email_accounts', fields: ['is_active', 'pause_reason'], label: 'Turn the inbox back on', sendsAgain: true },
  'inbox.resume': { table: 'email_accounts', fields: ['is_active', 'pause_reason'], label: 'Pause the inbox again', sendsAgain: false },
  'inbox.clear_error': { table: 'email_accounts', fields: ['last_error', 'last_sync_error'], label: 'Put the inbox error back', sendsAgain: false },
  'webhook.pause': { table: 'webhooks', fields: ['is_active'], label: 'Turn the webhook back on', sendsAgain: false },
  'number.clear_error': { table: 'whatsapp_connections', fields: ['last_error'], label: 'Put the number error back', sendsAgain: false },
};

/** Fix entries from the email and WhatsApp tools hold the same before and after shape. */
const FIX_LOG_ACTIONS = ['admin.workspace.fix', 'admin.whatsapp.fix'];

/** null and undefined are the same; objects and arrays compare by value. */
export function sameValue(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => (v === undefined ? null : v);
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

function pick(row: Record<string, unknown> | null | undefined, fields: string[]) {
  const out: Record<string, unknown> = {};
  for (const f of fields) out[f] = row ? (row[f] === undefined ? null : row[f]) : null;
  return out;
}

export function planUndo(log: AuditLogRow, now: Date = new Date()): UndoCheck {
  if (!log || !log.id) return { ok: false, code: 'BAD_LOG', message: 'That audit entry was not found' };
  const at = Date.parse(log.created_at);
  const workspaceId = log.target_workspace_id || '';

  if (FIX_LOG_ACTIONS.includes(log.action)) {
    const fixAction = String(log.after_state?.action || log.before_state?.action || '');
    const spec = FIX_FIELDS[fixAction];
    if (!spec) {
      return {
        ok: false,
        code: 'NOT_UNDOABLE',
        message:
          fixAction === 'verification.retry'
            ? 'A verification retry already ran its checks and cannot be taken back'
            : fixAction === 'campaign.pause'
            ? 'Use Resume in the campaigns list to start it again'
            : 'This change cannot be undone',
      };
    }
    if (log.after_state?.changed === false) return { ok: false, code: 'NO_CHANGE', message: 'This fix changed nothing, so there is nothing to undo' };
    const before = log.before_state?.row;
    const after = log.after_state?.row;
    const targetId = String(log.after_state?.target_id || log.before_state?.target_id || '');
    if (!before || !after || !isValidUuid(targetId) || !isValidUuid(workspaceId)) {
      return { ok: false, code: 'BAD_LOG', message: 'This audit entry does not hold enough to undo it' };
    }
    if (!Number.isFinite(at) || now.getTime() - at > UNDO_WINDOW_MS) {
      return { ok: false, code: 'TOO_OLD', message: 'Changes can be undone for 7 days' };
    }
    const restore = pick(before, spec.fields);
    const expectCurrent = pick(after, spec.fields);
    if (spec.fields.every((f) => sameValue(restore[f], expectCurrent[f]))) {
      return { ok: false, code: 'NO_CHANGE', message: 'This fix changed nothing, so there is nothing to undo' };
    }
    const name = String(before.email || before.name || before.display_phone_number || '').trim();
    return {
      ok: true,
      plan: {
        logId: log.id,
        workspaceId,
        table: spec.table,
        targetId,
        restore,
        expectCurrent,
        label: name ? `${spec.label} (${name})` : spec.label,
        turnsSendingBackOn: spec.sendsAgain && restore.is_active === true,
        needsPermission: 'support.fix',
      },
    };
  }

  if (log.action === 'admin.campaign.update') {
    const before = log.before_state;
    const after = log.after_state;
    const targetId = String(after?.id || before?.id || '');
    if (!before || !after || !isValidUuid(targetId) || !isValidUuid(workspaceId)) {
      return { ok: false, code: 'BAD_LOG', message: 'This audit entry does not hold enough to undo it' };
    }
    if (!Number.isFinite(at) || now.getTime() - at > UNDO_WINDOW_MS) {
      return { ok: false, code: 'TOO_OLD', message: 'Changes can be undone for 7 days' };
    }
    const fields = (CAMPAIGN_ALLOWED_PATCH_FIELDS as readonly string[]).filter((f) => !sameValue(before[f], after[f]));
    if (!fields.length) return { ok: false, code: 'NO_CHANGE', message: 'This change left the campaign as it was' };
    const restore = pick(before, fields);
    if (restore.status === 'active') {
      return {
        ok: false,
        code: 'WOULD_LAUNCH',
        message: 'Undoing this would set the campaign live again. Turning a campaign back on is the customer’s call.',
      };
    }
    return {
      ok: true,
      plan: {
        logId: log.id,
        workspaceId,
        table: 'campaigns',
        targetId,
        restore,
        expectCurrent: pick(after, fields),
        label: `Put back ${fields.length} campaign setting${fields.length === 1 ? '' : 's'} on "${String(before.name || 'campaign').slice(0, 60)}"`,
        turnsSendingBackOn: false,
        needsPermission: 'impersonate.write',
      },
    };
  }

  return { ok: false, code: 'NOT_UNDOABLE', message: 'This kind of entry cannot be undone' };
}

export class UndoError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export interface UndoOutcome {
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  message: string;
}

/** Applies a plan: refuses if the item moved on since the change, then writes back the old values. */
export async function runUndo(db: Db, plan: UndoPlan, now: Date = new Date()): Promise<UndoOutcome> {
  const fields = Object.keys(plan.restore);
  const cols = ['id', 'workspace_id', ...fields].join(', ');
  const { data: current, error } = await db
    .from(plan.table)
    .select(cols)
    .eq('id', plan.targetId)
    .eq('workspace_id', plan.workspaceId)
    .maybeSingle();
  if (error) throw new UndoError(500, 'LOOKUP_FAILED', error.message || 'Lookup failed');
  if (!current) throw new UndoError(404, 'NOT_FOUND', 'That item no longer exists in this workspace');

  const moved = fields.filter((f) => !sameValue(current[f], plan.expectCurrent[f]));
  if (moved.length) {
    throw new UndoError(
      409,
      'CHANGED_SINCE',
      `It has changed since (${moved.join(', ')}), so undoing would overwrite a newer change. Nothing was changed.`
    );
  }

  const patch: Record<string, unknown> = { ...plan.restore };
  if (plan.table !== 'webhooks') patch.updated_at = now.toISOString();

  let q = db.from(plan.table).update(patch).eq('id', plan.targetId).eq('workspace_id', plan.workspaceId);
  // Only write while the row is still as the change left it (guards a race with the customer).
  for (const f of fields) {
    const v = plan.expectCurrent[f];
    if (v === null) q = q.is(f, null);
    else if (typeof v !== 'object') q = q.eq(f, v);
  }
  const { data: updated, error: updErr } = await q.select(cols);
  if (updErr) throw new UndoError(500, 'UPDATE_FAILED', updErr.message || 'Update failed');
  const row = Array.isArray(updated) ? updated[0] : updated;
  if (!row) throw new UndoError(409, 'CHANGED_SINCE', 'It changed while undoing. Nothing was changed.');

  return {
    before: pick(current, fields),
    after: pick(row, fields),
    message: plan.turnsSendingBackOn ? `${plan.label}. It can send again.` : `${plan.label}. Done.`,
  };
}

/** For the audit list: whether each row can be undone right now, and why not. */
export function describeUndo(
  log: AuditLogRow,
  undoneIds: Set<string>,
  now: Date = new Date()
): { undoable: boolean; label?: string; reason?: string; turnsSendingBackOn?: boolean; undone?: boolean } | null {
  if (!FIX_LOG_ACTIONS.includes(log.action) && log.action !== 'admin.campaign.update') return null;
  if (undoneIds.has(log.id)) return { undoable: false, undone: true, reason: 'Already undone' };
  const check = planUndo(log, now);
  if (!check.ok) return { undoable: false, reason: check.message };
  return { undoable: true, label: check.plan.label, turnsSendingBackOn: check.plan.turnsSendingBackOn };
}
