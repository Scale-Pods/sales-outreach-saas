import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { recordJobEvent } from '@/lib/email/ops-telemetry';
import { requireTicketAndReason } from '@/lib/email/support-attachments';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const validWs = isValidUuid(id);

  return withAdminAction(
    {
      perm: 'queue.requeue',
      action: 'admin.queue.requeue',
      workspaceId: validWs ? id : null,
      stepUp: true,
      req: request,
    },
    async (_opsDb, publicDb, adminCtx) => {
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
      const campaignId =
        typeof rawBody.campaignId === 'string' && isValidUuid(rawBody.campaignId)
          ? rawBody.campaignId
          : null;

      const nowIso = new Date().toISOString();

      // Find failed jobs OR stuck `queued` jobs whose dispatch_lock_until expired
      let failedQuery = publicDb
        .from('campaign_leads')
        .select('id, campaign_id, status')
        .eq('workspace_id', id)
        .eq('status', 'failed')
        .limit(500);

      let stuckQuery = publicDb
        .from('campaign_leads')
        .select('id, campaign_id, status')
        .eq('workspace_id', id)
        .eq('status', 'queued')
        .lt('dispatch_lock_until', nowIso)
        .limit(500);

      if (campaignId) {
        failedQuery = failedQuery.eq('campaign_id', campaignId);
        stuckQuery = stuckQuery.eq('campaign_id', campaignId);
      }

      // email only: WhatsApp leads have their own retry rules (lib/whatsapp/admin/fixes.ts)
      const { data: whatsapp, error: chErr } = await publicDb.from('campaigns').select('id').eq('workspace_id', id).eq('channel', 'whatsapp');
      if (chErr) throw new Error(`Campaign lookup failed: ${chErr.message}`);
      const skip = new Set((whatsapp || []).map((c: any) => c.id));

      const [failedRes, stuckRes] = await Promise.all([failedQuery, stuckQuery]);
      const targets = [...(failedRes.data || []), ...(stuckRes.data || [])].filter((t: any) => !skip.has(t.campaign_id)) as Array<{
        id: string;
        campaign_id: string;
        status: string;
      }>;
      const targetIds = Array.from(new Set(targets.map((t) => t.id)));

      let requeuedCount = 0;
      if (targetIds.length > 0) {
        const { data: updated, error: updErr } = await publicDb
          .from('campaign_leads')
          .update({
            status: 'pending',
            dispatch_lock_until: null,
            retry_count: 0,
            next_send_at: nowIso,
            last_error: null,
            last_dispatch_error: null,
            updated_at: nowIso,
          })
          .eq('workspace_id', id)
          .in('id', targetIds)
          .select('id');

        if (updErr) {
          throw new Error(`Queue requeue failed: ${updErr.message}`);
        }
        requeuedCount = (updated || []).length;

        await recordJobEvent({
          workspaceId: id,
          queue: 'dispatch_worker',
          jobId: campaignId || id,
          state: 'admin_requeued',
          workerId: adminCtx.email,
          errorMessage: `${requeuedCount} job(s) reset by admin (${ticketId})`,
        });
      }

      return {
        workspaceId: id,
        ticketId,
        reason,
        before: {
          candidate_count: targetIds.length,
          campaign_id: campaignId,
        },
        after: {
          requeued_count: requeuedCount,
          campaign_id: campaignId,
        },
        result: {
          requeued_count: requeuedCount,
          target_ids: targetIds.slice(0, 50),
        },
      };
    }
  );
}
