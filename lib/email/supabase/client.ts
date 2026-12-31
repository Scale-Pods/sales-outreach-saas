import { createBrowserClient } from '@supabase/ssr';

/**
 * Supabase in the browser has no signed-in session (the session cookie is not readable by page
 * scripts). Use it only for calls that carry their own permission, such as a signed upload URL.
 */
export function createClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    throw new Error('Missing Supabase URL or Publishable Key');
  }

  return createBrowserClient(supabaseUrl, supabaseKey, {
    cookieOptions: {
      path: '/',
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      // Host-only cookie isolation: explicitly never set `domain`.
    },
  });
}
