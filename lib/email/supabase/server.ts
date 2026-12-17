import crypto from 'crypto';
import { cache } from 'react';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { User, SupabaseClient } from '@supabase/supabase-js';
import { seedWorkspaceUserCache } from '@/lib/email/workspace-users';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { developerViewForEmail, logDeveloperChange, type DeveloperView } from '@/lib/email/developer-view';

function buildUserFromClaims(claims: Record<string, any> | null | undefined): User | null {
  const sub = typeof claims?.sub === 'string' ? claims.sub : '';
  if (!sub) return null;
  const email = typeof claims?.email === 'string' ? claims.email : undefined;
  const userMeta =
    claims?.user_metadata && typeof claims.user_metadata === 'object' ? claims.user_metadata : {};
  const appMeta =
    claims?.app_metadata && typeof claims.app_metadata === 'object' ? claims.app_metadata : {};

  seedWorkspaceUserCache(sub, email, userMeta?.full_name);

  return {
    id: sub,
    email,
    app_metadata: appMeta,
    user_metadata: userMeta,
    aud: typeof claims?.aud === 'string' ? claims.aud : 'authenticated',
    created_at: '',
  } as User;
}

function verifyMiddlewareUser(request?: Request): User | null {
  if (!request) return null;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!secret) return null;

  const uid = request.headers.get('x-sp-auth-uid');
  const email = request.headers.get('x-sp-auth-email') || '';
  const expStr = request.headers.get('x-sp-auth-exp');
  const sig = request.headers.get('x-sp-auth-sig');
  if (!uid || !expStr || !sig) return null;

  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now() || exp > Date.now() + 10000) {
    return null;
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(`${uid}:${email}:${expStr}`)
    .digest('hex');

  if (sig.length !== expectedHex.length) return null;
  try {
    const valid = crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expectedHex, 'hex'));
    if (!valid) return null;
    seedWorkspaceUserCache(uid, email);
    return {
      id: uid,
      email: email || undefined,
      app_metadata: {},
      user_metadata: {},
      aud: 'authenticated',
      created_at: '',
    } as User;
  } catch {
    return null;
  }
}

export async function createClient(token?: string) {
  const cookieStore = await cookies();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    throw new Error('Missing Supabase URL or Publishable Key in server environment');
  }

  return createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            const { domain: _omitDomain, ...safeOptions } = options || {};
            cookieStore.set(name, value, {
              ...safeOptions,
              path: safeOptions?.path || '/',
              sameSite: (safeOptions?.sameSite as 'lax' | 'strict' | 'none') || 'lax',
              secure: process.env.NODE_ENV === 'production' ? true : safeOptions?.secure,
            });
          });
        } catch {
          // Can be safely ignored if middleware handles session refreshes
        }
      },
    },
    global: token
      ? {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      : undefined,
  });
}

export interface SessionUserOptions {
  /**
   * Set true on high-sensitivity mutations (billing/account/workspace delete)
   * to force a live GoTrue `getUser()` revocation check instead of local JWT claims.
   */
  verifyRevocation?: boolean;
}

/**
 * Verifies user identity from Bearer token or SSR cookies.
 * Default path verifies asymmetric ES256 JWTs locally via `getClaims()` (or middleware HMAC),
 * avoiding per-request `GET /auth/v1/user` network hops.
 */
export async function getSessionUser(
  request?: Request,
  options: SessionUserOptions = {}
): Promise<{
  supabase: SupabaseClient;
  user: User | null;
  developerView?: DeveloperView | null;
}> {
  const found = await resolveSessionUser(request, options);
  if (!found.user) return found;
  // A platform admin inside a client's workspace (developer portal → Enter workspace): routes get a server
  // client so row-level security doesn't hide the client's rows. getActiveWorkspace pins the workspace.
  const developerView = await developerViewForEmail(found.user.email, request);
  if (!developerView) return found;
  let supabase: SupabaseClient = found.supabase;
  try {
    supabase = createAdminClient();
  } catch {
    return found;
  }
  await logDeveloperChange(developerView, request, supabase);
  return { supabase, user: found.user, developerView };
}

async function resolveSessionUser(
  request?: Request,
  options: SessionUserOptions = {}
): Promise<{
  supabase: SupabaseClient;
  user: User | null;
}> {
  let token: string | undefined;
  if (request) {
    const authHeader = request.headers.get('authorization') || '';
    if (authHeader.startsWith('Bearer ')) {
      token = authHeader.substring(7).trim();
    }
  }

  const supabase = await createClient(token);

  if (!options.verifyRevocation) {
    const mwUser = verifyMiddlewareUser(request);
    if (mwUser) {
      return { supabase, user: mwUser };
    }

    try {
      const { data: claimsData } = token
        ? await supabase.auth.getClaims(token)
        : await supabase.auth.getClaims();
      const claimsUser = buildUserFromClaims(claimsData?.claims as Record<string, any> | undefined);
      if (claimsUser) {
        return { supabase, user: claimsUser };
      }
    } catch {
      // Fall through cleanly on malformed/invalid JWT
    }

    return { supabase, user: null };
  }

  // Strict revocation-checked path for sensitive security & billing mutations
  let user: User | null = null;
  if (token) {
    try {
      const { data: tokenData } = await supabase.auth.getUser(token);
      if (tokenData?.user) user = tokenData.user;
    } catch {}
  }
  if (!user) {
    try {
      const { data: cookieData } = await supabase.auth.getUser();
      if (cookieData?.user) user = cookieData.user;
    } catch {}
  }

  if (user) {
    seedWorkspaceUserCache(user.id, user.email, user.user_metadata?.full_name);
  }

  return { supabase, user };
}

/**
 * Request-memoized helper for Server Components so auth resolves at most once per render.
 */
export const getCachedSessionUser = cache(async () => getSessionUser());
