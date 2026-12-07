import { NextRequest } from 'next/server';
import { z } from 'zod';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { getWorkspaceEntitlements } from '@/lib/email/billing/quotas';
import { requireTicketAndReason } from '@/lib/email/support-attachments';

export const dynamic = 'force-dynamic';

const OverrideSchema = z.object({
  planTier: z.enum(['free', 'basic_monthly', 'pro_monthly', 'enterprise_monthly']),
  durationHours: z.number().finite().min(1).max(24 * 30).optional(),
  expiresAt: z.string().datetime().optional(),
  ticketId: z.string().trim().min(1).max(80),
  reason: z.string().trim().min(1).max(400),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const validWs = isValidUuid(id);

  return withAdminAction(
    {
      perm: 'billing.override',
      action: 'admin.billing.override',
      workspaceId: validWs ? id : null,
      stepUp: true,
      req: request,
    },
    async (opsDb, publicDb, adminCtx) => {
      if (!validWs) {
        throw new AdminAuthError(400, 'INVALID_ID', 'Invalid workspace ID format');
      }

      let rawBody: Record<string, any> = {};
      try {
        rawBody = await request.json();
      } catch {
        throw new AdminAuthError(400, 'INVALID_JSON', 'Invalid JSON payload');
      }

      const { ticketId, reason } = requireTicketAndReason(rawBody);
      const parsed = OverrideSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new AdminAuthError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message || 'Invalid entitlement override payload'
        );
      }

      const { data: ws } = await publicDb
        .from('workspaces')
        .select('id')
        .eq('id', id)
        .maybeSingle();
      if (!ws) {
        throw new AdminAuthError(404, 'WORKSPACE_NOT_FOUND', 'Workspace not found');
      }

      const hours = parsed.data.durationHours ?? 72;
      const expiresAtIso = parsed.data.expiresAt
        ? new Date(parsed.data.expiresAt).toISOString()
        : new Date(Date.now() + hours * 3600 * 1000).toISOString();

      if (new Date(expiresAtIso).getTime() <= Date.now()) {
        throw new AdminAuthError(400, 'INVALID_EXPIRY', 'expiresAt must be in the future');
      }

      const beforeEntitlements = await getWorkspaceEntitlements(id);

      const { data: overrideRow, error: insErr } = await opsDb
        .from('admin_entitlement_overrides')
        .insert({
          workspace_id: id,
          plan_tier: parsed.data.planTier,
          expires_at: expiresAtIso,
          reason,
          ticket_id: ticketId,
          granted_by: adminCtx.userId,
        })
        .select('*')
        .single();

      if (insErr || !overrideRow) {
        throw new Error(`Failed creating entitlement override: ${insErr?.message || 'Unknown error'}`);
      }

      const afterEntitlements = await getWorkspaceEntitlements(id);

      return {
        workspaceId: id,
        ticketId,
        reason,
        before: {
          effective_plan: beforeEntitlements.effective_plan.slug,
        },
        after: {
          effective_plan: afterEntitlements.effective_plan.slug,
          override: overrideRow,
        },
        result: {
          override: overrideRow,
          effective_plan: afterEntitlements.effective_plan.slug,
        },
      };
    }
  );
}
