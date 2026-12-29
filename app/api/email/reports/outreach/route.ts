import { readRange } from "@/lib/date-range";
import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { fetchAllRows } from '@/lib/email/chunked-supabase';

export const dynamic = 'force-dynamic';

function pctDelta(curr: number, prev: number): number {
  if (prev === 0) return curr > 0 ? 100 : 0;
  return Number((((curr - prev) / prev) * 100).toFixed(1));
}

function toDayKey(iso: string): string {
  return iso.slice(0, 10);
}

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const { searchParams } = new URL(request.url);
    const campaignId = searchParams.get('campaignId') || 'all';
    const range = readRange(searchParams);
    // "All time" is charted over the last year; the previous period is the same length just before
    const now = range.to ? Math.min(Date.parse(range.to), Date.now()) : Date.now();
    const currStartTs = range.from ? Date.parse(range.from) : now - 365 * 86400_000;
    const days = Math.max(1, Math.min(365, Math.ceil((now - currStartTs) / 86400_000)));
    const prevStartTs = currStartTs - (now - currStartTs);
    const prevStartIso = new Date(prevStartTs).toISOString();

    // Row reads are paged: one select stops at PostgREST's max-rows (1,000 by
    // default), which made every figure wrong once a workspace passed that size.
    const [{ data: campaigns }, { data: accounts }, msgRes, trackRes, leadRes] = await Promise.all([
      supabase
        .from('campaigns')
        .select('id, name, status, track_opens')
        .eq('workspace_id', workspace.id)
        .order('created_at', { ascending: false }),
      supabase
        .from('email_accounts')
        .select('id, email, display_name, is_active, connection_status')
        .eq('workspace_id', workspace.id),
      fetchAllRows(() => {
        let q = supabase
          .from('messages')
          .select('id, campaign_id, email_account_id, campaign_lead_id, direction, received_at, created_at')
          .eq('workspace_id', workspace.id)
          .gte('created_at', prevStartIso);
        if (campaignId !== 'all') q = q.eq('campaign_id', campaignId);
        return q;
      }),
      fetchAllRows(() => {
        let q = supabase
          .from('email_tracking_events')
          .select('id, campaign_id, campaign_lead_id, event_type, occurred_at')
          .eq('workspace_id', workspace.id)
          .eq('is_bot', false)
          .gte('occurred_at', prevStartIso);
        if (campaignId !== 'all') q = q.eq('campaign_id', campaignId);
        return q;
      }),
      fetchAllRows(() => {
        let q = supabase
          .from('campaign_leads')
          .select('id, campaign_id, assigned_account_id, crm_status, sent_at, replied_at')
          .eq('workspace_id', workspace.id);
        if (campaignId !== 'all') q = q.eq('campaign_id', campaignId);
        return q;
      }),
    ]);
    const msgRows = msgRes.rows;
    const trackRows = trackRes.rows;
    const clRows = leadRes.rows;
    const truncated = msgRes.truncated || trackRes.truncated || leadRes.truncated;

    const messages = msgRows || [];
    const tracking = trackRows || [];
    const leads = clRows || [];

    const untrackedCampaigns = new Set(
      (campaigns || []).filter((c: any) => c.track_opens === false).map((c: any) => c.id)
    );

    const summarizeWindow = (startTs: number, endTs: number) => {
      const wMsgs = messages.filter((m: any) => {
        const ts = new Date(m.received_at || m.created_at).getTime();
        return ts >= startTs && ts <= endTs;
      });
      const wTrack = tracking.filter((t: any) => {
        const ts = new Date(t.occurred_at).getTime();
        return ts >= startTs && ts <= endTs;
      });

      const outbound = wMsgs.filter((m: any) => m.direction === 'outbound');
      const inbound = wMsgs.filter((m: any) => m.direction === 'inbound');
      const opens = wTrack.filter((t: any) => t.event_type === 'open');
      const clicks = wTrack.filter((t: any) => t.event_type === 'click');

      const totalSent = outbound.length;
      const sequenceStarted = new Set(outbound.map((m: any) => m.campaign_lead_id).filter(Boolean)).size;
      const uniqueRepliedLeads = new Set(inbound.map((m: any) => m.campaign_lead_id).filter(Boolean)).size;
      const uniqueOpens = new Set(opens.map((t: any) => t.campaign_lead_id).filter(Boolean)).size;
      const uniqueClicks = new Set(clicks.map((t: any) => t.campaign_lead_id).filter(Boolean)).size;

      const replyRate = sequenceStarted > 0 ? Math.min(100, Number(((uniqueRepliedLeads / sequenceStarted) * 100).toFixed(2))) : 0;
      // Opens can only happen where open tracking is on, so measure them against those sends.
      const openTracked = new Set(
        outbound
          .filter((m: any) => m.campaign_lead_id && !untrackedCampaigns.has(m.campaign_id))
          .map((m: any) => m.campaign_lead_id)
      ).size;
      const openRate = openTracked > 0 ? Math.min(100, Number(((uniqueOpens / openTracked) * 100).toFixed(2))) : 0;
      const opensOff = openTracked === 0 && sequenceStarted > 0 && uniqueOpens === 0;
      const clickRate = sequenceStarted > 0 ? Math.min(100, Number(((uniqueClicks / sequenceStarted) * 100).toFixed(2))) : 0;

      // CRM outcomes belong to the period of the lead's reply (or first send when
      // no reply is recorded). Counting all leads made both periods identical,
      // so the change was always 0%.
      const wLeads = leads.filter((l: any) => {
        const iso = l.replied_at || l.sent_at;
        if (!iso) return false;
        const ts = new Date(iso).getTime();
        return ts >= startTs && ts <= endTs;
      });
      const positiveCount = wLeads.filter((l: any) =>
        ['interested', 'meeting_booked', 'meeting_completed', 'won'].includes(l.crm_status || '')
      ).length;
      const opportunitiesCount = wLeads.filter((l: any) =>
        ['interested', 'meeting_booked', 'meeting_completed'].includes(l.crm_status || '')
      ).length;
      const conversionsCount = wLeads.filter((l: any) => l.crm_status === 'won').length;
      const positiveReplyRate =
        uniqueRepliedLeads > 0 ? Number(((positiveCount / uniqueRepliedLeads) * 100).toFixed(2)) : 0;

      return {
        totalSent,
        sequenceStarted,
        uniqueRepliedLeads,
        replyRate,
        uniqueOpens,
        openRate,
        opensOff,
        uniqueClicks,
        clickRate,
        positiveCount,
        positiveReplyRate,
        opportunitiesCount,
        conversionsCount,
      };
    };

    const curr = summarizeWindow(currStartTs, now);
    const prev = summarizeWindow(prevStartTs, currStartTs - 1);

    // Build daily time series across [currStartTs, now]
    const seriesMap = new Map<
      string,
      {
        isoDate: string;
        date: string;
        totalSent: number;
        totalOpens: number;
        uniqueOpenLeads: Set<string>;
        totalReplies: number;
        clicks: number;
      }
    >();

    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now - i * 86400_000);
      const isoDate = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      seriesMap.set(isoDate, {
        isoDate,
        date: label,
        totalSent: 0,
        totalOpens: 0,
        uniqueOpenLeads: new Set<string>(),
        totalReplies: 0,
        clicks: 0,
      });
    }

    for (const m of messages) {
      const iso = m.received_at || m.created_at;
      const ts = new Date(iso).getTime();
      if (ts < currStartTs || ts > now) continue;
      const bucket = seriesMap.get(toDayKey(new Date(ts).toISOString()));
      if (!bucket) continue;
      if (m.direction === 'outbound') bucket.totalSent++;
      // campaign replies only, like the reply rate above: other mail in the inbox isn't a reply
      else if (m.direction === 'inbound' && m.campaign_lead_id) bucket.totalReplies++;
    }

    for (const t of tracking) {
      const ts = new Date(t.occurred_at).getTime();
      if (ts < currStartTs || ts > now) continue;
      const bucket = seriesMap.get(toDayKey(new Date(ts).toISOString()));
      if (!bucket) continue;
      if (t.event_type === 'open') {
        bucket.totalOpens++;
        if (t.campaign_lead_id) bucket.uniqueOpenLeads.add(t.campaign_lead_id);
      } else if (t.event_type === 'click') {
        bucket.clicks++;
      }
    }

    const timeSeries = Array.from(seriesMap.values()).map((b) => ({
      isoDate: b.isoDate,
      date: b.date,
      totalSent: b.totalSent,
      totalOpens: b.totalOpens,
      uniqueOpens: b.uniqueOpenLeads.size,
      totalReplies: b.totalReplies,
      clicks: b.clicks,
    }));

    // Breakdown tables (Current Period)
    const currMsgs = messages.filter((m: any) => new Date(m.received_at || m.created_at).getTime() >= currStartTs && new Date(m.received_at || m.created_at).getTime() <= now);
    const currTrack = tracking.filter((t: any) => new Date(t.occurred_at).getTime() >= currStartTs && new Date(t.occurred_at).getTime() <= now);

    const pct = (num: number, den: number) =>
      den > 0 ? Math.min(100, Number(((num / den) * 100).toFixed(1))) : 0;

    const campaignBreakdown = (campaigns || []).map((c: any) => {
      const cMsgs = currMsgs.filter((m: any) => m.campaign_id === c.id);
      const sentMsgs = cMsgs.filter((m: any) => m.direction === 'outbound');
      const sentLeadsSet = new Set(sentMsgs.map((m: any) => m.campaign_lead_id).filter(Boolean));
      const sent = sentLeadsSet.size > 0 ? sentLeadsSet.size : sentMsgs.length;
      const replied = new Set(
        cMsgs
          .filter((m: any) => m.direction === 'inbound' && m.campaign_lead_id)
          .map((m: any) => m.campaign_lead_id)
      ).size;
      const opened = new Set(
        currTrack
          .filter((t: any) => t.campaign_id === c.id && t.event_type === 'open' && t.campaign_lead_id)
          .map((t: any) => t.campaign_lead_id)
      ).size;
      const clicked = new Set(
        currTrack
          .filter((t: any) => t.campaign_id === c.id && t.event_type === 'click' && t.campaign_lead_id)
          .map((t: any) => t.campaign_lead_id)
      ).size;
      const cLeads = leads.filter((l: any) => l.campaign_id === c.id);
      const opportunities = cLeads.filter((l: any) =>
        ['interested', 'meeting_booked', 'meeting_completed', 'won'].includes(l.crm_status)
      ).length;
      const won = cLeads.filter((l: any) => l.crm_status === 'won').length;

      return {
        id: c.id,
        name: c.name,
        status: c.status,
        sent,
        opened,
        open_rate: pct(opened, sent),
        opens_off: c.track_opens === false && opened === 0,
        clicked,
        click_rate: pct(clicked, sent),
        replied,
        reply_rate: pct(replied, sent),
        opportunities,
        won,
      };
    });

    const leadIdToAccount = new Map<string, string>();
    for (const l of leads) {
      if (l.id && l.assigned_account_id) leadIdToAccount.set(l.id, l.assigned_account_id);
    }

    const accountBreakdown = (accounts || []).map((a: any) => {
      const aMsgs = currMsgs.filter((m: any) => m.email_account_id === a.id);
      const sentMsgs = aMsgs.filter((m: any) => m.direction === 'outbound');
      const sentLeadsSet = new Set(sentMsgs.map((m: any) => m.campaign_lead_id).filter(Boolean));
      const sent = sentLeadsSet.size > 0 ? sentLeadsSet.size : sentMsgs.length;
      const replied = new Set(
        aMsgs
          .filter((m: any) => m.direction === 'inbound' && m.campaign_lead_id)
          .map((m: any) => m.campaign_lead_id)
      ).size;
      const opened = new Set(
        currTrack
          .filter((t: any) => t.event_type === 'open' && leadIdToAccount.get(t.campaign_lead_id) === a.id)
          .map((t: any) => t.campaign_lead_id)
      ).size;
      const clicked = new Set(
        currTrack
          .filter((t: any) => t.event_type === 'click' && leadIdToAccount.get(t.campaign_lead_id) === a.id)
          .map((t: any) => t.campaign_lead_id)
      ).size;
      const aLeads = leads.filter((l: any) => l.assigned_account_id === a.id);
      const opportunities = aLeads.filter((l: any) =>
        ['interested', 'meeting_booked', 'meeting_completed', 'won'].includes(l.crm_status)
      ).length;
      const won = aLeads.filter((l: any) => l.crm_status === 'won').length;

      return {
        id: a.id,
        email: a.email,
        display_name: a.display_name,
        status: a.is_active === false ? 'paused' : a.connection_status === 'needs_reconnect' ? 'error' : 'active',
        sent,
        opened,
        open_rate: pct(opened, sent),
        clicked,
        click_rate: pct(clicked, sent),
        replied,
        reply_rate: pct(replied, sent),
        opportunities,
        won,
      };
    });

    return NextResponse.json({
      success: true,
      days,
      // True when a workspace had more rows than one report reads (100k per table).
      truncated,
      campaigns: campaigns || [],
      kpis: {
        totalSent: { value: curr.totalSent, deltaPct: pctDelta(curr.totalSent, prev.totalSent) },
        sequenceStarted: { value: curr.sequenceStarted, deltaPct: pctDelta(curr.sequenceStarted, prev.sequenceStarted) },
        replyRate: { value: curr.replyRate, count: curr.uniqueRepliedLeads, deltaPct: pctDelta(curr.replyRate, prev.replyRate) },
        openRate: { value: curr.openRate, count: curr.uniqueOpens, off: curr.opensOff, deltaPct: pctDelta(curr.openRate, prev.openRate) },
        clickRate: { value: curr.clickRate, count: curr.uniqueClicks, deltaPct: pctDelta(curr.clickRate, prev.clickRate) },
        positiveReplyRate: {
          value: curr.positiveReplyRate,
          count: curr.positiveCount,
          deltaPct: pctDelta(curr.positiveReplyRate, prev.positiveReplyRate),
        },
        opportunities: { value: curr.opportunitiesCount, deltaPct: pctDelta(curr.opportunitiesCount, prev.opportunitiesCount) },
        conversions: { value: curr.conversionsCount, deltaPct: pctDelta(curr.conversionsCount, prev.conversionsCount) },
      },
      timeSeries,
      campaignBreakdown,
      accountBreakdown,
    });
  } catch (err: any) {
    console.error('GET /api/reports/outreach error:', err);
    return safeApiError(err, { service: 'reports:outreach', action: 'handler_error', fallbackMessage: 'Failed to load outreach reports', request });
  }
}
