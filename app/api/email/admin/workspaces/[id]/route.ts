import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { EmailChannelAdapter } from '@/lib/email/admin/channelAdapter';
import { isValidUuid, maskEmail, maskName } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { resolveWorkspaceUsers } from '@/lib/email/workspace-users';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const validId = isValidUuid(id);

  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action: 'admin.workspace.inspect',
      workspaceId: validId ? id : null,
      reason: 'Read-only workspace inspection',
      req: request,
    },
    async (opsDb, publicDb) => {
      if (!validId) {
        throw new AdminAuthError(400, 'INVALID_WORKSPACE_ID', 'Invalid workspace ID format');
      }
      const { data: workspace, error: wsErr } = await publicDb
        .from('workspaces')
        .select('id, name, owner_id, physical_address, created_at')
        .eq('id', id)
        .maybeSingle();

      if (wsErr) {
        throw new Error(`Workspace lookup failed: ${wsErr.message}`);
      }
      if (!workspace) {
        throw new AdminAuthError(404, 'WORKSPACE_NOT_FOUND', 'Workspace not found');
      }

      const emailAdapter = new EmailChannelAdapter();

      const [
        ownerMap,
        membersRes,
        subRes,
        billingProfileRes,
        quotasRes,
        invoicesRes,
        campaignsRes,
        sendAttemptsRes,
        jobEventsRes,
        channelAccounts,
        connectionEvents,
        channelQuota,
        billingWebhooksRes,
        configHistoryRes,
        leadsRes,
        errorEventsRes,
        overridesRes,
        ticketsRes,
      ] = await Promise.all([
        resolveWorkspaceUsers([workspace.owner_id]),
        publicDb
          .from('workspace_members')
          .select('user_id, role, created_at')
          .eq('workspace_id', id),
        publicDb
          .from('workspace_subscriptions')
          .select(
            'workspace_id, plan_slug, subscription_status, razorpay_customer_id, razorpay_subscription_id, razorpay_plan_id, current_period_start, current_period_end, cancel_at_cycle_end, scheduled_plan_slug, payment_method_type, payment_method_label, autopay_enabled, retry_count, last_payment_error, updated_at'
          )
          .eq('workspace_id', id)
          .maybeSingle(),
        publicDb
          .from('workspace_billing_profiles')
          .select(
            'workspace_id, legal_name, gstin, billing_address, billing_state, billing_country, billing_email, credit_balance_paise, updated_at'
          )
          .eq('workspace_id', id)
          .maybeSingle(),
        publicDb
          .from('workspace_quotas')
          .select('*')
          .eq('workspace_id', id)
          .maybeSingle(),
        publicDb
          .from('workspace_invoices')
          .select(
            'id, invoice_number, plan_slug, subtotal_paise, gst_paise, credit_applied_paise, total_paise, currency, status, issued_at'
          )
          .eq('workspace_id', id)
          .order('issued_at', { ascending: false })
          .limit(20),
        publicDb
          .from('campaigns')
          .select(
            'id, name, status, timezone, send_days, send_window_start, send_window_end, min_delay_seconds, max_delay_seconds, auto_pause_bounce_rate, pause_reason, updated_at, created_at'
          )
          .eq('workspace_id', id)
          .neq('channel', 'whatsapp')
          .order('created_at', { ascending: false })
          .limit(50),
        opsDb
          .from('send_attempts')
          .select(
            'id, campaign_id, inbox_id, message_id, status, provider_code, error_message, latency_ms, scheduled_at, sent_at, correlation_id, created_at'
          )
          .eq('workspace_id', id)
          .order('created_at', { ascending: false })
          .limit(100),
        opsDb
          .from('job_events')
          .select('id, queue, job_id, state, worker_id, error_message, correlation_id, created_at')
          .eq('workspace_id', id)
          .order('created_at', { ascending: false })
          .limit(100),
        emailAdapter.diagnose(id),
        emailAdapter.getRecentErrors(id),
        emailAdapter.getQuota(id),
        opsDb
          .from('billing_webhook_events')
          .select(
            'id, razorpay_event_id, event_type, raw_payload, signature_valid, processed_at, error_message, created_at'
          )
          .eq('workspace_id', id)
          .order('created_at', { ascending: false })
          .limit(50),
        opsDb
          .from('config_history')
          .select('id, table_name, record_id, actor_user_id, old_data, new_data, created_at')
          .eq('workspace_id', id)
          .order('created_at', { ascending: false })
          .limit(100),
        publicDb
          .from('leads')
          .select('id, email, first_name, last_name, company, job_title, verification_status, created_at')
          .eq('workspace_id', id)
          .order('created_at', { ascending: false })
          .limit(100),
        opsDb
          .from('error_events')
          .select('id, user_id, source, route, status_code, error_code, message, correlation_id, metadata, created_at')
          .eq('workspace_id', id)
          .order('created_at', { ascending: false })
          .limit(100),
        opsDb
          .from('admin_entitlement_overrides')
          .select('id, plan_tier, expires_at, reason, ticket_id, granted_by, created_at')
          .eq('workspace_id', id)
          .order('created_at', { ascending: false })
          .limit(20),
        publicDb
          .from('support_tickets')
          .select('id, ticket_number, subject, category, status, priority, created_at, updated_at')
          .eq('workspace_id', id)
          .order('updated_at', { ascending: false })
          .limit(20),
      ]);

      const ownerInfo = ownerMap.get(workspace.owner_id);
      const maskedLeads = ((leadsRes.data || []) as any[]).map((lead) => ({
        id: lead.id,
        email: maskEmail(lead.email),
        first_name: lead.first_name || null,
        last_name: maskName(lead.last_name),
        company: lead.company || null,
        job_title: lead.job_title || null,
        verification_status: lead.verification_status || 'unverified',
        created_at: lead.created_at,
        pii_masked: true,
      }));

      return {
        workspaceId: id,
        result: {
          workspace: {
            ...workspace,
            owner_email: ownerInfo?.email || '',
            owner_name: ownerInfo?.full_name || '',
            member_count: (membersRes.data || []).length,
          },
          billing: {
            subscription: subRes.data || null,
            profile: billingProfileRes.data || null,
            quotas: quotasRes.data || null,
            invoices: invoicesRes.data || [],
            webhook_events: billingWebhooksRes.data || [],
            overrides: overridesRes.data || [],
          },
          dispatch: {
            campaigns: campaignsRes.data || [],
            send_attempts: sendAttemptsRes.data || [],
            job_events: jobEventsRes.data || [],
          },
          channels: {
            email: {
              accounts: channelAccounts,
              recent_errors: connectionEvents,
              quota: channelQuota,
            },
          },
          error_events: errorEventsRes.data || [],
          tickets: ticketsRes.data || [],
          config_history: configHistoryRes.data || [],
          leads: maskedLeads,
        },
      };
    }
  );
}
