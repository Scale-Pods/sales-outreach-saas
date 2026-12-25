import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import {
  getActiveWorkspace,
  handleWorkspaceError,
  requireWorkspaceRole,
} from '@/lib/email/workspace';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { sendMailDetailed } from '@/lib/platform/mailer';
import { recordRecipientDeliveryOutcome } from '@/lib/email/notification-recipients';
import { isOlderSchemaError } from '@/lib/email/missing-column';

export const dynamic = 'force-dynamic';

const RetrySchema = z.object({
  delivery_id: z.string().uuid(),
});

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const admin = createAdminClient();

    const page = Math.max(1, Number(request.nextUrl.searchParams.get('page') || 1) || 1);
    const pageSize = Math.min(25, Math.max(5, Number(request.nextUrl.searchParams.get('pageSize') || 10) || 10));
    const statusParam = (request.nextUrl.searchParams.get('status') || 'all').trim().toLowerCase();
    const campaignIdParam = (request.nextUrl.searchParams.get('campaignId') || '').trim();

    const { data: campRows } = await admin
      .from('campaigns')
      .select('id, name')
      .eq('workspace_id', workspace.id)
      .order('updated_at', { ascending: false })
      .limit(100);

    const campaignMap = new Map<string, string>();
    const campaigns = (campRows || []).map((c: any) => {
      campaignMap.set(c.id, c.name || 'Untitled Campaign');
      return { id: c.id, name: c.name || 'Untitled Campaign' };
    });

    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    let query = admin
      .from('notification_deliveries')
      .select(
        'id, workspace_id, campaign_id, thread_id, message_id, recipient_id, recipient_email, category, status, provider, provider_message_id, attempts, last_error, payload_json, sent_at, created_at',
        { count: 'exact' }
      )
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false })
      .range(from, to);

    if (
      statusParam &&
      statusParam !== 'all' &&
      ['sent', 'failed', 'throttled', 'skipped', 'ambiguous', 'pending'].includes(statusParam)
    ) {
      // "Pending" on screen covers both waiting and in-flight alerts.
      query = statusParam === 'pending' ? query.in('status', ['queued', 'sending']) : query.eq('status', statusParam);
    }

    if (campaignIdParam && campaignIdParam !== 'all') {
      query = query.eq('campaign_id', campaignIdParam);
    }

    const { data, error, count } = await query;

    if (error) {
      if ((error as { code?: string }).code === '42P01') {
        // Fallback cleanly to legacy reply_notification_logs when 048 is not yet migrated
        const { data: legacyRows, count: legacyCount } = await supabase
          .from('reply_notification_logs')
          .select(
            'id, lead_email, notify_email, category, detected_intent, status, error_message, created_at',
            { count: 'exact' }
          )
          .eq('workspace_id', workspace.id)
          .order('created_at', { ascending: false })
          .range(from, to);

        const mapped = (legacyRows || []).map((r: any) => ({
          id: r.id,
          created_at: r.created_at,
          campaign_id: null,
          campaign_name: null,
          lead_email: r.lead_email || null,
          thread_id: null,
          message_id: null,
          category: r.category || 'positive',
          recipient_email: r.notify_email,
          status: r.status === 'sent' ? 'sent' : r.status === 'skipped_no_inbox' ? 'failed' : 'skipped',
          provider: 'legacy',
          attempts: 1,
          last_error: r.error_message || null,
          sent_at: r.status === 'sent' ? r.created_at : null,
          open_thread_url: null,
        }));

        return NextResponse.json({
          success: true,
          table_ready: false,
          deliveries: mapped,
          total: legacyCount ?? mapped.length,
          page,
          pageSize,
          campaigns,
        });
      }

      return safeApiError(error, {
        service: 'notifications:deliveries',
        action: 'list',
        fallbackMessage: 'Failed loading notification delivery log',
        request,
      });
    }

    const deliveries = (data || []).map((row: any) => {
      let openThreadUrl: string | null = null;
      if (row.thread_id) {
        const sp = new URLSearchParams({
          tab: 'unibox',
          workspace: workspace.id,
          thread: row.thread_id,
        });
        if (row.message_id) sp.set('message', row.message_id);
        openThreadUrl = `/dashboard/email?${sp.toString()}`;
      }
      return {
        id: row.id,
        created_at: row.created_at,
        campaign_id: row.campaign_id,
        campaign_name: row.campaign_id ? campaignMap.get(row.campaign_id) || 'Campaign' : null,
        lead_email: (row.payload_json && typeof row.payload_json === 'object' ? row.payload_json.leadEmail : null) || null,
        thread_id: row.thread_id || null,
        message_id: row.message_id || null,
        category: row.category || 'positive',
        recipient_email: row.recipient_email,
        status: row.status,
        provider: row.provider || null,
        provider_message_id: row.provider_message_id || null,
        attempts: row.attempts || 0,
        last_error: row.last_error || null,
        sent_at: row.sent_at || null,
        open_thread_url: openThreadUrl,
      };
    });

    return NextResponse.json({
      success: true,
      table_ready: true,
      deliveries,
      total: count ?? deliveries.length,
      page,
      pageSize,
      campaigns,
    });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'notifications:deliveries',
      action: 'get_error',
      fallbackMessage: 'Failed loading notification delivery log',
      request,
    });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'notification_deliveries_retry',
      limit: 20,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const workspace = await getActiveWorkspace(supabase, user, request);
    await requireWorkspaceRole(
      supabase,
      workspace,
      user.id,
      ['owner', 'admin', 'member'],
      'Workspace permission required to retry failed notifications'
    );

    const parsedJson = await readBoundedJson<unknown>(request, { input: {}, maxBytes: 8 * 1024 });
    if (!parsedJson.ok) return parsedJson.response;

    const parsed = RetrySchema.safeParse(parsedJson.data);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'Valid delivery_id required' },
        { status: 400 }
      );
    }

    const admin = createAdminClient();
    const { data: row, error: fetchErr } = await admin
      .from('notification_deliveries')
      .select(
        'id, workspace_id, campaign_id, thread_id, message_id, recipient_id, recipient_email, category, purpose, status, attempts, payload_json, next_attempt_at, last_error, sent_at, created_at'
      )
      .eq('id', parsed.data.delivery_id)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (fetchErr || !row) {
      return NextResponse.json({ success: false, error: 'Delivery record not found' }, { status: 404 });
    }

    if (row.status !== 'failed') {
      return NextResponse.json(
        { success: false, error: `Only failed deliveries can be retried (current status: ${row.status})` },
        { status: 409 }
      );
    }

    if (String(row.recipient_email || '').toLowerCase().endsWith('.internal')) {
      return NextResponse.json(
        { success: false, error: 'Synthetic .internal recipients cannot be dispatched' },
        { status: 400 }
      );
    }

    const currentAttempts = Number(row.attempts || 0);
    const nextAttempts = currentAttempts + 1;
    const claimIso = new Date().toISOString();

    // Atomically mark 'sending' and increment attempts BEFORE calling transport
    let claimRes = await admin
      .from('notification_deliveries')
      .update({ status: 'sending', attempts: nextAttempts, updated_at: claimIso })
      .eq('id', row.id)
      .eq('status', 'failed')
      .eq('attempts', currentAttempts)
      .select('id')
      .maybeSingle();

    if (isOlderSchemaError(claimRes.error)) {
      claimRes = await admin
        .from('notification_deliveries')
        .update({ attempts: nextAttempts })
        .eq('id', row.id)
        .eq('status', 'failed')
        .eq('attempts', currentAttempts)
        .select('id')
        .maybeSingle();
    }

    if (!claimRes.data?.id) {
      return NextResponse.json(
        { success: false, error: 'Delivery retry is already in progress' },
        { status: 409 }
      );
    }

    const payloadJson = (row.payload_json || {}) as {
      subject?: string;
      html?: string;
      text?: string;
      leadEmail?: string;
    };
    const sendRes = await sendMailDetailed({
      to: row.recipient_email,
      fromName: 'ScalePods',
      subject: payloadJson.subject || '[ScalePods] Reply Notification Alert',
      html: payloadJson.html || `<p>Notification alert for ${payloadJson.leadEmail || 'prospect'}.</p>`,
      ...(payloadJson.text ? { text: payloadJson.text } : {}),
      purpose: row.purpose === 'verification' ? 'verification' : 'alert',
    });

    const nowIso = new Date().toISOString();
    const nextStatus = sendRes.ok ? 'sent' : sendRes.ambiguous ? 'ambiguous' : 'failed';
    const outcomePatch = {
      status: nextStatus,
      attempts: nextAttempts,
      provider: sendRes.provider,
      provider_message_id: sendRes.messageId || null,
      last_error: sendRes.ok ? null : sendRes.error || 'Retry failed',
      sent_at: sendRes.ok ? nowIso : null,
      next_attempt_at: null,
    };

    const { error: finErr } = await admin
      .from('notification_deliveries')
      .update({ ...outcomePatch, updated_at: nowIso })
      .eq('id', row.id);
    if (isOlderSchemaError(finErr)) {
      await admin.from('notification_deliveries').update(outcomePatch).eq('id', row.id);
    }

    if (row.recipient_id) {
      await recordRecipientDeliveryOutcome(admin, row.recipient_id, {
        ok: sendRes.ok,
        hardFailure: sendRes.hardFailure,
        error: sendRes.error,
      });
    }

    return NextResponse.json({
      success: true,
      delivered: sendRes.ok,
      status: nextStatus,
      provider: sendRes.provider,
      error: sendRes.ok ? null : sendRes.error || 'Retry failed',
    });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'notifications:deliveries',
      action: 'retry',
      fallbackMessage: 'Failed retrying notification delivery',
      request,
    });
  }
}
