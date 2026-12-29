import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { safeApiError } from '@/lib/email/security';
import { answeringServer, configuredProviders, misnamedProviderSettings, missingProviderSettings } from '@/lib/lead-gen/keys';
import { developerEmails } from '@/lib/email/developer-view';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/lead-gen/providers: which providers are set up, so the page can say which aren't. */
export async function GET(request: NextRequest) {
  try {
    const { user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    return NextResponse.json({
      ok: true,
      configured: configuredProviders(),
      // variable names, so a set-up fault can be found from the screen; `admin` also shows them on the page
      missing: missingProviderSettings(),
      server: answeringServer(),
      misnamed: misnamedProviderSettings(),
      admin: developerEmails().includes((user.email || '').toLowerCase()),
    });
  } catch (err) {
    return safeApiError(err, { service: 'lead_gen', action: 'providers', fallbackMessage: 'Failed to load providers', request });
  }
}
