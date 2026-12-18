import crypto from 'crypto';

const ENCRYPTION_PREFIX = 'enc:gcm:';
const CURRENT_KEY_VERSION = 1;
const LEGACY_DEFAULT_SECRET = 'scalepods-outreach-secret-encryption-key-32chars!';

export class CredentialDecryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CredentialDecryptionError';
  }
}

export function getCurrentKeyVersion(): number {
  return CURRENT_KEY_VERSION;
}

/**
 * Resolves the 32-byte AES-256-GCM encryption key for a given key version.
 * Supports 64-char hex keys directly (exact 32 bytes) or derives 32 bytes via SHA-256.
 */
function resolveEncryptionKey(keyVersion: number = CURRENT_KEY_VERSION): Buffer {
  const versionedEnv =
    keyVersion > 1 ? process.env[`ENCRYPTION_KEY_V${keyVersion}`] : undefined;
  const rawKey =
    versionedEnv ||
    process.env.ENCRYPTION_KEY ||
    process.env.NEXTAUTH_SECRET ||
    process.env.UNSUBSCRIBE_SECRET;

  if (!rawKey) {
    throw new Error(
      'Server misconfiguration: ENCRYPTION_KEY environment variable is required for credential vault operations.'
    );
  }

  const trimmed = rawKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }

  return crypto.createHash('sha256').update(trimmed).digest();
}

function getLegacyFallbackKey(): Buffer {
  return crypto.createHash('sha256').update(LEGACY_DEFAULT_SECRET).digest();
}

/**
 * Constant-time string comparison safe against timing side-channel attacks.
 */
export function constantTimeEqual(a: string | undefined | null, b: string | undefined | null): boolean {
  if (!a || !b) return false;
  // Compare fixed-length SHA-256 digests so different-length secrets never throw or leak length.
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * Validates whether a string matches the authenticated AES-256-GCM ciphertext format:
 * enc:gcm:<24-char hex 12-byte IV>:<32-char hex 16-byte GCM tag>:<hex ciphertext>
 */
export function isEncryptedCredential(value: string | null | undefined): boolean {
  if (!value || typeof value !== 'string') return false;
  if (!value.startsWith(ENCRYPTION_PREFIX)) return false;
  const parts = value.substring(ENCRYPTION_PREFIX.length).split(':');
  if (parts.length !== 3) return false;
  const [ivHex, tagHex, cipherHex] = parts;
  return (
    /^[0-9a-fA-F]{24}$/.test(ivHex) &&
    /^[0-9a-fA-F]{32}$/.test(tagHex) &&
    /^[0-9a-fA-F]+$/.test(cipherHex) &&
    cipherHex.length > 0
  );
}

/**
 * Encrypts a sensitive string (password, token, JSON vault) using AES-256-GCM
 * with a unique cryptographically random 12-byte IV and 16-byte authTag.
 */
export function encryptCredential(
  plainText: string | null | undefined,
  keyVersion: number = CURRENT_KEY_VERSION
): string | null {
  if (plainText === null || plainText === undefined || plainText === '') {
    return plainText ?? null;
  }

  // Avoid double-encrypting valid GCM ciphertext
  if (typeof plainText === 'string' && isEncryptedCredential(plainText)) {
    return plainText;
  }

  try {
    const key = resolveEncryptionKey(keyVersion);
    const iv = crypto.randomBytes(12); // Standard 96-bit random IV per record
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

    let encrypted = cipher.update(plainText, 'utf8', 'hex');
    encrypted += cipher.final('hex');

    const authTag = cipher.getAuthTag().toString('hex');
    const ivHex = iv.toString('hex');

    return `${ENCRYPTION_PREFIX}${ivHex}:${authTag}:${encrypted}`;
  } catch (err: any) {
    console.error('Failed to encrypt credential:', err?.message || err);
    throw new Error('Credential encryption failed');
  }
}

function decryptWithBufferKey(ivHex: string, authTagHex: string, encryptedHex: string, key: Buffer): string {
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

/**
 * The old built-in key is only a read fallback for version 1 records written before ENCRYPTION_KEY
 * was set. Set CREDENTIAL_LEGACY_KEY_FALLBACK=off once every stored login has been re-encrypted
 * (see lib/email/credential-rekey.ts) to stop trusting it.
 */
export function isLegacyKeyFallbackEnabled(): boolean {
  const flag = (process.env.CREDENTIAL_LEGACY_KEY_FALLBACK || '').trim().toLowerCase();
  return !['off', 'false', '0', 'no', 'disabled'].includes(flag);
}

export type CredentialKeyUsed = 'none' | 'plaintext' | 'current' | 'legacy';

export interface DetailedDecryption {
  plain: string | null;
  keyUsed: CredentialKeyUsed;
}

/**
 * Like decryptCredential, but also says which key opened the value:
 * 'current' (the configured key), 'legacy' (the old built-in key), 'plaintext' (stored unencrypted)
 * or 'none' (empty). Throws CredentialDecryptionError when no allowed key works.
 */
export function decryptCredentialDetailed(
  cipherText: string | null | undefined,
  keyVersion: number = CURRENT_KEY_VERSION,
  options: { allowLegacy?: boolean } = {}
): DetailedDecryption {
  if (cipherText === null || cipherText === undefined || cipherText === '') {
    return { plain: cipherText ?? null, keyUsed: 'none' };
  }

  if (typeof cipherText !== 'string' || !cipherText.startsWith(ENCRYPTION_PREFIX)) {
    // Legacy non-prefixed string
    return { plain: cipherText as string, keyUsed: 'plaintext' };
  }

  const parts = cipherText.substring(ENCRYPTION_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new CredentialDecryptionError('Malformed encrypted credential envelope');
  }

  const [ivHex, authTagHex, encryptedHex] = parts;
  try {
    const primaryKey = resolveEncryptionKey(keyVersion);
    return { plain: decryptWithBufferKey(ivHex, authTagHex, encryptedHex, primaryKey), keyUsed: 'current' };
  } catch (primaryErr) {
    // Read-only migration fallback ONLY for version 1 records created prior to ENCRYPTION_KEY provisioning
    const allowLegacy = options.allowLegacy ?? isLegacyKeyFallbackEnabled();
    if (keyVersion === 1 && allowLegacy) {
      try {
        return {
          plain: decryptWithBufferKey(ivHex, authTagHex, encryptedHex, getLegacyFallbackKey()),
          keyUsed: 'legacy',
        };
      } catch (_) {}
    }
    throw new CredentialDecryptionError('AES-256-GCM credential decryption failed (invalid key or tampered tag)');
  }
}

/**
 * Decrypts a sensitive string using AES-256-GCM.
 * Never returns malformed enc:gcm:* ciphertext as fake plaintext.
 */
export function decryptCredential(
  cipherText: string | null | undefined,
  keyVersion: number = CURRENT_KEY_VERSION
): string | null {
  return decryptCredentialDetailed(cipherText, keyVersion).plain;
}

/**
 * Encrypts a structured credentials object into an AES-256-GCM string.
 */
export function encryptCredentialVault(
  payload: Record<string, any>,
  keyVersion: number = CURRENT_KEY_VERSION
): string {
  const encrypted = encryptCredential(JSON.stringify(payload), keyVersion);
  if (!encrypted) {
    throw new Error('Failed to encrypt non-empty credential vault');
  }
  return encrypted;
}

/**
 * Decrypts an AES-256-GCM vault string back into a typed credentials object.
 */
export function decryptCredentialVault<T = Record<string, any>>(
  cipherText: string | null | undefined,
  keyVersion: number = CURRENT_KEY_VERSION
): T {
  const plain = decryptCredential(cipherText, keyVersion);
  if (!plain) return {} as T;
  try {
    return JSON.parse(plain) as T;
  } catch {
    throw new CredentialDecryptionError('Decrypted vault payload is not valid JSON');
  }
}
