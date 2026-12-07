import crypto from 'crypto';
import { getUnsubscribeSecret } from './config';

export function generateUnsubscribeToken(campaignId: string, leadId: string): string {
  const secret = getUnsubscribeSecret();
  const data = `${campaignId}:${leadId}`;
  const sig = crypto.createHmac('sha256', secret).update(data).digest('hex').substring(0, 16);
  return Buffer.from(`${data}:${sig}`).toString('base64url');
}

export function verifyUnsubscribeToken(
  token: string
): { campaignId: string; leadId: string } | null {
  try {
    if (!token || typeof token !== 'string') return null;
    // Reject non-canonical base64url encodings (trailing unused bits or whitespace/invalid chars)
    if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
    const rawBuf = Buffer.from(token, 'base64url');
    if (rawBuf.toString('base64url') !== token) return null;

    const decoded = rawBuf.toString('utf-8');
    const parts = decoded.split(':');
    if (parts.length !== 3) return null;
    const [campaignId, leadId, sig] = parts;
    if (!campaignId || !leadId || !sig) return null;
    const secret = getUnsubscribeSecret();
    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(`${campaignId}:${leadId}`)
      .digest('hex')
      .substring(0, 16);

    // Constant-time comparison against timing attacks
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }

    return { campaignId, leadId };
  } catch {
    return null;
  }
}
