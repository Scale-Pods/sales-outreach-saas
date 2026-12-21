import { NextRequest, NextResponse } from 'next/server';
import { generateMicrosoftAuthUrl, isMicrosoftOAuthConfigured } from '@/lib/email/microsoft';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, requireWorkspaceRole } from '@/lib/email/workspace';
import {
  OAUTH_BIND_COOKIE,
  isValidOAuthBindValue,
  newOAuthBindValue,
  signOAuthState,
} from '@/lib/email/google-auth';

export const dynamic = 'force-dynamic';

/**
 * Starts the Microsoft (Outlook.com / Hotmail / Microsoft 365) inbox connection.
 * Same protection as the Google flow: the state is HMAC-signed with the user, the
 * workspace and a per-browser value that also sits in an httpOnly cookie.
 */
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const wantsJson =
      searchParams.get('mode') === 'json' || request.headers.get('accept')?.includes('application/json');

    if (!isMicrosoftOAuthConfigured()) {
      return NextResponse.json(
        {
          url: null,
          configured: false,
          error: 'Microsoft sign-in is not set up on this server yet (MICROSOFT_CLIENT_ID / MICROSOFT_CLIENT_SECRET).',
        },
        { status: 503 }
      );
    }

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
          return NextResponse.json({ ...body, url: null, configured: true }, { status: 403 });
        }
        state = signOAuthState(user.id, workspace.id, 900, bind);
      }
    } catch (stateErr) {
      console.warn('Could not sign workspace state during Microsoft OAuth init:', stateErr);
    }

    if (!state) {
      return NextResponse.json(
        { url: null, configured: true, error: 'Please sign in before connecting a Microsoft inbox.' },
        { status: 401 }
      );
    }

    const rawHint = searchParams.get('login_hint')?.trim().toLowerCase() || null;
    const loginHint = rawHint && /^[^@\s]{1,64}@[^@\s]{1,190}$/.test(rawHint) ? rawHint : null;
    const url = generateMicrosoftAuthUrl(state, request, { loginHint });
    const response = wantsJson
      ? NextResponse.json({ url, configured: true })
      : NextResponse.redirect(url);
    response.cookies.set(OAUTH_BIND_COOKIE, bind, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/email/auth',
      maxAge: 60 * 60,
    });
    return response;
  } catch (error: any) {
    console.error('Failed to initiate Microsoft OAuth:', error);
    return NextResponse.json({ error: 'Failed to start the Microsoft connection.' }, { status: 500 });
  }
}
