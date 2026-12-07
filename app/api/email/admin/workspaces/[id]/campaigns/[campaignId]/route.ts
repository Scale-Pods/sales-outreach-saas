import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { CAMPAIGN_ALLOWED_PATCH_FIELDS, CampaignPatchSchema } from '@/lib/email/campaign-schemas';
import {
  detectStepWindowConflict,
  normalizeWeekdayList,
  validateCampaignSettings,
} from '@/lib/email/schedule-engine';
import { requireTicketAndReason } from '@/lib/email/support-attachments';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string; campaignId: string }> }
) {
  const { id, campaignId } = await context.params;
  const validWs = isValidUuid(id);
  const validCamp = isValidUuid(campaignId);

  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action: 'admin.campaign.inspect',
      workspaceId: validWs ? id : null,
      reason: `Inspect campaign ${campaignId}`,
      req: request,
    },
    async (_opsDb, publicDb) => {
      if (!validWs || !validCamp) {
        throw new AdminAuthError(400, 'INVALID_ID', 'Invalid workspace or campaign ID format');
      }

      const [campRes, stepsRes, accountsRes, leadStatusesRes] = await Promise.all([
        publicDb
          .from('campaigns')
          .select('*')
          .eq('id', campaignId)
          .eq('workspace_id', id)
          .maybeSingle(),
        publicDb
          .from('campaign_steps')
          .select('*')
          .eq('campaign_id', campaignId)
          .eq('workspace_id', id)
          .order('step_order', { ascending: true }),
        publicDb
          .from('campaign_accounts')
          .select(
            'email_account_id, email_accounts(id, email, display_name, provider, daily_send_limit, emails_sent_today, is_active, status, connection_status)'
          )
          .eq('campaign_id', campaignId)
          .eq('workspace_id', id),
        publicDb
          .from('campaign_leads')
          .select('status')
          .eq('campaign_id', campaignId)
          .eq('workspace_id', id),
      ]);

      if (campRes.error) {
        throw new Error(`Campaign lookup failed: ${campRes.error.message}`);
      }
      if (!campRes.data) {
        throw new AdminAuthError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found in workspace');
      }

      const statusCounts: Record<string, number> = {
        total: 0,
        pending: 0,
        queued: 0,
        sent: 0,
        replied: 0,
        bounced: 0,
        unsubscribed: 0,
        failed: 0,
      };
      for (const row of (leadStatusesRes.data || []) as Array<{ status: string }>) {
        statusCounts.total += 1;
        const k = String(row.status || 'pending');
        statusCounts[k] = (statusCounts[k] || 0) + 1;
      }

      const assignedAccounts = ((accountsRes.data || []) as any[])
        .map((r) => r.email_accounts)
        .filter(Boolean);

      return {
        workspaceId: id,
        result: {
          campaign: campRes.data,
          steps: stepsRes.data || [],
          assigned_accounts: assignedAccounts,
          lead_status_counts: statusCounts,
        },
      };
    }
  );
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string; campaignId: string }> }
) {
  const { id, campaignId } = await context.params;
  const validWs = isValidUuid(id);
  const validCamp = isValidUuid(campaignId);

  return withAdminAction(
    {
      perm: 'impersonate.write',
      action: 'admin.campaign.update',
      workspaceId: validWs ? id : null,
      stepUp: true,
      req: request,
    },
    async (_opsDb, publicDb) => {
      if (!validWs || !validCamp) {
        throw new AdminAuthError(400, 'INVALID_ID', 'Invalid workspace or campaign ID format');
      }

      let rawBody: Record<string, any> = {};
      try {
        rawBody = await request.json();
      } catch {
        throw new AdminAuthError(400, 'INVALID_JSON', 'Invalid JSON payload');
      }

      const { ticketId, reason } = requireTicketAndReason(rawBody);

      // Hard block: never allow setting `status: 'active'` (launching outbound sends) from admin
      if (rawBody?.status === 'active') {
        throw new AdminAuthError(
          403,
          'ADMIN_CAMPAIGN_LAUNCH_BLOCKED',
          'Launching campaigns to active status is prohibited from the admin plane.'
        );
      }

      const parsed = CampaignPatchSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new AdminAuthError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message || 'Invalid campaign update fields'
        );
      }
      const body = parsed.data as Record<string, any>;

      const { data: existingCamp, error: existingErr } = await publicDb
        .from('campaigns')
        .select('*')
        .eq('id', campaignId)
        .eq('workspace_id', id)
        .maybeSingle();

      if (existingErr) {
        throw new Error(`Failed loading campaign: ${existingErr.message}`);
      }
      if (!existingCamp) {
        throw new AdminAuthError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found in workspace');
      }

      const updatePayload: Record<string, any> = {
        updated_at: new Date().toISOString(),
      };

      const VALID_SUPPRESS_STATUSES = new Set([
        'unsubscribe',
        'wrong_person',
        'not_interested',
        'lost',
      ]);

      for (const key of CAMPAIGN_ALLOWED_PATCH_FIELDS) {
        if (body[key] !== undefined) {
          if (key === 'send_days') {
            updatePayload[key] = normalizeWeekdayList(body[key]);
          } else if (key === 'auto_suppress_crm_statuses') {
            const list = Array.isArray(body[key]) ? body[key] : [];
            updatePayload[key] = Array.from(
              new Set(
                list
                  .map((s: any) => String(s || '').toLowerCase().trim())
                  .filter((s: string) => VALID_SUPPRESS_STATUSES.has(s))
              )
            );
          } else {
            updatePayload[key] = body[key];
          }
        }
      }

      const mergedSchedule = {
        timezone: updatePayload.timezone ?? existingCamp.timezone,
        send_days: updatePayload.send_days ?? existingCamp.send_days,
        send_window_start: updatePayload.send_window_start ?? existingCamp.send_window_start,
        send_window_end: updatePayload.send_window_end ?? existingCamp.send_window_end,
        min_delay_seconds:
          updatePayload.min_delay_seconds !== undefined
            ? updatePayload.min_delay_seconds
            : existingCamp.min_delay_seconds,
        max_delay_seconds:
          updatePayload.max_delay_seconds !== undefined
            ? updatePayload.max_delay_seconds
            : existingCamp.max_delay_seconds,
        max_delay_jitter_seconds:
          updatePayload.max_delay_jitter_seconds !== undefined
            ? updatePayload.max_delay_jitter_seconds
            : existingCamp.max_delay_jitter_seconds,
      };

      const touchesScheduleFields = [
        'timezone',
        'send_days',
        'send_window_start',
        'send_window_end',
        'min_delay_seconds',
        'max_delay_seconds',
        'max_delay_jitter_seconds',
      ].some((k) => body[k] !== undefined);

      if (touchesScheduleFields) {
        const validation = validateCampaignSettings(mergedSchedule);
        if (!validation.valid) {
          throw new AdminAuthError(400, 'INVALID_SCHEDULE', validation.error || 'Invalid schedule');
        }

        const { data: campSteps } = await publicDb
          .from('campaign_steps')
          .select('*')
          .eq('campaign_id', campaignId)
          .order('step_order', { ascending: true });

        for (const s of campSteps || []) {
          if (s.schedule_mode === 'window') {
            const conflict = detectStepWindowConflict(s, mergedSchedule);
            if (conflict.hasConflict) {
              throw new AdminAuthError(
                400,
                'STEP_WINDOW_CONFLICT',
                `Step ${s.step_order}: ${conflict.message}`
              );
            }
          }
        }
      }

      const { data: updatedCamp, error: updErr } = await publicDb
        .from('campaigns')
        .update(updatePayload)
        .eq('id', campaignId)
        .eq('workspace_id', id)
        .select('*')
        .single();

      if (updErr || !updatedCamp) {
        throw new Error(`Failed updating campaign: ${updErr?.message || 'Unknown error'}`);
      }

      return {
        workspaceId: id,
        ticketId,
        reason,
        before: existingCamp,
        after: updatedCamp,
        result: {
          campaign: updatedCamp,
        },
      };
    }
  );
}
