import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { recordAuditLog } from '@/lib/email/audit-log';
import { launchCampaign } from '@/lib/email/campaign-launch';
import { requireTicketAndReason } from '@/lib/email/support-attachments';

export const dynamic = 'force-dynamic';

/**
 * Starts (or resumes) a campaign from the developer console. Runs the same checks and steps as the
 * customer's own Start, plus two more: an inbox that is on and connected, and leads waiting to send.
 * Logged in the admin audit log and in the workspace's own activity log.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string; campaignId: string }> }
) {
  const { id, campaignId } = await context.params;
  const valid = isValidUuid(id) && isValidUuid(campaignId);

  return withAdminAction(
    {
      perm: 'support.fix',
      action: 'admin.campaign.start',
      workspaceId: isValidUuid(id) ? id : null,
      stepUp: true,
      req: request,
    },
    async (_opsDb, publicDb, adminCtx) => {
      if (!valid) throw new AdminAuthError(400, 'INVALID_ID', 'Invalid workspace or campaign ID format');
      let body: Record<string, any> = {};
      try {
        body = await request.json();
      } catch {
        body = {};
      }
      const { ticketId, reason } = requireTicketAndReason(body);

      const { data: before } = await publicDb
        .from('campaigns')
        .select('id, name, status, pause_reason')
        .eq('id', campaignId)
        .eq('workspace_id', id)
        .maybeSingle();
      if (!before) throw new AdminAuthError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found in this workspace');
      if (before.status === 'active') {
        throw new AdminAuthError(409, 'ALREADY_ACTIVE', `"${before.name}" is already sending`);
      }

      const result = await launchCampaign(publicDb, id, campaignId, {
        requireUsableInbox: true,
        requireLeads: true,
        scopeAccountsToWorkspace: true,
      });
      if (!result.ok) throw new AdminAuthError(result.status, 'START_BLOCKED', result.error);

      await recordAuditLog({
        workspaceId: id,
        actorUserId: null,
        actorEmail: adminCtx.email,
        action: 'campaign.started',
        resourceType: 'campaign',
        resourceId: campaignId,
        request,
        metadata: { name: before.name, by_scalepods_admin: true, ticket_id: ticketId, reason },
      });

      return {
        workspaceId: id,
        ticketId,
        reason,
        before: { campaign_id: campaignId, status: before.status, pause_reason: before.pause_reason },
        after: { campaign_id: campaignId, status: 'active', suppressed_skipped: result.suppressedSkipped },
        result: {
          message: `Started "${before.name}". ${result.suppressedSkipped > 0 ? `${result.suppressedSkipped} unsubscribed lead(s) skipped.` : ''}`.trim(),
          suppressed_skipped: result.suppressedSkipped,
        },
      };
    }
  );
}
