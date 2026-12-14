import crypto from 'node:crypto';
import { getUnsubscribeSecret, getUnsubscribeVerificationSecrets } from './config';

export type NotificationTokenPurpose =
  | 'verify_notification_recipient'
  | 'stop_notification_alerts';

export interface NotificationTokenPayload {
  p: NotificationTokenPurpose;
  r: string; // recipient row id
  w: string; // workspace id
  e: string; // lowercase email
  iat: number; // issued at (epoch sec)
  exp?: number; // optional expiry (epoch sec)
}

function getSigningSecret(): string {
  const dedicated = process.env.NOTIFICATION_TOKEN_SECRET?.trim();
  if (dedicated) return dedicated;
  return getUnsubscribeSecret();
}

function getVerificationSecrets(): string[] {
  const dedicated = process.env.NOTIFICATION_TOKEN_SECRET?.trim();
  const base = getUnsubscribeVerificationSecrets();
  return dedicated ? Array.from(new Set([dedicated, ...base])) : base;
}

function signPayload(payloadB64: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length || ab.length === 0) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function hashNotificationToken(token: string): string {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

export function createRecipientVerificationToken(params: {
  recipientId: string;
  workspaceId: string;
  email: string;
  ttlSeconds?: number;
}): { token: string; tokenHash: string; expiresAtIso: string } {
  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = params.ttlSeconds ?? 7 * 24 * 60 * 60; // 7 days
  const exp = nowSec + ttl;
  const payload: NotificationTokenPayload = {
    p: 'verify_notification_recipient',
    r: params.recipientId,
    w: params.workspaceId,
    e: params.email.toLowerCase().trim(),
    iat: nowSec,
    exp,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64, getSigningSecret());
  const token = `${payloadB64}.${sig}`;
  return {
    token,
    tokenHash: hashNotificationToken(token),
    expiresAtIso: new Date(exp * 1000).toISOString(),
  };
}

export function createStopAlertsToken(params: {
  recipientId: string;
  workspaceId: string;
  email: string;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: NotificationTokenPayload = {
    p: 'stop_notification_alerts',
    r: params.recipientId,
    w: params.workspaceId,
    e: params.email.toLowerCase().trim(),
    iat: nowSec,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64, getSigningSecret());
  return `${payloadB64}.${sig}`;
}

export function verifyNotificationToken(
  token: string,
  expectedPurpose: NotificationTokenPurpose
): NotificationTokenPayload | null {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;

  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const secrets = getVerificationSecrets();
  const validSig = secrets.some((sec) => timingSafeEqualStr(providedSig, signPayload(payloadB64, sec)));
  if (!validSig) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as NotificationTokenPayload;

    if (!parsed || parsed.p !== expectedPurpose) return null;
    if (!parsed.r || !parsed.w || !parsed.e) return null;

    if (typeof parsed.exp === 'number') {
      const nowSec = Math.floor(Date.now() / 1000);
      if (nowSec > parsed.exp) return null;
    }

    return parsed;
  } catch {
    return null;
  }
}
