import { NextResponse } from 'next/server';
import { clearWorkspaceCookie } from '@/lib/email/cookies';

export const dynamic = 'force-dynamic';

/**
 * Clears host-only workspace cookies on explicit user sign-out
 * so signing into another account in the same browser never triggers stale-workspace warnings.
 */
export async function POST() {
  const res = NextResponse.json({ success: true });
  clearWorkspaceCookie(res);
  return res;
}
