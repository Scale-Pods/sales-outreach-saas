import { NextRequest, NextResponse } from 'next/server';
import { generateAuthUrl } from '@/lib/email/google';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, requireWorkspaceRole } from '@/lib/email/workspace';
import {
  OAUTH_BIND_COOKIE,
  isValidOAuthBindValue,
  newOAuthBindValue,
  signOAuthState,
} from '@/lib/email/google-auth';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const mode = searchParams.get('mode'); // 'json' or redirect
    const wantsJson = mode === 'json' || request.headers.get('accept')?.includes('application/json');
    const clientId = process.env.GCP_CLIENT_ID || '';

    // Bind the signed-in user, workspace AND this browser into an HMAC-signed state.
    // The browser value also goes into an httpOnly cookie; the callback requires both
    // to match, so a connect link started by someone else cannot attach an inbox here.
    const existingBind = request.cookies.get(OAUTH_BIND_COOKIE)?.value;
    const bind = isValidOAuthBindValue(existingBind) ? existingBind : newOAuthBindValue();

    let state: string | undefined;
    try {
      const { supabase, user } = await getSessionUser(request);
      if (user) {
        const workspace = await getActiveWorkspace(supabase, user);
        const roleGuard = await requireWorkspaceRole(
          supabase,
          workspace,
          user.id,
          ['owner', 'admin'],
          'Connecting a sending inbox'
        );
        if (!roleGuard.authorized) {
          const body = await roleGuard.response.json();
          return NextResponse.json({ ...body, url: null, clientId }, { status: 403 });
        }
        state = signOAuthState(user.id, workspace.id, 900, bind);
      }
    } catch (stateErr) {
      console.warn('Could not sign workspace state during Google OAuth init:', stateErr);
    }

    if (!state) {
      // No signed-in user: hand back the client id (used to show setup help) but no connect link.
      if (wantsJson) {
        return NextResponse.json(
          { url: null, clientId, error: 'Please sign in before connecting a Google inbox.' },
          { status: 401 }
        );
      }
      return NextResponse.json({ error: 'Please sign in before connecting a Google inbox.' }, { status: 401 });
    }

    const url = generateAuthUrl(state, request);
    const response = wantsJson ? NextResponse.json({ url, clientId }) : NextResponse.redirect(url);
    response.cookies.set(OAUTH_BIND_COOKIE, bind, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/email/auth',
      maxAge: 60 * 60,
    });
    return response;
  } catch (error: any) {
    console.error('Failed to initiate Google OAuth:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to initialize Google OAuth' },
      { status: 500 }
    );
  }
}
