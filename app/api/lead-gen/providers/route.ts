import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { safeApiError } from '@/lib/email/security';
import { configuredProviders } from '@/lib/lead-gen/keys';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/lead-gen/providers: which providers are set up, so the page can say which aren't. */
export async function GET(request: NextRequest) {
  try {
    const { user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    return NextResponse.json({ ok: true, configured: configuredProviders() });
  } catch (err) {
    return safeApiError(err, { service: 'lead_gen', action: 'providers', fallbackMessage: 'Failed to load providers', request });
  }
}
