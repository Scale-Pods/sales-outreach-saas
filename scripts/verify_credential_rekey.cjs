/**
 * Re-encrypt old inbox logins (lib/email/credential-rekey.ts, lib/email/crypto.ts, migration 073).
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_credential_rekey.cjs
 */
require('tsx/cjs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');

process.env.ENCRYPTION_KEY = 'b'.repeat(64);
delete process.env.CREDENTIAL_LEGACY_KEY_FALLBACK;

const C = require(path.join(root, 'lib/email/crypto.ts'));
const R = require(path.join(root, 'lib/email/credential-rekey.ts'));

// Encrypt the way rows were written before ENCRYPTION_KEY was set (old built-in key).
const legacyKey = crypto.createHash('sha256').update('scalepods-outreach-secret-encryption-key-32chars!').digest();
const encryptLegacy = (plain) => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', legacyKey, iv);
  const enc = c.update(plain, 'utf8', 'hex') + c.final('hex');
  return `enc:gcm:${iv.toString('hex')}:${c.getAuthTag().toString('hex')}:${enc}`;
};
const otherKeyCipher = () => {
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = c.update('{"x":1}', 'utf8', 'hex') + c.final('hex');
  return `enc:gcm:${iv.toString('hex')}:${c.getAuthTag().toString('hex')}:${enc}`;
};

const vault = JSON.stringify({ smtp_password: 'hunter2', imap_password: 'hunter2' });
let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };

(async () => {
  await t('decryptCredentialDetailed says which key opened the value', () => {
    assert.deepStrictEqual(C.decryptCredentialDetailed(C.encryptCredential(vault)), { plain: vault, keyUsed: 'current' });
    assert.deepStrictEqual(C.decryptCredentialDetailed(encryptLegacy(vault)), { plain: vault, keyUsed: 'legacy' });
    assert.deepStrictEqual(C.decryptCredentialDetailed('raw-password'), { plain: 'raw-password', keyUsed: 'plaintext' });
    assert.deepStrictEqual(C.decryptCredentialDetailed(''), { plain: '', keyUsed: 'none' });
    assert.throws(() => C.decryptCredentialDetailed(otherKeyCipher()), C.CredentialDecryptionError);
  });

  await t('decryptCredential still reads old-key rows while the fallback is on (default)', () => {
    assert.strictEqual(C.isLegacyKeyFallbackEnabled(), true);
    assert.strictEqual(C.decryptCredential(encryptLegacy(vault)), vault);
  });

  await t('CREDENTIAL_LEGACY_KEY_FALLBACK=off stops trusting the old key, current rows still open', () => {
    for (const v of ['off', 'OFF', 'false', '0', 'no', 'disabled']) {
      process.env.CREDENTIAL_LEGACY_KEY_FALLBACK = v;
      assert.strictEqual(C.isLegacyKeyFallbackEnabled(), false, v);
      assert.throws(() => C.decryptCredential(encryptLegacy(vault)), C.CredentialDecryptionError);
      assert.strictEqual(C.decryptCredential(C.encryptCredential(vault)), vault);
    }
    delete process.env.CREDENTIAL_LEGACY_KEY_FALLBACK;
  });

  await t('the old key never applies to key versions above 1', () => {
    process.env.ENCRYPTION_KEY_V2 = 'c'.repeat(64);
    assert.throws(() => C.decryptCredentialDetailed(encryptLegacy(vault), 2), C.CredentialDecryptionError);
    delete process.env.ENCRYPTION_KEY_V2;
  });

  await t('plan: old-key and unencrypted values get a new value that opens with the configured key alone', () => {
    for (const stored of [encryptLegacy(vault), vault]) {
      const plan = R.planCredentialRekey(stored, 1);
      assert.strictEqual(plan.status, 'reencrypted');
      assert.strictEqual(plan.newKeyVersion, 1);
      assert.notStrictEqual(plan.newCipher, stored);
      assert.ok(!plan.newCipher.includes('hunter2'));
      assert.deepStrictEqual(C.decryptCredentialDetailed(plan.newCipher, 1, { allowLegacy: false }), { plain: vault, keyUsed: 'current' });
    }
    assert.deepStrictEqual(R.planCredentialRekey(C.encryptCredential(vault), 1), { status: 'current' });
    assert.deepStrictEqual(R.planCredentialRekey(otherKeyCipher(), 1), { status: 'unreadable' });
    assert.deepStrictEqual(R.planCredentialRekey('enc:gcm:broken', 1), { status: 'unreadable' });
    assert.deepStrictEqual(R.planCredentialRekey('', 1), { status: 'empty' });
  });

  await t('plan still moves old-key rows after the fallback is switched off', () => {
    process.env.CREDENTIAL_LEGACY_KEY_FALLBACK = 'off';
    assert.strictEqual(R.planCredentialRekey(encryptLegacy(vault), 1).status, 'reencrypted');
    delete process.env.CREDENTIAL_LEGACY_KEY_FALLBACK;
  });

  const seed = () => {
    const rows = {
      current: { id: 'a1', credentials_encrypted: C.encryptCredential(vault), key_version: 1, credentials_key_checked_at: null },
      legacy: { id: 'a2', credentials_encrypted: encryptLegacy(vault), key_version: 1, credentials_key_checked_at: null },
      plain: { id: 'a3', credentials_encrypted: 'app-password-123', key_version: 1, credentials_key_checked_at: null },
      broken: { id: 'a4', credentials_encrypted: otherKeyCipher(), key_version: 1, credentials_key_checked_at: null },
      done: { id: 'a5', credentials_encrypted: encryptLegacy(vault), key_version: 1, credentials_key_status: 'unreadable', credentials_key_checked_at: '2026-12-17T00:00:00Z' },
    };
    return { rows, db: createFakeSupabase({ email_accounts: Object.values(rows).map((r) => ({ ...r })) }) };
  };
  const byId = (db, id) => db.tables.email_accounts.find((r) => r.id === id);
  const now = new Date('2026-12-18T09:00:00Z');

  await t('run: each unchecked row gets a status; only old-key and unencrypted rows are rewritten', async () => {
    const { rows, db } = seed();
    const res = await R.reencryptStoredInboxLogins({ admin: db, now });
    assert.deepStrictEqual(res, { available: true, checked: 4, current: 1, reencrypted: 2, unreadable: 1, empty: 0, changedMeanwhile: 0, errors: 0 });
    assert.strictEqual(byId(db, 'a1').credentials_encrypted, rows.current.credentials_encrypted);
    assert.strictEqual(byId(db, 'a1').credentials_key_status, 'current');
    for (const [id, plain] of [['a2', vault], ['a3', 'app-password-123']]) {
      const r = byId(db, id);
      assert.strictEqual(r.credentials_key_status, 'reencrypted');
      assert.strictEqual(r.credentials_key_checked_at, now.toISOString());
      assert.strictEqual(C.decryptCredentialDetailed(r.credentials_encrypted, 1, { allowLegacy: false }).plain, plain);
    }
    assert.strictEqual(byId(db, 'a4').credentials_encrypted, rows.broken.credentials_encrypted, 'unreadable login left untouched');
    assert.strictEqual(byId(db, 'a4').credentials_key_status, 'unreadable');
    assert.strictEqual(byId(db, 'a5').credentials_encrypted, rows.done.credentials_encrypted, 'checked rows are skipped');
  });

  await t('run again: nothing left to do', async () => {
    const { db } = seed();
    await R.reencryptStoredInboxLogins({ admin: db, now });
    const res = await R.reencryptStoredInboxLogins({ admin: db, now });
    assert.strictEqual(res.checked, 0);
    assert.strictEqual(db.log.filter((l) => l.op === 'update').length, 4);
  });

  await t('a login changed in between (token refresh) is never overwritten', async () => {
    const { db } = seed();
    const realFrom = db.from.bind(db);
    let raced = false;
    db.from = (name) => {
      const b = realFrom(name);
      const realUpdate = b.update;
      b.update = (p) => {
        if (!raced && p.credentials_encrypted) {
          raced = true;
          byId(db, 'a2').credentials_encrypted = 'enc:gcm:refreshed-by-someone-else';
        }
        return realUpdate.call(b, p);
      };
      return b;
    };
    const res = await R.reencryptStoredInboxLogins({ admin: db, now });
    assert.strictEqual(res.changedMeanwhile, 1);
    assert.strictEqual(byId(db, 'a2').credentials_encrypted, 'enc:gcm:refreshed-by-someone-else');
    assert.strictEqual(byId(db, 'a2').credentials_key_checked_at, null);
  });

  await t('limit is respected and the next run picks up the rest', async () => {
    const { db } = seed();
    const r1 = await R.reencryptStoredInboxLogins({ admin: db, now, limit: 2 });
    assert.strictEqual(r1.checked, 2);
    const r2 = await R.reencryptStoredInboxLogins({ admin: db, now, limit: 2 });
    assert.strictEqual(r2.checked, 2);
  });

  await t('no configured key: nothing is touched', async () => {
    const { rows, db } = seed();
    const saved = { e: process.env.ENCRYPTION_KEY, n: process.env.NEXTAUTH_SECRET, u: process.env.UNSUBSCRIBE_SECRET };
    delete process.env.ENCRYPTION_KEY; delete process.env.NEXTAUTH_SECRET; delete process.env.UNSUBSCRIBE_SECRET;
    const origErr = console.error; console.error = () => {};
    const res = await R.reencryptStoredInboxLogins({ admin: db, now });
    console.error = origErr;
    Object.assign(process.env, { ENCRYPTION_KEY: saved.e });
    if (saved.n) process.env.NEXTAUTH_SECRET = saved.n;
    if (saved.u) process.env.UNSUBSCRIBE_SECRET = saved.u;
    assert.strictEqual(res.available, false);
    assert.strictEqual(res.reason, 'no_encryption_key');
    assert.strictEqual(byId(db, 'a2').credentials_encrypted, rows.legacy.credentials_encrypted);
    assert.strictEqual(db.log.filter((l) => l.op === 'update').length, 0);
  });

  await t('migration 073 not run yet: reports it and writes nothing', async () => {
    const db = {
      from: () => {
        const b = { select: () => b, is: () => b, order: () => b, limit: () => Promise.resolve({ data: null, error: { code: '42703', message: 'column email_accounts.credentials_key_checked_at does not exist' } }) };
        return b;
      },
    };
    const res = await R.reencryptStoredInboxLogins({ admin: db, now });
    assert.deepStrictEqual([res.available, res.reason], [false, 'migration_missing']);
  });

  console.log(`\n${ok}/12 checks passed`);
  if (ok !== 12) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
