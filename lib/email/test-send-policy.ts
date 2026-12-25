const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const TEST_SEND_PER_MINUTE_LIMIT = 15;
export const TEST_SEND_DAILY_LIMIT = 50;
/** Previews only render, so they get far more room than sends. */
export const TEST_PREVIEW_PER_MINUTE_LIMIT = 90;

/**
 * Pure role guard confirming the caller holds campaign edit privileges
 * (`owner`, `admin`, or `member` — never `viewer` or `readonly`).
 */
export function hasCampaignEditRole(
  rawRole: string | null | undefined,
  isOwner: boolean
): boolean {
  if (isOwner) return true;
  const role = String(rawRole || '').toLowerCase().trim();
  return role === 'owner' || role === 'admin' || role === 'member';
}

/**
 * Normalizes and validates whether `toEmail` belongs strictly to the caller or
 * a verified member of the workspace.
 */
export function isAllowedTestSendRecipient(
  toEmail: string,
  allowedRecipients: Iterable<string>
): boolean {
  const normalizedTarget = String(toEmail || '').toLowerCase().trim();
  if (!normalizedTarget || !EMAIL_REGEX.test(normalizedTarget)) return false;

  for (const candidate of allowedRecipients) {
    if (String(candidate || '').toLowerCase().trim() === normalizedTarget) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves the strict set of allowed test-send recipient emails for a workspace:
 * - The authenticated caller's own email address
 * - Verified emails of the workspace owner and `workspace_members`
 */
export async function resolveAllowedTestSendRecipients(
  admin: any,
  workspace: { id: string; owner_id?: string | null },
  callerUser: { id: string; email?: string | null }
): Promise<Set<string>> {
  const allowed = new Set<string>();

  const callerEmail = String(callerUser.email || '').toLowerCase().trim();
  if (callerEmail && EMAIL_REGEX.test(callerEmail)) {
    allowed.add(callerEmail);
  }

  const { data: memberRows } = await admin
    .from('workspace_members')
    .select('user_id')
    .eq('workspace_id', workspace.id);

  const memberIds = Array.from(
    new Set(
      [workspace.owner_id, ...(memberRows || []).map((m: any) => m.user_id)].filter(
        (id): id is string => typeof id === 'string' && id.length > 0
      )
    )
  );

  await Promise.all(
    memberIds.map(async (uid) => {
      try {
        const { data } = await admin.auth.admin.getUserById(uid);
        const memberEmail = String(data?.user?.email || '').toLowerCase().trim();
        const isConfirmed = Boolean(data?.user?.email_confirmed_at);
        if (memberEmail && EMAIL_REGEX.test(memberEmail) && isConfirmed) {
          allowed.add(memberEmail);
        }
      } catch {
        // Ignore single-user auth lookup failure
      }
    })
  );

  return allowed;
}
