import { NextRequest, NextResponse } from 'next/server';
import { generateAuthUrl } from '@/lib/email/google';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { signOAuthState } from '@/lib/email/google-auth';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const mode = searchParams.get('mode'); // 'json' or redirect
    let state = searchParams.get('state') || undefined;

    // Bind active Supabase user + workspace into HMAC-signed state so OAuth callback
    // never drops workspace persistence on cross-site redirects or cookie lags.
    try {
      const { supabase, user } = await getSessionUser(request);
      if (user) {
        const workspace = await getActiveWorkspace(supabase, user);
        state = signOAuthState(user.id, workspace.id);
      }
    } catch (stateErr) {
      console.warn('Could not sign workspace state during Google OAuth init:', stateErr);
    }

    const url = generateAuthUrl(state, request);
    const clientId = process.env.GCP_CLIENT_ID || '';

    if (mode === 'json' || request.headers.get('accept')?.includes('application/json')) {
      return NextResponse.json({ url, clientId });
    }

    return NextResponse.redirect(url);
  } catch (error: any) {
    console.error('Failed to initiate Google OAuth:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to initialize Google OAuth' },
      { status: 500 }
    );
  }
}
