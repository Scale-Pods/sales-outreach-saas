/**
 * Offline checks for reading an original email back from its mailbox: a sender-chosen Message-ID
 * must never open a different email. Run: node scripts/test_original_message.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

const eml = (id, subject) => `Message-ID: ${id}\r\nFrom: a@lead.com\r\nTo: me@x.com\r\nSubject: ${subject}\r\n\r\nhi\r\n`;
const queries = [];
let found = eml('<real@lead.com>', 'Real');

mock('lib/email/supabase-dispatch.ts', { buildInternalAccountRecord: () => ({ auth_type: 'password', imap_password: 'pw' }) });
mock('lib/email/microsoft.ts', { ensureFreshMicrosoftToken: async () => ({}) });
mock('lib/email/ssrf.ts', { assertSafeMailServerHost: async () => {} });
mock('lib/email/google-auth.ts', {
  getFreshGmailClientForAccount: async () => ({
    gmail: {
      users: {
        messages: {
          list: async ({ q }) => {
            queries.push(q);
            return { data: { messages: [{ id: 'g1' }] } };
          },
          get: async () => ({ data: { raw: Buffer.from(found).toString('base64url') } }),
        },
      },
    },
  }),
});
mock('lib/email/smtp-imap.ts', {
  createSafeImapClient: () => ({
    connect: async () => {},
    list: async () => [],
    getMailboxLock: async () => ({ release() {} }),
    search: async () => [1],
    fetchOne: async () => ({ source: Buffer.from(found) }),
    logout: async () => {},
  }),
});

const { fetchOriginalMessage, isSearchableId, OriginalUnavailableError } = require(path.join(root, 'lib/email/original-message.ts'));
const gmail = { provider: 'google_oauth', email: 'me@x.com' };
const imap = { provider: 'custom_imap_smtp', email: 'me@x.com' };

let passed = 0;
const test = async (name, fn) => {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
};

(async () => {
  await test('ordinary ids are searched for, search words are not', () => {
    for (const ok of ['<CAF+a=b_c.1@mail.gmail.com>', '<a{1}|~!#$%&\'*+-/=?^`@[1.2.3.4]>']) assert.ok(isSearchableId(ok), ok);
    for (const bad of ['<x@y OR from:boss>', '<"x"@y>', '<a(b)@y>', '<>', '']) assert.ok(!isSearchableId(bad), bad);
  });
  await test('Gmail: the email asked for opens', async () => {
    assert.equal((await fetchOriginalMessage(gmail, '<real@lead.com>')).subject, 'Real');
    assert.equal(queries.at(-1), 'rfc822msgid:real@lead.com');
  });
  await test('Gmail: a crafted id is never put into the search', async () => {
    const before = queries.length;
    await assert.rejects(fetchOriginalMessage(gmail, '<x@y OR subject:password>'), OriginalUnavailableError);
    assert.equal(queries.length, before);
  });
  await test('IMAP: a partial header match does not open another email', async () => {
    found = eml('<other-real@lead.com>', 'Someone else');
    await assert.rejects(fetchOriginalMessage(imap, 'real@lead.com'), OriginalUnavailableError);
    found = eml('<Real@Lead.com>', 'Real');
    assert.equal((await fetchOriginalMessage(imap, '<real@lead.com>')).subject, 'Real');
  });
  await test('an email without its own Message-ID still opens', async () => {
    found = 'From: a@lead.com\r\nSubject: No id\r\n\r\nhi\r\n';
    assert.equal((await fetchOriginalMessage(imap, '<imap-4@me@x.com>')).subject, 'No id');
  });
  console.log(`\n${passed} passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
