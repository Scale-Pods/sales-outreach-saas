import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import {readBoundedJson, safeApiError } from '@/lib/email/security';
import {
  DEFAULT_BUSINESS_DAYS,
  DEFAULT_MAX_DELAY_JITTER_SECONDS,
  DEFAULT_MIN_DELAY_SECONDS,
  DEFAULT_WINDOW_END,
  DEFAULT_WINDOW_START,
  normalizeWeekdayList,
  validateCampaignSettings,
} from '@/lib/email/schedule-engine';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);

    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);

    // Fetch campaigns for this workspace
    const { data: campaigns, error: campErr } = await supabase
      .from('campaigns')
      .select('*')
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false });

    if (campErr) {
      console.error('Failed to query campaigns:', campErr);
      return safeApiError(campErr, { service: 'campaigns', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    if (!campaigns || campaigns.length === 0) {
      return NextResponse.json({ success: true, campaigns: [], count: 0 });
    }

    // Fetch steps count and assigned accounts count for all campaigns in workspace
    const campaignIds = campaigns.map((c) => c.id);

    const [stepsRes, accountsRes, campLeadsRes, trackingRes] = await Promise.all([
      supabase
        .from('campaign_steps')
        .select('id, campaign_id, step_order')
        .in('campaign_id', campaignIds),
      supabase
        .from('campaign_accounts')
        .select('campaign_id, email_account_id')
        .in('campaign_id', campaignIds),
      supabase
        .from('campaign_leads')
        .select('id, campaign_id, status, crm_status, sent_at, replied_at, bounced_at, unsubscribed_at')
        .eq('workspace_id', workspace.id)
        .in('campaign_id', campaignIds),
      supabase
        .from('email_tracking_events')
        .select('campaign_id, campaign_lead_id, event_type')
        .eq('workspace_id', workspace.id)
        .eq('is_bot', false)
        .in('campaign_id', campaignIds),
    ]);

    const stepsByCampaign = new Map<string, number>();
    for (const s of stepsRes.data || []) {
      stepsByCampaign.set(s.campaign_id, (stepsByCampaign.get(s.campaign_id) || 0) + 1);
    }

    const accountsByCampaign = new Map<string, string[]>();
    for (const a of accountsRes.data || []) {
      const list = accountsByCampaign.get(a.campaign_id) || [];
      list.push(a.email_account_id);
      accountsByCampaign.set(a.campaign_id, list);
    }

    const metricsByCampaign = new Map<
      string,
      {
        totalLeads: number;
        completedLeads: number;
        sentCount: number;
        repliedCount: number;
        opportunitiesCount: number;
        openLeadIds: Set<string>;
        clickLeadIds: Set<string>;
      }
    >();

    const getMetricBucket = (cid: string) => {
      let b = metricsByCampaign.get(cid);
      if (!b) {
        b = {
          totalLeads: 0,
          completedLeads: 0,
          sentCount: 0,
          repliedCount: 0,
          opportunitiesCount: 0,
          openLeadIds: new Set<string>(),
          clickLeadIds: new Set<string>(),
        };
        metricsByCampaign.set(cid, b);
      }
      return b;
    };

    for (const l of campLeadsRes.data || []) {
      const b = getMetricBucket(l.campaign_id);
      b.totalLeads++;
      const hasSent =
        Boolean(l.sent_at) ||
        ['sent', 'replied', 'bounced', 'completed'].includes(l.status);
      const isReachedOut =
        hasSent || l.status === 'unsubscribed' || Boolean(l.unsubscribed_at);
      if (isReachedOut) b.completedLeads++;
      if (hasSent) b.sentCount++;
      if (l.status === 'replied' || Boolean(l.replied_at)) b.repliedCount++;
      if (['interested', 'meeting_booked', 'meeting_completed', 'won'].includes(l.crm_status)) {
        b.opportunitiesCount++;
      }
    }

    for (const ev of trackingRes.data || []) {
      const b = getMetricBucket(ev.campaign_id);
      if (ev.event_type === 'open' && ev.campaign_lead_id) {
        b.openLeadIds.add(ev.campaign_lead_id);
      } else if (ev.event_type === 'click' && ev.campaign_lead_id) {
        b.clickLeadIds.add(ev.campaign_lead_id);
      }
    }

    const enriched = campaigns.map((c) => {
      const m = getMetricBucket(c.id);
      const progressPct =
        m.totalLeads > 0 ? Math.min(100, Math.round((m.completedLeads / m.totalLeads) * 100)) : 0;
      const openRate =
        m.sentCount > 0 ? Math.min(100, Number(((m.openLeadIds.size / m.sentCount) * 100).toFixed(1))) : 0;
      const clickRate =
        m.sentCount > 0 ? Math.min(100, Number(((m.clickLeadIds.size / m.sentCount) * 100).toFixed(1))) : 0;
      const replyRate =
        m.sentCount > 0 ? Math.min(100, Number(((m.repliedCount / m.sentCount) * 100).toFixed(1))) : 0;

      return {
        ...c,
        steps_count: stepsByCampaign.get(c.id) || 0,
        assigned_account_ids: accountsByCampaign.get(c.id) || [],
        assigned_inboxes_count: (accountsByCampaign.get(c.id) || []).length,
        leads_count: m.totalLeads,
        sequence_started: m.totalLeads,
        completed_leads: m.completedLeads,
        progress_pct: progressPct,
        sent_count: m.sentCount,
        open_count: m.openLeadIds.size,
        click_count: m.clickLeadIds.size,
        reply_count: m.repliedCount,
        open_rate: openRate,
        click_rate: clickRate,
        reply_rate: replyRate,
        opportunities_count: m.opportunitiesCount,
      };
    });

    return NextResponse.json({
      success: true,
      campaigns: enriched,
      count: enriched.length,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('Error in GET /api/campaigns:', err);
    return safeApiError(err, { service: 'campaigns', action: 'handler_error', fallbackMessage: 'Failed to list campaigns', request });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);

    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const parsedBody = await readBoundedJson<Record<string, any>>(request);
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    const {
      name,
      subject_template,
      body_template,
      timezone = 'Asia/Kolkata',
      send_days = [...DEFAULT_BUSINESS_DAYS],
      send_window_start = DEFAULT_WINDOW_START,
      send_window_end = DEFAULT_WINDOW_END,
      min_delay_seconds = DEFAULT_MIN_DELAY_SECONDS,
      max_delay_seconds = DEFAULT_MAX_DELAY_JITTER_SECONDS,
      max_delay_jitter_seconds = DEFAULT_MAX_DELAY_JITTER_SECONDS,
      account_ids = [],
      stop_on_reply = true,
      auto_pause_bounce_rate = 5.0,
      insert_unsubscribe_header = true,
      append_unsubscribe_footer = true,
    } = body;

    if (!name || name.trim().length === 0) {
      return NextResponse.json(
        { success: false, error: 'Campaign name is required' },
        { status: 400 }
      );
    }

    const normalizedDays = normalizeWeekdayList(send_days);
    const minDelayNum =
      min_delay_seconds !== undefined && min_delay_seconds !== null
        ? parseInt(String(min_delay_seconds), 10)
        : DEFAULT_MIN_DELAY_SECONDS;
    const maxDelayNum =
      max_delay_seconds !== undefined && max_delay_seconds !== null
        ? parseInt(String(max_delay_seconds), 10)
        : DEFAULT_MAX_DELAY_JITTER_SECONDS;
    const jitterNum =
      max_delay_jitter_seconds !== undefined && max_delay_jitter_seconds !== null
        ? parseInt(String(max_delay_jitter_seconds), 10)
        : DEFAULT_MAX_DELAY_JITTER_SECONDS;

    const validation = validateCampaignSettings({
      timezone,
      send_days: body.send_days !== undefined ? send_days : normalizedDays,
      send_window_start,
      send_window_end,
      min_delay_seconds: minDelayNum,
      max_delay_seconds: maxDelayNum,
      max_delay_jitter_seconds: jitterNum,
    });
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: validation.error },
        { status: 400 }
      );
    }

    // 1. Create campaign in Supabase
    const parsedBounceThreshold =
      body.bounce_rate_threshold !== undefined
        ? parseFloat(String(body.bounce_rate_threshold))
        : parseFloat(String(auto_pause_bounce_rate));
    const effectiveBounceRate = Number.isFinite(parsedBounceThreshold) ? parsedBounceThreshold : 2.0;

    const { data: campaign, error: campErr } = await supabase
      .from('campaigns')
      .insert({
        workspace_id: workspace.id,
        created_by: user.id,
        name: name.trim(),
        status: 'draft',
        timezone,
        send_days: normalizedDays.length > 0 ? normalizedDays : [...DEFAULT_BUSINESS_DAYS],
        send_window_start,
        send_window_end,
        min_delay_seconds: minDelayNum,
        max_delay_seconds: maxDelayNum,
        max_delay_jitter_seconds: jitterNum,
        stop_on_reply: Boolean(stop_on_reply),
        auto_pause_bounce_rate: effectiveBounceRate,
        bounce_rate_threshold: effectiveBounceRate,
        insert_unsubscribe_header: Boolean(insert_unsubscribe_header),
        append_unsubscribe_footer: Boolean(append_unsubscribe_footer),
      })
      .select('*')
      .single();

    if (campErr || !campaign) {
      console.error('Failed to create campaign in Supabase:', campErr);
      return safeApiError(campErr, { service: 'campaigns', action: 'handler_error', fallbackMessage: 'Failed to create campaign', request });
    }

    // 2. Auto-create default Step 1 with Variant A
    const defaultSubject = subject_template?.trim() || '{{RANDOM | Quick question | Intro}} for {{first_name}}';
    const defaultBody =
      body_template?.trim() ||
      '<p>{{RANDOM | Hi | Hello}} {{first_name}},</p>\n<p>I noticed your work at {{company}} and wanted to reach out regarding your sales infrastructure.</p>\n<p>Best,<br/>{{sender_name}}</p>';

    const { data: step1, error: stepErr } = await supabase
      .from('campaign_steps')
      .insert({
        campaign_id: campaign.id,
        workspace_id: workspace.id,
        step_order: 1,
        schedule_mode: 'relative',
        delay_days: 0,
        delay_hours: 0,
        text_only: false,
        variants: [
          {
            id: 'var_1',
            subject: defaultSubject,
            body: defaultBody,
            weight: 100,
          },
        ],
      })
      .select('*')
      .single();

    if (stepErr) {
      console.error('Failed to create initial step for campaign:', stepErr);
    }

    // 3. Assign initial inboxes if provided
    if (Array.isArray(account_ids) && account_ids.length > 0) {
      const accountRows = account_ids.map((accId: string) => ({
        campaign_id: campaign.id,
        email_account_id: accId,
        workspace_id: workspace.id,
      }));
      await supabase.from('campaign_accounts').insert(accountRows);
    }

    return NextResponse.json({
      success: true,
      campaign: {
        ...campaign,
        steps: step1 ? [step1] : [],
        assigned_account_ids: Array.isArray(account_ids) ? account_ids : [],
      },
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('Error in POST /api/campaigns:', err);
    return safeApiError(err, { service: 'campaigns', action: 'handler_error', fallbackMessage: 'Failed to create campaign', request });
  }
}
