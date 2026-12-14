import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { isPlatformAdmin } from '@/lib/admin/server';
import { getEmailEngineHealth } from '@/lib/email/health';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    let isAdmin = false;
    try {
      const { user } = await getSessionUser(request);
      if (user?.email && isPlatformAdmin(user.email)) {
        isAdmin = true;
      }
    } catch {
      isAdmin = false;
    }

    const health = await getEmailEngineHealth({
      includeDetails: isAdmin,
      triggerDeadMansSwitch: true,
    });

    return NextResponse.json(health, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return NextResponse.json(
      { ok: false, status: 'down', heartbeat_age_seconds: null },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
