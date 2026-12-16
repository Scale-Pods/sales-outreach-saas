/**
 * Unibox thread list: each thread's latest reply is found even when the page's
 * threads hold more than 1,000 replies, without loading every reply body.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_unibox_latest_inbound.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
let db;
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  const real = require(file);
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...real, ...exports } };
};
mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: db, user: { id: 'u1' } }) });
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/workspace.ts', { getActiveWorkspace: async () => ({ id: 'w1', owner_id: 'u1' }) });
mock('lib/email/workspace-users.ts', { resolveWorkspaceUsers: async () => new Map() });
const { NextRequest } = require('next/server');
const { GET } = require(path.join(root, 'app/api/email/unibox/threads/route.ts'));
const iso = (m) => new Date(Date.UTC(2026, 11, 15, 0, m)).toISOString();
(async () => {
  const messages = [];
  // T1: 1,200 replies, newest message is a reply.
  for (let i = 0; i < 1200; i++) messages.push({ id: `T1-${i}`, workspace_id: 'w1', thread_key: 'T1', direction: 'inbound', from_email: 'a@x.com', to_email: 'me@y.com', subject: 'Hi', body_text: `reply ${i}`, received_at: iso(100 + i) });
  // T2: one old reply, then our follow-up is the newest message.
  messages.push({ id: 'T2-in', workspace_id: 'w1', thread_key: 'T2', direction: 'inbound', from_email: 'b@x.com', to_email: 'me@y.com', subject: 'Re', body_text: 'old reply from b', received_at: iso(1) });
  messages.push({ id: 'T2-out', workspace_id: 'w1', thread_key: 'T2', direction: 'outbound', from_email: 'me@y.com', to_email: 'b@x.com', subject: 'Re', body_text: 'our follow-up', received_at: iso(2000) });
  // T3: we wrote, no reply yet.
  messages.push({ id: 'T3-out', workspace_id: 'w1', thread_key: 'T3', direction: 'outbound', from_email: 'me@y.com', to_email: 'c@x.com', subject: 'Hello', body_text: 'first touch', received_at: iso(5) });
  const page = [
    { thread_key: 'T1', latest_message_id: 'T1-1199', latest_received_at: iso(1299), unread_count: 0, total_messages: 1200, crm_status: 'lead', total_threads: 3 },
    { thread_key: 'T2', latest_message_id: 'T2-out', latest_received_at: iso(2000), unread_count: 0, total_messages: 2, crm_status: 'lead', total_threads: 3 },
    { thread_key: 'T3', latest_message_id: 'T3-out', latest_received_at: iso(5), unread_count: 0, total_messages: 1, crm_status: 'lead', total_threads: 3 },
  ];
  let inboundQueries = 0;
  db = createFakeSupabase(
    { messages, workspace_members: [], ai_reply_drafts: [] },
    { get_unibox_threads_page: () => ({ data: page, error: null }), get_unibox_folder_counts: () => ({ data: [{ total_threads: 3 }], error: null }) },
    { maxRows: 1000 }
  );
  const origFrom = db.from.bind(db);
  db.from = (t) => { const b = origFrom(t); if (t === 'messages') { const eq = b.eq.bind(b); b.eq = (c, v) => { if (c === 'direction' && v === 'inbound') inboundQueries++; return eq(c, v); }; } return b; };
  const res = await GET(new NextRequest('http://l/api/email/unibox/threads?range=all'));
  const body = await res.json();
  assert.strictEqual(res.status, 200, JSON.stringify(body).slice(0, 300));
  const byKey = Object.fromEntries(body.threads.map((t) => [t.thread_key, t]));
  assert.strictEqual(byKey.T1.last_inbound_message.id, 'T1-1199');
  console.log('ok thread whose newest message is a reply');
  assert.ok(byKey.T2.last_inbound_message, 'T2 lost its reply');
  assert.strictEqual(byKey.T2.last_inbound_message.snippet, 'old reply from b');
  console.log('ok older reply found behind our follow-up');
  assert.strictEqual(byKey.T3.has_inbound, false);
  console.log('ok thread with no reply');
  assert.ok(inboundQueries <= 2, `ran ${inboundQueries} reply lookups`);
  console.log('ok only threads without a newest reply are looked up');
  console.log('4/4 unibox latest-reply checks passed');
})().catch((e) => { console.error('FAIL', e.message || e); process.exit(1); });
