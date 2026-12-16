/**
 * IMAP sync reads mail by UID, oldest first, and never skips mail that arrives
 * while it is still catching up.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_imap_uid_sync.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');

let db;
let mailbox; // { uidValidity, messages: [{uid, from, subject, date}] }
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  const real = require.cache[file] ? require.cache[file].exports : {};
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...real, ...exports } };
};
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/ssrf.ts', { assertSafeMailServerHost: async () => {}, validateMailServerHost: () => null, mailTlsRejectUnauthorized: () => true });
mock('lib/email/crypto.ts', { decryptCredential: () => JSON.stringify({ imap_pass: 'pw', smtp_pass: 'pw' }), encryptCredential: (x) => x });

function fakeClient() {
  const sorted = () => [...mailbox.messages].sort((a, b) => a.uid - b.uid);
  return {
    async connect() {},
    async logout() {},
    async getMailboxLock() {
      this.mailbox = { exists: mailbox.messages.length, uidValidity: BigInt(mailbox.uidValidity), uidNext: Math.max(0, ...mailbox.messages.map((m) => m.uid)) + 1 };
      return { release() {} };
    },
    async search(q, opts) {
      assert.ok(opts && opts.uid, 'search by uid');
      const all = sorted();
      if (q.since) return all.filter((m) => m.date >= q.since).map((m) => m.uid);
      if (q.uid) {
        const lo = Number(q.uid.split(':')[0]);
        const hits = all.filter((m) => m.uid >= lo).map((m) => m.uid);
        return hits.length ? hits : all.length ? [all[all.length - 1].uid] : []; // IMAP "N:*" quirk
      }
      return [];
    },
    async *fetch(range, _q, opts) {
      assert.ok(opts && opts.uid, 'fetch by uid');
      const want = new Set(String(range).split(',').map(Number));
      for (const m of sorted()) {
        if (!want.has(m.uid)) continue;
        fetched.push(m.uid);
        yield {
          uid: m.uid,
          internalDate: m.date,
          envelope: { from: [{ name: '', address: m.from }], subject: m.subject, messageId: `<u${m.uid}@x>`, date: m.date },
          source: Buffer.from(`From: ${m.from}\r\nSubject: ${m.subject}\r\nMessage-ID: <u${m.uid}@x>\r\n\r\nhello ${m.uid}\r\n`),
        };
      }
    },
  };
}
let fetched = [];
mock('lib/email/smtp-imap.ts', { createSafeImapClient: () => fakeClient() });

const { runSupabaseReplySync, planImapUidBatch, parseImapUidCursor } = require(path.join(root, 'lib/email/supabase-reply-sync.ts'));

let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };
const day = (d) => new Date(Date.now() - d * 86400_000);
const msgs = (from, to, ageDays = 1) => Array.from({ length: to - from + 1 }, (_, i) => ({ uid: from + i, from: `p${from + i}@ext.com`, subject: `S${from + i}`, date: day(ageDays) }));
const account = (cursor) => ({
  id: 'a1', workspace_id: 'w1', email: 'me@mybox.com', auth_type: 'smtp', provider: 'smtp', imap_host: 'imap.mybox.com', imap_port: 993,
  imap_enabled: true, credentials_encrypted: 'x', status: 'active', connection_status: 'connected', is_active: true,
  last_synced_at: day(2).toISOString(), gmail_history_id: cursor,
});
const seed = (cursor) => createFakeSupabase({ email_accounts: [account(cursor)], messages: [], workspace_ai_settings: [], leads: [], campaign_leads: [], email_accounts_x: [] });
const sync = () => runSupabaseReplySync({ accountId: 'a1', limitPerAccount: 5, perAccountTimeoutMs: 30_000 });

(async () => {
  await t('cursor helpers', () => {
    assert.deepStrictEqual(parseImapUidCursor('imap_uid:7:42'), { uidValidity: '7', lastUid: 42 });
    assert.strictEqual(parseImapUidCursor('imap_backfill:3:4'), null);
    const p = planImapUidBatch({ uidValidity: '7', lastUid: 10, pendingUids: [9, 13, 11, 12, 11], limit: 2 });
    assert.deepStrictEqual(p.batch, [11, 12]);
    assert.strictEqual(p.nextCursor, 'imap_uid:7:12');
    assert.strictEqual(p.hasMore, true);
    const none = planImapUidBatch({ uidValidity: '7', lastUid: 20, pendingUids: [20], limit: 5 });
    assert.deepStrictEqual(none.batch, []);
    assert.strictEqual(none.nextCursor, 'imap_uid:7:20');
  });

  await t('first sync starts at the oldest mail in the window and moves forward in batches', async () => {
    mailbox = { uidValidity: 7, messages: [...msgs(1, 3, 30), ...msgs(4, 15, 1)] }; // 1-3 are older than the window
    db = seed(null); fetched = [];
    const r = await sync();
    assert.ok(r.success !== false, JSON.stringify(r).slice(0, 300));
    assert.deepStrictEqual(fetched, [4, 5, 6, 7, 8]);
    assert.strictEqual(db.tables.email_accounts[0].gmail_history_id, 'imap_uid:7:8');
  });

  await t('mail arriving mid catch-up is still read, in order', async () => {
    mailbox.messages.push(...msgs(16, 18, 0));
    fetched = [];
    await sync(); // 9-13
    await sync(); // 14-18
    assert.deepStrictEqual(fetched, [9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
    fetched = [];
    await sync();
    assert.deepStrictEqual(fetched, [], 'nothing new: the newest message is not re-read');
    assert.strictEqual(db.tables.email_accounts[0].gmail_history_id, 'imap_uid:7:18');
    const stored = new Set(db.tables.messages.map((m) => m.message_id));
    for (let u = 4; u <= 18; u++) assert.ok(stored.has(`<u${u}@x>`), `message ${u} stored`);
  });

  await t('an older backfill cursor switches over without losing mail', async () => {
    mailbox = { uidValidity: 9, messages: msgs(1, 6, 1) };
    db = seed(`imap_backfill:3:${Math.floor(day(3).getTime() / 1000)}`); fetched = [];
    await sync();
    assert.deepStrictEqual(fetched, [1, 2, 3, 4, 5]);
  });

  await t('a renumbered mailbox starts again from the window', async () => {
    mailbox = { uidValidity: 10, messages: msgs(100, 102, 1) };
    db = seed('imap_uid:9:6'); fetched = [];
    await sync();
    assert.deepStrictEqual(fetched, [100, 101, 102]);
    assert.strictEqual(db.tables.email_accounts[0].gmail_history_id, 'imap_uid:10:102');
  });

  console.log(`${ok}/5 IMAP sync checks passed`);
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
