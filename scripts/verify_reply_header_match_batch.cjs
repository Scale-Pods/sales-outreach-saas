/**
 * Reply matching by Message-ID headers uses one query for In-Reply-To and all
 * References, and still prefers In-Reply-To, then the newest Reference.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_reply_header_match_batch.cjs
 */
require('tsx/cjs');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const { findMatchingSupabaseLead } = require('../lib/email/supabase-reply-sync.ts');
(async () => {
  const rows = [
    { id: 'old', workspace_id: 'w1', lead_id: 'L1', campaign_id: 'c1', root_message_id: '<r1@x>', last_message_id: '<a1@x>' },
    { id: 'new', workspace_id: 'w1', lead_id: 'L2', campaign_id: 'c1', root_message_id: '<r2@x>', last_message_id: '<a2@x>' },
    { id: 'irt', workspace_id: 'w1', lead_id: 'L3', campaign_id: 'c1', root_message_id: '<r3@x>', last_message_id: '<"q,uote"@x>' },
    { id: 'other-ws', workspace_id: 'w2', lead_id: 'L4', campaign_id: 'c9', root_message_id: '<z@x>', last_message_id: '<z@x>' },
  ];
  const db = createFakeSupabase({ campaign_leads: rows, leads: [], campaigns: [] });
  let queries = 0;
  const from = db.from.bind(db);
  db.from = (t) => { if (t === 'campaign_leads') queries++; return from(t); };
  const refs = Array.from({ length: 25 }, (_, i) => `<filler${i}@x>`).concat(['<r1@x>', '<a2@x>']).join(' ');

  let m = await findMatchingSupabaseLead(db, 'w1', { fromEmail: '', references: refs });
  assert.strictEqual(m.id, 'new'); assert.strictEqual(queries, 1);
  console.log('ok newest reference wins, one query for 27 references');

  // Only the oldest of the last 20 references matches: still one query.
  queries = 0;
  const oldestOnly = ['<r1@x>'].concat(Array.from({ length: 19 }, (_, i) => `<pad${i}@x>`)).join(' ');
  m = await findMatchingSupabaseLead(db, 'w1', { fromEmail: '', references: oldestOnly });
  assert.strictEqual(m.id, 'old'); assert.strictEqual(queries, 1, `${queries} queries`);
  console.log('ok match on the 20th reference takes one query');

  queries = 0;
  m = await findMatchingSupabaseLead(db, 'w1', { fromEmail: '', inReplyTo: '<"q,uote"@x>', references: refs });
  assert.strictEqual(m.id, 'irt'); assert.strictEqual(queries, 1);
  console.log('ok In-Reply-To (with quote and comma) beats References');

  queries = 0;
  m = await findMatchingSupabaseLead(db, 'w1', { fromEmail: '', inReplyTo: '<z@x>' });
  assert.strictEqual(m, null);
  console.log('ok another workspace never matches');
  console.log('4/4 header match checks passed');
})().catch((e) => { console.error('FAIL', e.message || e); process.exit(1); });
