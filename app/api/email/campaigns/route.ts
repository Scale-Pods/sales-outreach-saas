import { NextRequest, NextResponse } from 'next/server';
import { isValidIanaTimezone } from '@/lib/email/timezones';
import { fetchAllRows } from '@/lib/email/chunked-supabase';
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
    const { data: allCampaigns, error: campErr } = await supabase
      .from('campaigns')
      .select('*')
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false });
    // WhatsApp campaigns live on the WhatsApp pages
    const campaigns = (allCampaigns ?? []).filter((c: any) => (c?.channel ?? 'email') === 'email');

    if (campErr) {
      console.error('Failed to query campaigns:', campErr);
      return safeApiError(campErr, { service: 'campaigns', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    if (!campaigns || campaigns.length === 0) {
      return NextResponse.json({ success: true, campaigns: [], count: 0 });
    }

    // Fetch steps count and assigned accounts count for all campaigns in workspace
    const campaignIds = campaigns.map((c) => c.id);

    const [stepsRes, accountsRes, metricsRpc] = await Promise.all([
      // All rows: many campaigns x steps can pass the 1,000-row default.
      fetchAllRows<any>(
        () => supabase.from('campaign_steps').select('id, campaign_id, step_order').in('campaign_id', campaignIds),
        { maxRows: 50_000 }
      ).then((r) => ({ data: r.rows, error: r.error })),
      fetchAllRows<any>(
        () =>
          supabase
            .from('campaign_accounts')
            .select('campaign_id, email_account_id')
            .in('campaign_id', campaignIds)
            .order('campaign_id', { ascending: true })
            .order('email_account_id', { ascending: true }),
        { maxRows: 50_000, orderColumn: null }
      ).then((r) => ({ data: r.rows, error: r.error })),
      // Counted in Postgres (migration 053). Fetching rows hit PostgREST's
      // 1,000-row cap, so big workspaces saw wrong counts and rates.
      supabase.rpc('campaign_list_metrics', {
        p_workspace_id: workspace.id,
        p_campaign_ids: campaignIds,
      }),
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

    type Metrics = {
      totalLeads: number;
      completedLeads: number;
      sentCount: number;
      repliedCount: number;
      opportunitiesCount: number;
      openLeads: number;
      clickLeads: number;
    };
    const metricsByCampaign = new Map<string, Metrics>();
    const emptyMetrics = (): Metrics => ({
      totalLeads: 0,
      completedLeads: 0,
      sentCount: 0,
      repliedCount: 0,
      opportunitiesCount: 0,
      openLeads: 0,
      clickLeads: 0,
    });
    const getMetricBucket = (cid: string) => metricsByCampaign.get(cid) || emptyMetrics();

    if (!metricsRpc.error) {
      for (const row of (metricsRpc.data || []) as any[]) {
        metricsByCampaign.set(row.campaign_id, {
          totalLeads: Number(row.total_leads) || 0,
          completedLeads: Number(row.completed_leads) || 0,
          sentCount: Number(row.sent_count) || 0,
          repliedCount: Number(row.replied_count) || 0,
          opportunitiesCount: Number(row.opportunities_count) || 0,
          openLeads: Number(row.open_leads) || 0,
          clickLeads: Number(row.click_leads) || 0,
        });
      }
    } else {
      // Migration 053 not applied yet: fall back to counting rows in Node.
      // Results are only exact below PostgREST's row cap.
      console.warn('[campaigns] campaign_list_metrics RPC unavailable, using row fallback:', metricsRpc.error.message);
      const fallback = await computeMetricsFromRows(supabase, workspace.id, campaignIds);
      for (const [cid, m] of fallback) metricsByCampaign.set(cid, m);
    }

    const enriched = campaigns.map((c) => {
      const m = getMetricBucket(c.id);
      const progressPct =
        m.totalLeads > 0 ? Math.min(100, Math.round((m.completedLeads / m.totalLeads) * 100)) : 0;
      const openRate =
        m.sentCount > 0 ? Math.min(100, Number(((m.openLeads / m.sentCount) * 100).toFixed(1))) : 0;
      const clickRate =
        m.sentCount > 0 ? Math.min(100, Number(((m.clickLeads / m.sentCount) * 100).toFixed(1))) : 0;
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
        open_count: m.openLeads,
        click_count: m.clickLeads,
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
    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: { names: { name: 'Campaign name' } } });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    const {
      name,
      subject_template,
      body_template,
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

    // No timezone sent: use the creator's Default Timezone from Settings > Account,
    // and only fall back to India time when that isn't set.
    let timezone: string = typeof body.timezone === 'string' && body.timezone.trim() ? body.timezone.trim() : '';
    if (!timezone) {
      const { data: profileRow } = await supabase
        .from('user_profiles')
        .select('default_timezone')
        .eq('user_id', user.id)
        .maybeSingle();
      timezone = isValidIanaTimezone(profileRow?.default_timezone) ? profileRow!.default_timezone : 'Asia/Kolkata';
    }
    const sendInLeadTimezone = body.send_in_lead_timezone === true;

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
        // Safer for reaching the inbox: no open pixel, and a plain-text first email.
        // Both can be changed in the campaign's settings.
        track_opens: false,
        text_only_first_touch: true,
        // Only sent when switched on, so creating campaigns still works before migration 064.
        ...(sendInLeadTimezone ? { send_in_lead_timezone: true } : {}),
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

async function computeMetricsFromRows(
  supabase: any,
  workspaceId: string,
  campaignIds: string[]
): Promise<Map<string, { totalLeads: number; completedLeads: number; sentCount: number; repliedCount: number; opportunitiesCount: number; openLeads: number; clickLeads: number }>> {
  // Used only when migration 053 is missing. Reads every row (not the first
  // 1,000), up to a ceiling, so the list still shows real numbers.
  const [campLeadsRes, trackingRes] = await Promise.all([
    fetchAllRows<any>(
      () =>
        supabase
          .from('campaign_leads')
          .select('id, campaign_id, status, crm_status, sent_at, replied_at, unsubscribed_at')
          .eq('workspace_id', workspaceId)
          .in('campaign_id', campaignIds),
      { maxRows: 250_000 }
    ).then((r) => ({ data: r.rows })),
    fetchAllRows<any>(
      () =>
        supabase
          .from('email_tracking_events')
          .select('id, campaign_id, campaign_lead_id, event_type')
          .eq('workspace_id', workspaceId)
          .eq('is_bot', false)
          .in('campaign_id', campaignIds),
      { maxRows: 250_000 }
    ).then((r) => ({ data: r.rows })),
  ]);
  const acc = new Map<string, { totalLeads: number; completedLeads: number; sentCount: number; repliedCount: number; opportunitiesCount: number; opens: Set<string>; clicks: Set<string> }>();
  const bucket = (cid: string) => {
    let b = acc.get(cid);
    if (!b) {
      b = { totalLeads: 0, completedLeads: 0, sentCount: 0, repliedCount: 0, opportunitiesCount: 0, opens: new Set(), clicks: new Set() };
      acc.set(cid, b);
    }
    return b;
  };
  for (const l of campLeadsRes.data || []) {
    const b = bucket(l.campaign_id);
    b.totalLeads++;
    const hasSent = Boolean(l.sent_at) || ['sent', 'replied', 'bounced', 'completed'].includes(l.status);
    if (hasSent || l.status === 'unsubscribed' || Boolean(l.unsubscribed_at)) b.completedLeads++;
    if (hasSent) b.sentCount++;
    if (l.status === 'replied' || Boolean(l.replied_at)) b.repliedCount++;
    if (['interested', 'meeting_booked', 'meeting_completed', 'won'].includes(l.crm_status)) b.opportunitiesCount++;
  }
  for (const ev of trackingRes.data || []) {
    if (!ev.campaign_lead_id) continue;
    const b = bucket(ev.campaign_id);
    if (ev.event_type === 'open') b.opens.add(ev.campaign_lead_id);
    else if (ev.event_type === 'click') b.clicks.add(ev.campaign_lead_id);
  }
  const out = new Map();
  for (const [cid, b] of acc) {
    out.set(cid, {
      totalLeads: b.totalLeads,
      completedLeads: b.completedLeads,
      sentCount: b.sentCount,
      repliedCount: b.repliedCount,
      opportunitiesCount: b.opportunitiesCount,
      openLeads: b.opens.size,
      clickLeads: b.clicks.size,
    });
  }
  return out;
}
