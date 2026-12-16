/**
 * AI copilot "move leads to campaign": skips blocklisted/unsubscribed, enrolls as pending and due.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_ai_move_leads.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
let db;
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  const real = require.cache[file] ? require.cache[file].exports : {};
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...real, ...exports } };
};
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/audit-log.ts', { recordAuditLog: async () => {} });
const { executeCrossChannelPendingAction } = require(path.join(root, 'lib/email/ai-cross-channel-tools.ts'));

const run = (leadIds) =>
  executeCrossChannelPendingAction({
    action: { type: 'move_leads_to_campaign', target_campaign_id: 'c1', target_campaign_name: 'T', lead_ids: leadIds, lead_emails: [], diff_preview: [], summary: 's' },
    workspaceId: 'w1', userId: 'u1', sessionId: 's', messageId: 'm',
  });
let ok = 0;
(async () => {
  db = createFakeSupabase({
    campaigns: [{ id: 'c1', workspace_id: 'w1', name: 'T' }],
    leads: [
      { id: 'a', workspace_id: 'w1', email: 'ok@acme.com' },
      { id: 'b', workspace_id: 'w1', email: 'gone@acme.com' },
      { id: 'c', workspace_id: 'w1', email: 'x@blocked.io' },
      { id: 'z', workspace_id: 'w2', email: 'other@acme.com' },
    ],
    campaign_leads: [],
    global_blocklist: [
      { id: 'b1', workspace_id: 'w1', value: 'gone@acme.com', resubscribed_at: null },
      { id: 'b2', workspace_id: 'w1', value: 'blocked.io', resubscribed_at: null },
    ],
    audit_logs: [], ai_action_logs: [],
  });
  try { await run(['a', 'b', 'c', 'z']); } catch (e) { if (!/audit|log/i.test(String(e))) throw e; }
  const rows = db.tables.campaign_leads;
  assert.deepStrictEqual(rows.map((r) => r.lead_id), ['a']);
  assert.strictEqual(rows[0].status, 'pending');
  assert.strictEqual(rows[0].workspace_id, 'w1');
  assert.ok(rows[0].next_send_at);
  ok++; console.log('ok only the allowed lead is enrolled, as pending and due');

  db.tables.campaign_leads = [];
  await assert.rejects(run(['b', 'c']), /blocklist or unsubscribed/);
  assert.strictEqual(db.tables.campaign_leads.length, 0);
  ok++; console.log('ok all-blocked selection is refused with a clear message');
  console.log(`${ok}/2 AI move-leads checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
