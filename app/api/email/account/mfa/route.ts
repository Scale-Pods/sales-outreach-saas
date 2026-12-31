import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { readBoundedJson } from '@/lib/email/security';

export const dynamic = 'force-dynamic';

/**
 * Two-step sign-in (authenticator app) for the signed-in user. The screens call this because the
 * session cookie is only readable here. POST only: the same-site check in the proxy covers it.
 */
const NAMES = { account: 'ScalePods Authenticator', ops: 'ScalePods Ops Authenticator' } as const;
const fail = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status });

export async function POST(request: NextRequest) {
  const { supabase, user } = await getSessionUser(request, { verifyRevocation: true });
  if (!user) return fail('Your sign-in has expired. Sign in again.', 401);

  const parsed = await readBoundedJson<Record<string, any>>(request, { input: {}, allowEmpty: false, maxBytes: 4 * 1024 });
  if (!parsed.ok) return parsed.response;
  const { action, factorId, code, label } = parsed.data || {};

  // codes are six digits: keep guessing slow
  const limited = await enforcePersistentRateLimit({
    namespace: action === 'verify' ? 'mfa-verify' : 'mfa',
    limit: action === 'verify' ? 10 : 40,
    windowMs: 10 * 60_000,
    userId: user.id,
    request,
  });
  if (limited) return limited;

  const mfa = supabase.auth.mfa;

  if (action === 'factors') {
    const { data, error } = await mfa.listFactors();
    if (error) return fail(error.message);
    const verified = (data?.totp || []).filter((f: any) => f.status === 'verified');
    return NextResponse.json({ success: true, factors: verified.map((f: any) => ({ id: f.id, friendly_name: f.friendly_name })) });
  }

  if (action === 'enroll') {
    // an earlier set-up that was never confirmed would block the new one
    const { data: existing } = await mfa.listFactors();
    for (const stale of existing?.all || []) {
      if (stale.factor_type === 'totp' && stale.status === 'unverified') await mfa.unenroll({ factorId: stale.id }).catch(() => undefined);
    }
    const { data, error } = await mfa.enroll({ factorType: 'totp', friendlyName: label === 'ops' ? NAMES.ops : NAMES.account });
    if (error || !data) return fail(error?.message || 'Could not start the set-up');
    return NextResponse.json({ success: true, enrollment: { id: data.id, qr_code: data.totp.qr_code, secret: data.totp.secret } });
  }

  if (typeof factorId !== 'string' || !factorId) return fail('Which authenticator?');

  if (action === 'verify') {
    if (typeof code !== 'string' || !/^\d{6,8}$/.test(code.trim())) return fail('Enter the code from your authenticator app.');
    // a correct code raises this session to two-step level; the new cookies go back with the answer
    const { error } = await mfa.challengeAndVerify({ factorId, code: code.trim() });
    if (error) return fail(error.message || 'Invalid verification code');
    return NextResponse.json({ success: true });
  }

  if (action === 'remove') {
    const { error } = await mfa.unenroll({ factorId });
    if (error) return fail(error.message);
    return NextResponse.json({ success: true });
  }

  return fail('Unknown action');
}
