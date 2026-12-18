/**
 * One-time re-encryption of stored inbox logins (email_accounts.credentials_encrypted).
 *
 * Some old rows were encrypted with the built-in fallback key from before ENCRYPTION_KEY was set,
 * and some very old rows were stored unencrypted. The cron tick calls reencryptStoredInboxLogins()
 * a few rows at a time: each row not yet checked is opened, and if only the old key (or nothing)
 * protected it, it is encrypted again with the configured key. Every row ends up with a status:
 *   current      already on the configured key
 *   reencrypted  moved off the old key, or was unencrypted and now is encrypted
 *   unreadable   no key opens it (the inbox needs reconnecting anyway)
 *   empty        nothing stored
 * Once no row is unchecked, set CREDENTIAL_LEGACY_KEY_FALLBACK=off so the old key is no longer trusted.
 *
 * A database trigger (migration 073) clears the status whenever the stored login changes some other
 * way (reconnect, token refresh), so the row is checked again on a later tick.
 */
import {
  CredentialDecryptionError,
  decryptCredentialDetailed,
  encryptCredential,
  getCurrentKeyVersion,
} from './crypto';

export type CredentialKeyStatus = 'current' | 'reencrypted' | 'unreadable' | 'empty';

export interface CredentialRekeyResult {
  available: boolean;
  reason?: string;
  checked: number;
  current: number;
  reencrypted: number;
  unreadable: number;
  empty: number;
  changedMeanwhile: number;
  errors: number;
}

function emptyResult(available: boolean, reason?: string): CredentialRekeyResult {
  return {
    available,
    ...(reason ? { reason } : {}),
    checked: 0,
    current: 0,
    reencrypted: 0,
    unreadable: 0,
    empty: 0,
    changedMeanwhile: 0,
    errors: 0,
  };
}

function isMissingColumnError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  return code === '42703' || code === 'PGRST204' || /column/i.test(String(error.message || ''));
}

export interface PlannedRekey {
  status: CredentialKeyStatus;
  /** Set only when the stored value must be replaced. */
  newCipher?: string;
  newKeyVersion?: number;
}

/**
 * Decides what to do with one stored value. Never returns the plain login.
 */
export function planCredentialRekey(stored: string | null | undefined, keyVersion: number): PlannedRekey {
  let opened;
  try {
    opened = decryptCredentialDetailed(stored, keyVersion || 1, { allowLegacy: true });
  } catch (err) {
    if (err instanceof CredentialDecryptionError) return { status: 'unreadable' };
    throw err;
  }

  if (opened.keyUsed === 'none' || opened.plain === null || opened.plain === '') {
    return { status: 'empty' };
  }
  if (opened.keyUsed === 'current') {
    return { status: 'current' };
  }

  // 'legacy' or 'plaintext': encrypt again with the configured key.
  const targetVersion = opened.keyUsed === 'legacy' ? 1 : getCurrentKeyVersion();
  const newCipher = encryptCredential(opened.plain, targetVersion);
  if (!newCipher) return { status: 'unreadable' };

  // Prove the new value opens with the configured key alone before anything is written.
  const check = decryptCredentialDetailed(newCipher, targetVersion, { allowLegacy: false });
  if (check.keyUsed !== 'current' || check.plain !== opened.plain) {
    throw new Error('Re-encrypted credential did not round-trip');
  }

  return { status: 'reencrypted', newCipher, newKeyVersion: targetVersion };
}

export async function reencryptStoredInboxLogins(options: {
  admin: any;
  limit?: number;
  deadlineMs?: number;
  now?: Date;
}): Promise<CredentialRekeyResult> {
  const { admin } = options;
  const limit = Math.max(1, Math.min(options.limit ?? 25, 200));
  const nowIso = (options.now || new Date()).toISOString();

  // Without a configured key nothing can be moved; leave every row as it is.
  try {
    encryptCredential('key-probe');
  } catch {
    return emptyResult(false, 'no_encryption_key');
  }

  const { data: rows, error } = await admin
    .from('email_accounts')
    .select('id, credentials_encrypted, key_version')
    .is('credentials_key_checked_at', null)
    .order('id', { ascending: true })
    .limit(limit);

  if (error) {
    if (isMissingColumnError(error)) return emptyResult(false, 'migration_missing');
    throw new Error(`Could not read inbox logins: ${error.message || error}`);
  }

  const result = emptyResult(true);

  for (const row of rows || []) {
    if (options.deadlineMs && Date.now() > options.deadlineMs) break;

    let plan: PlannedRekey;
    try {
      plan = planCredentialRekey(row.credentials_encrypted, Number(row.key_version) || 1);
    } catch {
      result.errors++;
      continue;
    }

    const patch: Record<string, any> = {
      credentials_key_status: plan.status,
      credentials_key_checked_at: nowIso,
    };
    if (plan.newCipher) {
      patch.credentials_encrypted = plan.newCipher;
      patch.key_version = plan.newKeyVersion;
    }

    // Only write if the stored login is still the one that was read, so a reconnect or token
    // refresh that lands in between is never overwritten.
    let query = admin.from('email_accounts').update(patch).eq('id', row.id);
    query =
      row.credentials_encrypted === null || row.credentials_encrypted === undefined
        ? query.is('credentials_encrypted', null)
        : query.eq('credentials_encrypted', row.credentials_encrypted);
    const { data: updated, error: updateError } = await query.select('id');

    if (updateError) {
      result.errors++;
      continue;
    }
    if (!updated || updated.length === 0) {
      result.changedMeanwhile++;
      continue;
    }

    result.checked++;
    result[plan.status]++;
  }

  return result;
}
