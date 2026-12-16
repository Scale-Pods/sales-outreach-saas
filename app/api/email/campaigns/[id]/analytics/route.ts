import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { fetchAllRows } from '@/lib/email/chunked-supabase';
import { computeVariantStats } from '@/lib/email/variant-stats';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);

    // Verify campaign in workspace
    const { data: campaign, error: campErr } = await supabase
      .from('campaigns')
      .select('id, name, status, created_at')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .single();

    if (campErr || !campaign) {
      return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
    }

    // Fetch every row, not the first 1,000 the API returns by default, so large
    // campaigns show real numbers. Only the columns the maths needs are read.
    const MAX_ANALYTICS_ROWS = 250_000;
    const [leadsRes, stepsRes, messagesCountRes, trackingRes, bounceEventsRes, variantSendsRes] = await Promise.all([
      fetchAllRows<any>(
        () =>
          supabase
            .from('campaign_leads')
            .select('id, lead_id, status, current_step_order, crm_status, sent_at, replied_at, bounced_at, unsubscribed_at, bounce_type, bounce_reason, smtp_code, last_error')
            .eq('campaign_id', campaign.id)
            .eq('workspace_id', workspace.id),
        { maxRows: MAX_ANALYTICS_ROWS }
      ),
      supabase
        .from('campaign_steps')
        .select('step_order, schedule_mode, variants')
        .eq('campaign_id', campaign.id)
        .order('step_order', { ascending: true }),
      supabase
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('campaign_id', campaign.id)
        .eq('workspace_id', workspace.id),
      fetchAllRows<any>(
        () =>
          supabase
            .from('email_tracking_events')
            .select('id, campaign_lead_id, event_type, occurred_at')
            .eq('campaign_id', campaign.id)
            .eq('workspace_id', workspace.id)
            .eq('is_bot', false)
            .in('event_type', ['open', 'click']),
        { maxRows: MAX_ANALYTICS_ROWS }
      ),
      fetchAllRows<any>(
        () =>
          supabase
            .from('campaign_bounce_events')
            .select('id, occurred_at, lead_email, sender_email, step_order, bounce_type, bounce_reason, smtp_code, detail')
            .eq('campaign_id', campaign.id)
            .eq('workspace_id', workspace.id),
        { maxRows: MAX_ANALYTICS_ROWS }
      ),
      // Which A/B variant each lead got per step (#13b). Errors before migration 059 adds the
      // columns; then the page just shows step totals.
      fetchAllRows<any>(
        () =>
          supabase
            .from('messages')
            .select('campaign_lead_id, step_order, variant_id')
            .eq('campaign_id', campaign.id)
            .eq('workspace_id', workspace.id)
            .eq('direction', 'outbound')
            .not('variant_id', 'is', null),
        { maxRows: MAX_ANALYTICS_ROWS }
      ),
    ]);

    if (leadsRes.error) throw new Error(leadsRes.error.message || 'Failed to load campaign leads');

    const leads = leadsRes.rows;
    const steps = stepsRes.data || [];
    const messagesCount = messagesCountRes.count || 0;
    const trackingEvents = trackingRes.rows;
    const dataTruncated = leadsRes.truncated || trackingRes.truncated || bounceEventsRes.truncated;

    const totalEnrolled = leads.length;
    let totalSent = 0;
    let totalReplied = 0;
    let totalBounced = 0;
    let totalUnsubscribed = 0;
    let totalPending = 0;
    let totalPositive = 0;
    let totalOpportunities = 0;

    for (const l of leads) {
      const isPositive = ['interested', 'meeting_booked', 'won'].includes(l.crm_status);
      const isOpp = ['meeting_booked', 'won'].includes(l.crm_status);
      if (isPositive) totalPositive++;
      if (isOpp) totalOpportunities++;

      if (l.status === 'replied' || l.status === 'auto_replied' || l.replied_at) {
        totalReplied++;
        totalSent++;
      } else if (l.status === 'bounced' || l.bounced_at) {
        totalBounced++;
        totalSent++;
      } else if (l.status === 'unsubscribed' || l.unsubscribed_at) {
        // Only attribute an unsubscribe to this campaign if it actually sent to the lead;
        // pre-send skips from another campaign's suppression (sent_at === null) are not double-counted.
        if (l.sent_at) {
          totalUnsubscribed++;
          totalSent++;
        }
      } else if (l.status === 'sent' || l.sent_at) {
        totalSent++;
      } else {
        totalPending++;
      }
    }

    const replyRate = totalSent > 0 ? Math.min(100, (totalReplied / totalSent) * 100).toFixed(1) : '0.0';
    const bounceRate = totalSent > 0 ? Math.min(100, (totalBounced / totalSent) * 100).toFixed(1) : '0.0';
    const unsubscribeRate = totalSent > 0 ? Math.min(100, (totalUnsubscribed / totalSent) * 100).toFixed(1) : '0.0';
    const positiveRate = totalReplied > 0 ? Math.min(100, (totalPositive / totalReplied) * 100).toFixed(1) : '0.0';

    // Structured Bounce Breakdown (Hard vs Soft vs Unknown + SMTP Reason Categories)
    const rawBounceEvents = (bounceEventsRes.rows || []) as Array<{
      id: string;
      occurred_at: string;
      lead_email: string;
      sender_email: string | null;
      step_order: number;
      bounce_type: string;
      bounce_reason: string;
      smtp_code: string | null;
      detail: string | null;
    }>;

    // Fallback to campaign_leads if campaign_bounce_events is empty for older historical bounces
    const effectiveBounceEvents =
      rawBounceEvents.length > 0
        ? rawBounceEvents
        : leads
            .filter((l: any) => l.status === 'bounced' || l.bounced_at)
            .map((l: any) => ({
              id: l.id,
              lead_id: l.lead_id as string | null,
              occurred_at: l.bounced_at || new Date().toISOString(),
              lead_email: 'unknown',
              sender_email: null,
              step_order: l.current_step_order || 1,
              bounce_type: l.bounce_type || 'hard',
              bounce_reason: l.bounce_reason || 'other',
              smtp_code: l.smtp_code || null,
              detail: l.last_error || null,
            }));

    // The list shows the newest 100; the counts below use every bounce.
    const bounceEventsForList = [...effectiveBounceEvents]
      .sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at)))
      .slice(0, 100);
    const fallbackLeadIds = bounceEventsForList
      .map((ev: any) => ev.lead_id)
      .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0);
    if (rawBounceEvents.length === 0 && fallbackLeadIds.length > 0) {
      const { data: emailRows } = await supabase
        .from('leads')
        .select('id, email')
        .in('id', fallbackLeadIds)
        .eq('workspace_id', workspace.id);
      const emailById = new Map((emailRows || []).map((r: any) => [r.id, r.email]));
      for (const ev of bounceEventsForList as any[]) {
        if (ev.lead_id && emailById.has(ev.lead_id)) ev.lead_email = emailById.get(ev.lead_id);
      }
    }
    const bounceEventsResponse = bounceEventsForList.map(({ lead_id: _leadId, ...rest }: any) => rest);

    let hardBounces = 0;
    let softBounces = 0;
    let unknownBounces = 0;
    const reasonCounts: Record<string, number> = {
      invalid_recipient: 0,
      mailbox_disabled: 0,
      policy_blocked: 0,
      bad_domain: 0,
      routing_error: 0,
      other: 0,
    };

    for (const ev of effectiveBounceEvents) {
      if (ev.bounce_type === 'hard') hardBounces++;
      else if (ev.bounce_type === 'soft') softBounces++;
      else unknownBounces++;

      const rk = ev.bounce_reason in reasonCounts ? ev.bounce_reason : 'other';
      reasonCounts[rk] = (reasonCounts[rk] || 0) + 1;
    }

    const reasonDenom = effectiveBounceEvents.length || 1;
    const bounceReasons = Object.entries(reasonCounts).map(([reason, count]) => ({
      reason,
      count,
      percentage: effectiveBounceEvents.length > 0 ? Number(((count / reasonDenom) * 100).toFixed(1)) : 0,
    }));

    // Compute live human Open and Click metrics from email_tracking_events (deduplicated per sent lead)
    const sentLeadIdSet = new Set(
      leads
        .filter((l) => Boolean(l.sent_at) || ['sent', 'replied', 'bounced', 'completed'].includes(l.status))
        .map((l) => l.id)
    );
    const uniqueOpenLeads = new Set(
      trackingEvents
        .filter((e) => e.event_type === 'open' && (!sentLeadIdSet.size || sentLeadIdSet.has(e.campaign_lead_id)))
        .map((e) => e.campaign_lead_id)
    );
    const uniqueClickLeads = new Set(
      trackingEvents
        .filter((e) => e.event_type === 'click' && (!sentLeadIdSet.size || sentLeadIdSet.has(e.campaign_lead_id)))
        .map((e) => e.campaign_lead_id)
    );

    const totalUniqueOpens = uniqueOpenLeads.size;
    const totalUniqueClicks = uniqueClickLeads.size;
    const openRate = totalSent > 0 ? Math.min(100, (totalUniqueOpens / totalSent) * 100).toFixed(1) : '0.0';
    const clickRate = totalSent > 0 ? Math.min(100, (totalUniqueClicks / totalSent) * 100).toFixed(1) : '0.0';

    const variantStats = variantSendsRes.error
      ? new Map<number, null>()
      : computeVariantStats(steps, leads, variantSendsRes.rows, uniqueOpenLeads);

    // Per-step breakdown
    const stepBreakdown = steps.map((s) => {
      // A lead has sent step s.step_order only if it advanced beyond s.step_order,
      // or is at s.step_order and no longer pending/queued (i.e. sent/replied/bounced/completed).
      const stepLeads = leads.filter((l) => {
        const order = l.current_step_order || 1;
        if (order > s.step_order) return true;
        if (order === s.step_order && l.status !== 'pending' && l.status !== 'queued') {
          return Boolean(l.sent_at || ['sent', 'replied', 'bounced', 'completed'].includes(l.status));
        }
        return false;
      });
      const stepSent = stepLeads.length;
      const stepLeadIds = new Set(stepLeads.map((l) => l.id));
      const stepOpens = Array.from(uniqueOpenLeads).filter((id) => stepLeadIds.has(id)).length;
      const stepClicks = Array.from(uniqueClickLeads).filter((id) => stepLeadIds.has(id)).length;
      const stepReplied = leads.filter((l) => (l.current_step_order || 1) === s.step_order && (l.status === 'replied' || l.replied_at)).length;
      const stepPositive = leads.filter(
        (l) => (l.current_step_order || 1) === s.step_order && ['interested', 'meeting_booked', 'won'].includes(l.crm_status)
      ).length;
      const stepOpps = leads.filter(
        (l) => (l.current_step_order || 1) === s.step_order && ['meeting_booked', 'won'].includes(l.crm_status)
      ).length;
      const stepRate = stepSent > 0 ? ((stepReplied / stepSent) * 100).toFixed(1) : '0.0';
      const stepOpenRate = stepSent > 0 ? ((stepOpens / stepSent) * 100).toFixed(1) : '0.0';
      const stepClickRate = stepSent > 0 ? ((stepClicks / stepSent) * 100).toFixed(1) : '0.0';

      return {
        step_order: s.step_order,
        schedule_mode: s.schedule_mode,
        variants_count: s.variants?.length || 1,
        sent: stepSent,
        opened: stepOpens,
        open_rate: `${stepOpenRate}%`,
        clicked: stepClicks,
        click_rate: `${stepClickRate}%`,
        replied: stepReplied,
        reply_rate: `${stepRate}%`,
        positive_replies: stepPositive,
        opportunities: stepOpps,
        variants: variantStats.get(s.step_order) ?? null,
      };
    });

    // Build 14-day daily time-series for Campaign Analytics graphs
    const days: string[] = [];
    for (let i = 13; i >= 0; i--) {
      days.push(new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10));
    }
    const dayMap = new Map<string, { day: string; sent: number; opened: number; clicked: number; replied: number }>();
    for (const d of days) {
      dayMap.set(d, { day: d.slice(5), sent: 0, opened: 0, clicked: 0, replied: 0 });
    }
    for (const l of leads) {
      const sKey = l.sent_at ? String(l.sent_at).slice(0, 10) : '';
      if (sKey && dayMap.has(sKey)) dayMap.get(sKey)!.sent += 1;
      const rKey = l.replied_at ? String(l.replied_at).slice(0, 10) : '';
      if (rKey && dayMap.has(rKey)) dayMap.get(rKey)!.replied += 1;
    }
    for (const ev of trackingEvents as any[]) {
      const tsRaw = ev.occurred_at || ev.created_at;
      const eKey = tsRaw ? String(tsRaw).slice(0, 10) : '';
      if (eKey && dayMap.has(eKey)) {
        if (ev.event_type === 'open') dayMap.get(eKey)!.opened += 1;
        if (ev.event_type === 'click') dayMap.get(eKey)!.clicked += 1;
      }
    }

    return NextResponse.json({
      success: true,
      campaign: {
        id: campaign.id,
        name: campaign.name,
        status: campaign.status,
      },
      metrics: {
        total_enrolled: totalEnrolled,
        total_sent: totalSent,
        total_opened: totalUniqueOpens,
        open_rate: `${openRate}%`,
        total_clicked: totalUniqueClicks,
        click_rate: `${clickRate}%`,
        total_replied: totalReplied,
        total_bounced: totalBounced,
        hard_bounces: hardBounces,
        soft_bounces: softBounces,
        unknown_bounces: unknownBounces,
        total_unsubscribed: totalUnsubscribed,
        unsubscribe_rate: `${unsubscribeRate}%`,
        total_pending: totalPending,
        reply_rate: `${replyRate}%`,
        bounce_rate: `${bounceRate}%`,
        positive_reply_rate: `${positiveRate}%`,
        total_positive_replies: totalPositive,
        opportunities_count: totalOpportunities,
        opportunities_value: 0,
        click_rate_display: `${clickRate}%`,
        messages_count: messagesCount,
      },
      bounce_reasons: bounceReasons,
      bounce_events: bounceEventsResponse,
      data_truncated: dataTruncated,
      daily_series: Array.from(dayMap.values()),
      step_analytics: stepBreakdown,
    });
  } catch (err: any) {
    console.error('GET /api/campaigns/[id]/analytics error:', err);
    return safeApiError(err, { service: 'campaigns:[id]:analytics', action: 'handler_error', fallbackMessage: 'Failed to fetch campaign analytics', request });
  }
}
