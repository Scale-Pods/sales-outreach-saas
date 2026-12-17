/**
 * Undo from the admin audit log.
 * Run: SUPABASE_URL=https://fake.supabase.co npx tsx scripts/verify_admin_undo.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
import { describeUndo, planUndo, runUndo, sameValue, UndoError, UNDO_WINDOW_MS, AuditLogRow } from '../lib/email/admin/undo';

const W = 'aaaaaaaa-1111-4111-8111-111111111111';
const OTHER = 'bbbbbbbb-2222-4222-8222-222222222222';
const INBOX = 'cccccccc-3333-4333-8333-333333333333';
const HOOK = 'dddddddd-4444-4444-8444-444444444444';
const CAMP = 'eeeeeeee-5555-4555-8555-555555555555';
const LOG = 'ffffffff-6666-4666-8666-666666666666';
const now = new Date('2026-12-17T09:00:00Z');
const hourAgo = new Date(now.getTime() - 3600_000).toISOString();

const inboxBefore = { id: INBOX, workspace_id: W, email: 'sales@acme.io', is_active: true, status: 'connected', pause_reason: null, last_error: 'SMTP 535', last_sync_error: null };
const inboxPaused = { ...inboxBefore, is_active: false, pause_reason: 'Paused by ScalePods support' };

const fixLog = (action: string, before: any, after: any, extra: Partial<AuditLogRow> = {}): AuditLogRow => ({
  id: LOG,
  action: 'admin.workspace.fix',
  target_workspace_id: W,
  ticket_id: 'SP-12',
  before_state: { action, target_id: before?.id ?? INBOX, row: before },
  after_state: { action, target_id: after?.id ?? INBOX, changed: true, row: after },
  created_at: hourAgo,
  ...extra,
});

async function main() {
  assert.ok(sameValue(null, undefined));
  assert.ok(sameValue(['mon', 'tue'], ['mon', 'tue']));
  assert.ok(!sameValue(['mon'], ['tue']));

  // 1. Inbox pause: plan puts is_active and pause_reason back, warns it can send again
  const pausePlan = planUndo(fixLog('inbox.pause', inboxBefore, inboxPaused), now);
  assert.ok(pausePlan.ok);
  if (!pausePlan.ok) return;
  assert.deepEqual(pausePlan.plan.restore, { is_active: true, pause_reason: null });
  assert.deepEqual(pausePlan.plan.expectCurrent, { is_active: false, pause_reason: 'Paused by ScalePods support' });
  assert.equal(pausePlan.plan.turnsSendingBackOn, true);
  assert.equal(pausePlan.plan.table, 'email_accounts');
  assert.match(pausePlan.plan.label, /Turn the inbox back on \(sales@acme\.io\)/);

  const db = createFakeSupabase({ email_accounts: [{ ...inboxPaused }], webhooks: [], campaigns: [] });
  const out = await runUndo(db, pausePlan.plan, now);
  assert.deepEqual(out.after, { is_active: true, pause_reason: null });
  assert.match(out.message, /It can send again/);
  const { data: rowAfter } = await db.from('email_accounts').select('*').eq('id', INBOX).maybeSingle();
  assert.equal(rowAfter.is_active, true);
  assert.equal(rowAfter.updated_at, now.toISOString());

  // Running it again: the inbox no longer looks paused, so it refuses and changes nothing
  await assert.rejects(runUndo(db, pausePlan.plan, now), (e: any) => e instanceof UndoError && e.code === 'CHANGED_SINCE');

  // 2. The customer changed it since: refused, nothing written
  const dbMoved = createFakeSupabase({ email_accounts: [{ ...inboxPaused, pause_reason: 'Customer paused it' }] });
  await assert.rejects(runUndo(dbMoved, pausePlan.plan, now), /changed since \(pause_reason\)/);
  const { data: still } = await dbMoved.from('email_accounts').select('*').eq('id', INBOX).maybeSingle();
  assert.equal(still.is_active, false);

  // 3. Another workspace's inbox with the same id is never touched
  const dbOther = createFakeSupabase({ email_accounts: [{ ...inboxPaused, workspace_id: OTHER }] });
  await assert.rejects(runUndo(dbOther, pausePlan.plan, now), (e: any) => e.code === 'NOT_FOUND');

  // 4. Clear error: puts the error text back, does not touch is_active
  const cleared = { ...inboxBefore, last_error: null };
  const clearPlan = planUndo(fixLog('inbox.clear_error', inboxBefore, cleared), now);
  assert.ok(clearPlan.ok && clearPlan.plan.turnsSendingBackOn === false);
  if (clearPlan.ok) {
    assert.deepEqual(clearPlan.plan.restore, { last_error: 'SMTP 535', last_sync_error: null });
    const db2 = createFakeSupabase({ email_accounts: [{ ...cleared }] });
    await runUndo(db2, clearPlan.plan, now);
    const { data } = await db2.from('email_accounts').select('*').eq('id', INBOX).maybeSingle();
    assert.equal(data.last_error, 'SMTP 535');
    assert.equal(data.is_active, true);
  }

  // 5. Webhook pause: back on, no updated_at column written
  const hookBefore = { id: HOOK, workspace_id: W, name: 'CRM sync', is_active: true };
  const hookPlan = planUndo(fixLog('webhook.pause', hookBefore, { ...hookBefore, is_active: false }), now);
  assert.ok(hookPlan.ok);
  if (hookPlan.ok) {
    const db3 = createFakeSupabase({ webhooks: [{ ...hookBefore, is_active: false }] });
    await runUndo(db3, hookPlan.plan, now);
    const { data } = await db3.from('webhooks').select('*').eq('id', HOOK).maybeSingle();
    assert.equal(data.is_active, true);
    assert.equal(data.updated_at, undefined);
  }

  // 6. Not undoable: verification retry, no-op fixes, too old, other actions, bad rows
  const retry = planUndo(fixLog('verification.retry', { id: INBOX }, { id: INBOX }), now);
  assert.ok(!retry.ok && retry.code === 'NOT_UNDOABLE' && /already ran its checks/.test(retry.message));
  const noop = planUndo({ ...fixLog('inbox.pause', inboxPaused, inboxPaused), after_state: { action: 'inbox.pause', target_id: INBOX, changed: false, row: inboxPaused } }, now);
  assert.ok(!noop.ok && noop.code === 'NO_CHANGE');
  const old = planUndo(fixLog('inbox.pause', inboxBefore, inboxPaused, { created_at: new Date(now.getTime() - UNDO_WINDOW_MS - 1000).toISOString() }), now);
  assert.ok(!old.ok && old.code === 'TOO_OLD');
  assert.ok(!planUndo({ ...fixLog('inbox.pause', inboxBefore, inboxPaused), action: 'admin.billing.override' }, now).ok);
  assert.ok(!planUndo({ ...fixLog('inbox.pause', inboxBefore, inboxPaused), target_workspace_id: null }, now).ok);

  // 7. Campaign settings: only the changed fields go back; never back to active
  const campBefore = { id: CAMP, workspace_id: W, name: 'December push', status: 'paused', send_window_start: '09:00', send_days: ['mon', 'tue'], track_opens: true, timezone: 'Asia/Kolkata' };
  const campAfter = { ...campBefore, send_window_start: '10:00', send_days: ['mon'], updated_at: hourAgo };
  const campLog: AuditLogRow = { id: LOG, action: 'admin.campaign.update', target_workspace_id: W, before_state: campBefore, after_state: campAfter, created_at: hourAgo };
  const campPlan = planUndo(campLog, now);
  assert.ok(campPlan.ok);
  if (campPlan.ok) {
    assert.deepEqual(Object.keys(campPlan.plan.restore).sort(), ['send_days', 'send_window_start']);
    assert.equal(campPlan.plan.needsPermission, 'impersonate.write');
    assert.match(campPlan.plan.label, /Put back 2 campaign settings on "December push"/);
    const db4 = createFakeSupabase({ campaigns: [{ ...campAfter }] });
    await runUndo(db4, campPlan.plan, now);
    const { data } = await db4.from('campaigns').select('*').eq('id', CAMP).maybeSingle();
    assert.equal(data.send_window_start, '09:00');
    assert.deepEqual(data.send_days, ['mon', 'tue']);
    assert.equal(data.track_opens, true);
  }
  const pausedActive = planUndo({ ...campLog, before_state: { ...campBefore, status: 'active' }, after_state: { ...campBefore, status: 'paused' } }, now);
  assert.ok(!pausedActive.ok && pausedActive.code === 'WOULD_LAUNCH');

  // 8. List labels
  const undone = new Set<string>([LOG]);
  assert.deepEqual(describeUndo(fixLog('inbox.pause', inboxBefore, inboxPaused), undone, now), { undoable: false, undone: true, reason: 'Already undone' });
  const d = describeUndo(fixLog('inbox.pause', inboxBefore, inboxPaused), new Set(), now)!;
  assert.equal(d.undoable, true);
  assert.equal(d.turnsSendingBackOn, true);
  assert.equal(describeUndo({ ...campLog, action: 'admin.ticket.inspect' }, new Set(), now), null);
  assert.equal(describeUndo(fixLog('verification.retry', { id: INBOX }, { id: INBOX }), new Set(), now)!.undoable, false);

  // 9. Wiring
  const route = fs.readFileSync('app/api/email/admin/audit/[logId]/undo/route.ts', 'utf8');
  assert.match(route, /stepUp: true/);
  assert.match(route, /perm: 'support.fix'/);
  assert.match(route, /requireTicketAndReason/);
  assert.match(route, /ALREADY_UNDONE/);
  assert.match(route, /roleHasAdminPermission\(adminCtx.role, plan.needsPermission\)/);
  assert.match(route, /undone_log_id: logId/);
  const list = fs.readFileSync('app/api/email/admin/audit/route.ts', 'utf8');
  assert.match(list, /describeUndo\(row, undoneIds, now\)/);
  const view = fs.readFileSync('components/email/admin/AdminAuditLogView.tsx', 'utf8');
  assert.match(view, /\/undo`/);
  assert.match(view, /STEP_UP_MFA_REQUIRED/);
  assert.match(view, /it can send again/);
  assert.ok(!/bg-popover/.test(view));

  console.log('ALL_ADMIN_UNDO_TESTS_PASS');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
