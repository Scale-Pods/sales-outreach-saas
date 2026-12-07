import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user);
    const accountId = (await context.params).id;

    const { data: account } = await supabase
      .from('email_accounts')
      .select('id, email')
      .eq('id', accountId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (!account) {
      return NextResponse.json({ success: false, error: 'Account not found' }, { status: 404 });
    }

    const sinceDate = new Date(Date.now() - 6 * 86400_000);
    sinceDate.setUTCHours(0, 0, 0, 0);
    const sinceIso = sinceDate.toISOString();

    const [{ data: msgs }, { data: leads }] = await Promise.all([
      supabase
        .from('messages')
        .select('id, direction, received_at, created_at')
        .eq('workspace_id', workspace.id)
        .eq('email_account_id', accountId)
        .gte('created_at', sinceIso),
      supabase
        .from('campaign_leads')
        .select('id, status, bounced_at, sent_at')
        .eq('workspace_id', workspace.id)
        .eq('assigned_account_id', accountId),
    ]);

    const leadIds = (leads || []).map((l: any) => l.id).filter(Boolean);
    let opensCount = 0;
    if (leadIds.length > 0) {
      const { count } = await supabase
        .from('email_tracking_events')
        .select('id', { count: 'exact', head: true })
        .eq('workspace_id', workspace.id)
        .eq('event_type', 'open')
        .in('campaign_lead_id', leadIds.slice(0, 500))
        .gte('occurred_at', sinceIso);
      opensCount = count || 0;
    }

    const days: Array<{ iso: string; label: string; sent: number; bounced: number }> = [];
    const dayMap = new Map<string, { iso: string; label: string; sent: number; bounced: number }>();

    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400_000);
      const iso = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const entry = { iso, label, sent: 0, bounced: 0 };
      days.push(entry);
      dayMap.set(iso, entry);
    }

    let totalSent = 0;
    let totalReplied = 0;
    let totalBounced = 0;

    for (const m of msgs || []) {
      const key = String(m.received_at || m.created_at || '').slice(0, 10);
      if (m.direction === 'outbound') {
        totalSent++;
        if (dayMap.has(key)) dayMap.get(key)!.sent++;
      } else if (m.direction === 'inbound') {
        totalReplied++;
      }
    }

    for (const l of leads || []) {
      if (l.status === 'bounced' && l.bounced_at) {
        const key = String(l.bounced_at).slice(0, 10);
        if (dayMap.has(key)) {
          dayMap.get(key)!.bounced++;
          totalBounced++;
        }
      }
    }

    return NextResponse.json({
      success: true,
      summary: {
        sent: totalSent,
        opened: opensCount,
        replied: totalReplied,
        bounced: totalBounced,
      },
      series: days,
    });
  } catch (err: any) {
    console.error('GET /api/email-accounts/[id]/activity error:', err);
    return safeApiError(err, { service: 'email-accounts:[id]:activity', action: 'handler_error', fallbackMessage: 'Failed loading account activity', request });
  }
}
