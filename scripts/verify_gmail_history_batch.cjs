/**
 * Gmail sync must not skip mail when an inbox gets a lot at once.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_gmail_history_batch.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { selectGmailHistoryBatch } = require(path.join(__dirname, '..', 'lib/email/supabase-reply-sync.ts'));

const recs = (n, per = 1, start = 1000) =>
  Array.from({ length: n }, (_, i) => ({ id: String(start + i), messageIds: Array.from({ length: per }, (_, j) => `m${start + i}_${j}`) }));
let ok = 0;
const t = (name, fn) => { fn(); ok++; console.log('ok', name); };

t('quiet inbox: takes everything and jumps to the mailbox cursor', () => {
  const r = selectGmailHistoryBatch(recs(3), { maxMessages: 100, moreOnServer: false, mailboxHistoryId: '9999' });
  assert.strictEqual(r.messageIds.length, 3);
  assert.strictEqual(r.resumeHistoryId, '9999');
  assert.strictEqual(r.truncated, false);
});
t('more pages on the server: stops at the last record read, not the mailbox cursor', () => {
  const r = selectGmailHistoryBatch(recs(500), { maxMessages: 1000, moreOnServer: true, mailboxHistoryId: '9999' });
  assert.strictEqual(r.resumeHistoryId, '1499');
  assert.strictEqual(r.truncated, true);
});
t('too many messages for one sync: stops at a whole record and resumes there', () => {
  const r = selectGmailHistoryBatch(recs(10, 3), { maxMessages: 10, moreOnServer: false, mailboxHistoryId: '9999' });
  assert.strictEqual(r.messageIds.length, 9);
  assert.strictEqual(r.resumeHistoryId, '1002');
  const next = selectGmailHistoryBatch(recs(7, 3, 1003), { maxMessages: 10, moreOnServer: false, mailboxHistoryId: '9999' });
  assert.deepStrictEqual(next.messageIds.slice(0, 1), ['m1003_0']);
});
t('one huge record is still taken so the sync always moves forward', () => {
  const r = selectGmailHistoryBatch(recs(2, 50), { maxMessages: 10, moreOnServer: false });
  assert.strictEqual(r.messageIds.length, 50);
  assert.strictEqual(r.resumeHistoryId, '1000');
});
t('a message listed twice is processed once', () => {
  const r = selectGmailHistoryBatch([{ id: '1', messageIds: ['a'] }, { id: '2', messageIds: ['a', 'b'] }], { maxMessages: 10, moreOnServer: false, mailboxHistoryId: '5' });
  assert.deepStrictEqual(r.messageIds, ['a', 'b']);
});
t('no new mail keeps the mailbox cursor', () => {
  const r = selectGmailHistoryBatch([], { maxMessages: 10, moreOnServer: false, mailboxHistoryId: '77' });
  assert.strictEqual(r.resumeHistoryId, '77');
});
console.log(`${ok}/6 Gmail history checks passed`);
