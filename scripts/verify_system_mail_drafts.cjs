/**
 * Machine-written mail is never treated as a prospect and never gets an AI draft.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_system_mail_drafts.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');

let db;
let drafted = 0;
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  const real = require.cache[file] ? require.cache[file].exports : {};
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...real, ...exports } };
};
mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: db, user: { id: 'u1' } }) });
mock('lib/email/workspace.ts', { getActiveWorkspace: async () => ({ id: 'w1' }), handleWorkspaceError: () => null });
mock('lib/email/rate-limit.ts', { enforcePersistentRateLimit: async () => null, enforceRateLimit: () => null });
mock('lib/email/billing/quotas.ts', { requirePlanFeature: async () => null });
mock('lib/email/supabase-ai-copilot.ts', { generateReplyDraft: async () => { drafted++; return { id: 'd1', suggested_body: 'Hi' }; } });

const { detectSystemMail } = require(path.join(root, 'lib/email/system-mail.ts'));
const { POST } = require(path.join(root, 'app/api/email/unibox/threads/[threadKey]/ai-draft/route.ts'));
const { NextRequest } = require('next/server');

let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };
const thread = (inbound) => createFakeSupabase({
  messages: [
    { id: 'o1', workspace_id: 'w1', thread_key: 'k', direction: 'outbound', from_email: 'me@x.com', received_at: '2026-12-16T08:00:00Z' },
    { id: 'i1', workspace_id: 'w1', thread_key: 'k', direction: 'inbound', received_at: '2026-12-16T09:00:00Z', ...inbound },
  ],
});
const call = () => POST(new NextRequest('http://localhost/api/email/unibox/threads/k/ai-draft', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }), { params: Promise.resolve({ threadKey: 'k' }) });

(async () => {
  await t('Google recovery email notice is an account notice', () => {
    const v = detectSystemMail({ fromEmail: 'Google <no-reply@accounts.google.com>', subject: 'Recovery email verification', body: 'You can unsubscribe ... interested in more security tips?' });
    assert.strictEqual(v.kind, 'account_notice');
  });
  await t('Delivery Status Notification is a bounce', () => {
    assert.strictEqual(detectSystemMail({ fromEmail: 'mailer-daemon@googlemail.com', subject: 'Delivery Status Notification (Failure)' }).kind, 'bounce');
  });
  await t('a real prospect reply is not system mail', () => {
    assert.strictEqual(detectSystemMail({ fromEmail: 'sam@acme.com', subject: 'Re: quick idea', body: "Interested, let's talk. Please remove my colleague from the list." }).isSystem, false);
    assert.strictEqual(detectSystemMail({ fromEmail: 'security@acme.com', subject: 'Re: pentest offer', body: 'Sounds good' }).isSystem, false);
  });

  await t('drafting a reply to a bounce is refused with a plain reason', async () => {
    db = thread({ from_email: 'mailer-daemon@googlemail.com', subject: 'Delivery Status Notification (Failure)', body_text: 'Address not found' });
    drafted = 0;
    const res = await call();
    const json = await res.json();
    assert.strictEqual(res.status, 422);
    assert.strictEqual(json.code, 'SYSTEM_MAIL');
    assert.match(json.error, /delivery failure notice/);
    assert.strictEqual(drafted, 0);
  });
  await t('drafting a reply to a real prospect still works', async () => {
    db = thread({ from_email: 'sam@acme.com', subject: 'Re: quick idea', body_text: 'Tell me more' });
    drafted = 0;
    const res = await call();
    assert.strictEqual(res.status, 200);
    assert.strictEqual(drafted, 1);
  });

  console.log(`${ok}/5 system mail checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
