import { NextRequest } from 'next/server';
import { constantTimeEqual } from './crypto';

/**
 * Verifies CRON_SECRET authentication in constant time via Authorization: Bearer <secret>
 * or x-cron-secret header. Prevents timing attacks on scheduled worker endpoints.
 */
export function isAuthorizedCronRequest(request: NextRequest): boolean {
  const configuredSecret = process.env.CRON_SECRET || process.env.NEXTAUTH_SECRET;
  if (!configuredSecret) {
    return false;
  }

  const authHeader = request.headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const providedToken = authHeader.substring(7).trim();
    if (constantTimeEqual(providedToken, configuredSecret)) {
      return true;
    }
  }

  const cronHeader = request.headers.get('x-cron-secret') || '';
  if (cronHeader && constantTimeEqual(cronHeader.trim(), configuredSecret)) {
    return true;
  }

  return false;
}
