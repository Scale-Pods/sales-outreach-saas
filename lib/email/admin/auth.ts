import { createClient } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';

export type PlatformAdminRole =
  | 'super_admin'
  | 'support_write'
  | 'support_read'
  | 'billing_ops';

export type AdminPermission =
  | 'workspace.inspect'
  | 'impersonate.read'
  | 'impersonate.write'
  | 'queue.requeue'
  | 'inbox.test'
  | 'data.restore'
  | 'support.fix'
  | 'billing.sync'
  | 'billing.override'
  | '*';

export const ADMIN_ROLE_PERMISSIONS: Record<PlatformAdminRole, readonly AdminPermission[]> = {
  support_read: ['workspace.inspect', 'impersonate.read'],
  support_write: [
    'workspace.inspect',
    'impersonate.read',
    'impersonate.write',
    'queue.requeue',
    'inbox.test',
    'data.restore',
    'support.fix',
  ],
  billing_ops: ['workspace.inspect', 'billing.sync', 'billing.override'],
  super_admin: ['*'],
} as const;

export function roleHasAdminPermission(role: string, perm: AdminPermission): boolean {
  const allowed = ADMIN_ROLE_PERMISSIONS[role as PlatformAdminRole];
  if (!allowed) return false;
  return allowed.includes('*') || allowed.includes(perm);
}

export class AdminAuthError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'AdminAuthError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface PlatformAdminContext {
  userId: string;
  email: string;
  role: PlatformAdminRole;
  aal: string;
  totpVerifiedAtMs: number | null;
}

const STEP_UP_MAX_AGE_MS = 15 * 60 * 1000;

function extractBearerToken(req?: Request): string | undefined {
  if (!req) return undefined;
  const header = req.headers.get('authorization') || '';
  if (header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    return token || undefined;
  }
  return undefined;
}

function getLatestTotpTimestampMs(amr: unknown): number | null {
  if (!Array.isArray(amr)) return null;
  let latestMs: number | null = null;
  for (const entry of amr) {
    if (!entry || typeof entry !== 'object') continue;
    const method = String((entry as Record<string, unknown>).method || '').toLowerCase();
    const rawTs = Number((entry as Record<string, unknown>).timestamp);
    if (method === 'totp' && Number.isFinite(rawTs) && rawTs > 0) {
      const ms = rawTs > 1e12 ? rawTs : rawTs * 1000;
      if (latestMs === null || ms > latestMs) {
        latestMs = ms;
      }
    }
  }
  return latestMs;
}

/**
 * Validates the caller's live Supabase session, enforces AAL2 (TOTP MFA),
 * checks active membership and RBAC permissions in `ops.platform_admins`,
 * and optionally enforces fresh <15m TOTP step-up verification.
 */
export async function requirePlatformAdmin(
  perm: AdminPermission,
  options: { stepUp?: boolean; req?: Request } = {}
): Promise<PlatformAdminContext> {
  const token = extractBearerToken(options.req);
  const supabase = await createClient(token);

  // 1. Validate live session via GoTrue getUser() (ensures revoked/deleted users fail closed)
  let user: { id: string; email?: string | null } | null = null;
  try {
    const { data, error } = token
      ? await supabase.auth.getUser(token)
      : await supabase.auth.getUser();
    if (!error && data?.user) {
      user = data.user;
    }
  } catch {
    user = null;
  }

  if (!user) {
    throw new AdminAuthError(401, 'UNAUTHORIZED', 'Authentication required');
  }

  // Extract signed JWT claims for `aal` and `amr`
  let claims: Record<string, unknown> | null = null;
  try {
    const { data: claimsData } = token
      ? await supabase.auth.getClaims(token)
      : await supabase.auth.getClaims();
    if (claimsData?.claims && typeof claimsData.claims === 'object') {
      claims = claimsData.claims as Record<string, unknown>;
    }
  } catch {
    claims = null;
  }

  let aal = typeof claims?.aal === 'string' ? claims.aal : '';
  if (!aal) {
    try {
      const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel(token);
      aal = aalData?.currentLevel || '';
    } catch {
      aal = '';
    }
  }

  // 2. Enforce AAL2 MFA
  if (aal !== 'aal2') {
    throw new AdminAuthError(
      403,
      'MFA_REQUIRED',
      'Two-factor authentication (AAL2) is required for platform admin access.'
    );
  }

  // 3. Query ops.platform_admins via service_role and verify active status & permission
  const adminDb = createAdminClient();
  const { data: adminRow, error: adminErr } = await adminDb
    .schema('ops')
    .from('platform_admins')
    .select('user_id, email, role, is_active')
    .eq('user_id', user.id)
    .maybeSingle();

  if (adminErr) {
    throw new AdminAuthError(
      500,
      'ADMIN_LOOKUP_FAILED',
      `Failed to verify platform admin record: ${adminErr.message}`
    );
  }

  if (!adminRow || !adminRow.is_active) {
    throw new AdminAuthError(403, 'FORBIDDEN', 'Active platform admin privileges required');
  }

  if (!roleHasAdminPermission(adminRow.role, perm)) {
    throw new AdminAuthError(
      403,
      'FORBIDDEN',
      `Role '${adminRow.role}' lacks permission '${perm}'`
    );
  }

  // 4. Optional <15 minute TOTP step-up verification check
  const totpVerifiedAtMs = getLatestTotpTimestampMs(claims?.amr);
  // Off by default for the small team: the authenticator at sign-in (aal2, checked above) is enough.
  // Set ADMIN_STEP_UP_MFA=on to ask for a fresh code (<15 minutes) before write actions again.
  if (options.stepUp && process.env.ADMIN_STEP_UP_MFA === 'on') {
    if (!totpVerifiedAtMs || Date.now() - totpVerifiedAtMs >= STEP_UP_MAX_AGE_MS) {
      throw new AdminAuthError(
        403,
        'STEP_UP_MFA_REQUIRED',
        'Step-up TOTP verification (<15 minutes old) is required for this action.'
      );
    }
  }

  return {
    userId: user.id,
    email: adminRow.email || user.email || '',
    role: adminRow.role as PlatformAdminRole,
    aal,
    totpVerifiedAtMs,
  };
}
