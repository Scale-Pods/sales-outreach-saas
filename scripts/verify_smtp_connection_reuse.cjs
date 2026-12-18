/**
 * Sending reuses one mail connection per mailbox, drops it on error, and opens
 * a fresh one after an idle gap. SMTP_CONNECTION_REUSE=off opens one per send.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_smtp_connection_reuse.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');

const created = [];
const nodemailer = require('nodemailer');
nodemailer.createTransport = (config) => {
  const t = {
    config,
    sent: 0,
    closed: false,
    failNext: false,
    async sendMail(mail) {
      if (this.closed) throw new Error('used after close');
      if (this.failNext) { this.failNext = false; throw Object.assign(new Error('Connection closed'), { code: 'ECONNECTION' }); }
      this.sent++;
      return { messageId: `<m${this.sent}@test>`, accepted: [mail.to] };
    },
    close() { this.closed = true; },
  };
  created.push(t);
  return t;
};
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  const real = require(file);
  require.cache[file].exports = { ...real, ...exports };
};
mock('lib/email/ssrf.ts', { assertSafeMailServerHost: async () => {} });

const smtp = require(path.join(root, 'lib/email/smtp-imap.ts'));
const { sendEmailViaSmtp, closeAllPooledSmtpTransports, pooledSmtpMailboxCount } = smtp;

const account = (email, pass = 'app-pass') => ({ email, smtp_host: 'smtp.example.com', smtp_port: 465, smtp_password: pass, name: 'Sam' });
const send = (acc, to = 'lead@acme.com') => sendEmailViaSmtp({ account: acc, to, subject: 'Hi', body: '<p>Hi</p>' });

let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };

(async () => {
  await t('three sends from one mailbox use one pooled connection', async () => {
    created.length = 0;
    const a = account('sam@acme.com');
    for (const to of ['a@x.com', 'b@x.com', 'c@x.com']) await send(a, to);
    assert.strictEqual(created.length, 1);
    assert.strictEqual(created[0].sent, 3);
    assert.strictEqual(created[0].config.pool, true);
    assert.strictEqual(created[0].config.maxConnections, 1);
    closeAllPooledSmtpTransports();
    assert.strictEqual(created[0].closed, true);
    assert.strictEqual(pooledSmtpMailboxCount(), 0);
  });

  await t('two mailboxes, or a changed password, get their own connection', async () => {
    created.length = 0;
    await send(account('sam@acme.com'));
    await send(account('pat@acme.com'));
    await send(account('sam@acme.com', 'new-pass'));
    await send(account('sam@acme.com'));
    assert.strictEqual(created.length, 3);
    closeAllPooledSmtpTransports();
  });

  await t('an error closes the connection, is not retried, and the next send opens a new one', async () => {
    created.length = 0;
    const a = account('sam@acme.com');
    await send(a);
    created[0].failNext = true;
    await assert.rejects(() => send(a), /Connection closed/);
    assert.strictEqual(created[0].closed, true);
    assert.strictEqual(created[0].sent, 1);
    await send(a);
    assert.strictEqual(created.length, 2);
    assert.strictEqual(created[1].sent, 1);
    closeAllPooledSmtpTransports();
  });

  await t('a connection idle past 30s (paused instance) is replaced, not reused', async () => {
    created.length = 0;
    const a = account('sam@acme.com');
    const realNow = Date.now;
    await send(a);
    Date.now = () => realNow() + 31_000;
    try { await send(a); } finally { Date.now = realNow; }
    assert.strictEqual(created.length, 2);
    assert.strictEqual(created[0].closed, true);
    closeAllPooledSmtpTransports();
  });

  await t('SMTP_CONNECTION_REUSE=off opens and closes a connection per send', async () => {
    created.length = 0;
    process.env.SMTP_CONNECTION_REUSE = 'off';
    try {
      const a = account('sam@acme.com');
      await send(a); await send(a);
    } finally { delete process.env.SMTP_CONNECTION_REUSE; }
    assert.strictEqual(created.length, 2);
    assert.ok(created.every((c) => c.closed && !c.config.pool));
    assert.strictEqual(pooledSmtpMailboxCount(), 0);
  });

  console.log(`\n${ok}/5 connection reuse checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
