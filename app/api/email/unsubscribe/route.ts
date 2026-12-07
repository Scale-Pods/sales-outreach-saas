import { NextRequest, NextResponse, after } from 'next/server';
import { verifyUnsubscribeToken } from '@/lib/email/unsubscribe';
import { dispatchWebhookEvent } from '@/lib/email/supabase-webhooks';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { recordAuditLog } from '@/lib/email/audit-log';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';

export const dynamic = 'force-dynamic';

export async function processWorkspaceUnsubscribe(
  campaignId: string,
  leadId: string,
  reason: string
): Promise<{ found: boolean; campaignName: string | null; suppressedCount: number }> {
  const admin = createAdminClient();
  const nowIso = new Date().toISOString();

  // `leadId` in generateUnsubscribeToken may be `campaign_leads.id` OR `leads.id`
  let campLeadRes = await admin
    .from('campaign_leads')
    .select('id, workspace_id, campaign_id, lead_id, campaigns(name)')
    .eq('id', leadId)
    .eq('campaign_id', campaignId)
    .maybeSingle();

  if (!campLeadRes.data) {
    campLeadRes = await admin
      .from('campaign_leads')
      .select('id, workspace_id, campaign_id, lead_id, campaigns(name)')
      .eq('lead_id', leadId)
      .eq('campaign_id', campaignId)
      .maybeSingle();
  }

  const campLead = campLeadRes.data;
  if (!campLead) {
    return { found: false, campaignName: null, suppressedCount: 0 };
  }

  const campaignName: string | null = (campLead.campaigns as any)?.name || null;

  const { data: leadRow } = await admin
    .from('leads')
    .select('id, email')
    .eq('id', campLead.lead_id)
    .maybeSingle();

  const normalizedEmail = leadRow?.email ? String(leadRow.email).toLowerCase().trim() : '';

  // Collect ALL lead IDs in this workspace sharing that email (handles deduplication safety)
  let workspaceLeadIds: string[] = [campLead.lead_id];
  if (normalizedEmail) {
    const { data: matchingLeads } = await admin
      .from('leads')
      .select('id')
      .eq('workspace_id', campLead.workspace_id)
      .ilike('email', normalizedEmail);
    if (matchingLeads && matchingLeads.length > 0) {
      workspaceLeadIds = Array.from(new Set(matchingLeads.map((l: any) => l.id)));
    }

    await admin.from('global_blocklist').upsert(
      {
        workspace_id: campLead.workspace_id,
        value: normalizedEmail,
        type: 'email',
        reason: 'one_click_unsubscribe',
      },
      { onConflict: 'workspace_id,value' }
    );
  }

  // Workspace-Wide Immediate Suppression across EVERY campaign for this prospect email
  const { data: suppressedRows } = await admin
    .from('campaign_leads')
    .update({
      status: 'unsubscribed',
      crm_status: 'unsubscribe',
      unsubscribed_at: nowIso,
      next_send_at: null,
      dispatch_lock_until: null,
      updated_at: nowIso,
    })
    .eq('workspace_id', campLead.workspace_id)
    .in('lead_id', workspaceLeadIds)
    .select('id');

  const suppressedCount = suppressedRows?.length || 0;

  await recordAuditLog({
    workspaceId: campLead.workspace_id,
    action: 'compliance.one_click_unsubscribe',
    resourceType: 'lead',
    resourceId: campLead.lead_id,
    affectedCount: suppressedCount,
    metadata: {
      campaign_id: campaignId,
      reason,
      suppressed_campaign_leads: suppressedCount,
    },
  });

  after(async () => {
    try {
      await dispatchWebhookEvent(campLead.workspace_id, 'email.unsubscribed', {
        lead_id: campLead.id,
        campaign_id: campaignId,
        campaign_name: campaignName,
        reason,
        suppressed_count: suppressedCount,
        timestamp: Date.now(),
      });
    } catch (e) {
      console.warn('Unsubscribe webhook failed:', e);
    }
  });

  return { found: true, campaignName, suppressedCount };
}

export async function GET(request: NextRequest) {
  const rateLimited = await enforcePersistentRateLimit({
    namespace: 'public_unsubscribe',
    limit: 60,
    windowMs: 60_000,
    request,
  });
  if (rateLimited) return rateLimited;

  const token = request.nextUrl.searchParams.get('token');
  if (!token) {
    return new NextResponse(renderUnsubscribeHtml('Invalid or missing unsubscribe link.', false), {
      status: 400,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  const verified = verifyUnsubscribeToken(token);
  if (!verified) {
    return new NextResponse(renderUnsubscribeHtml('Invalid or expired unsubscribe link.', false), {
      status: 400,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  const result = await processWorkspaceUnsubscribe(
    verified.campaignId,
    verified.leadId,
    'one_click_link'
  );
  if (!result.found) {
    return new NextResponse(renderUnsubscribeHtml('Subscription record not found.', false), {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  return new NextResponse(
    renderUnsubscribeHtml(
      `You have been unsubscribed${result.campaignName ? ` from "${result.campaignName}" and all related sequences` : ''}. You will receive no further emails.`,
      true
    ),
    {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    }
  );
}

export async function POST(request: NextRequest) {
  const rateLimited = await enforcePersistentRateLimit({
    namespace: 'public_unsubscribe',
    limit: 60,
    windowMs: 60_000,
    request,
  });
  if (rateLimited) return rateLimited;

  const token = request.nextUrl.searchParams.get('token');
  if (!token) {
    return NextResponse.json({ success: false, error: 'Missing unsubscribe token' }, { status: 400 });
  }

  const verified = verifyUnsubscribeToken(token);
  if (!verified) {
    return NextResponse.json({ success: false, error: 'Invalid or tampered unsubscribe token' }, { status: 400 });
  }

  const result = await processWorkspaceUnsubscribe(
    verified.campaignId,
    verified.leadId,
    'rfc_8058_one_click'
  );
  if (!result.found) {
    return NextResponse.json({ success: false, error: 'Subscription record not found' }, { status: 404 });
  }

  return NextResponse.json({
    success: true,
    message: 'Successfully unsubscribed via RFC 8058 one-click request',
    suppressedCount: result.suppressedCount,
  });
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderUnsubscribeHtml(message: string, isSuccess: boolean): string {
  const safeMessage = escapeHtml(message);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="icon" href="/brand/scalepods-icon.png">
  <title>${isSuccess ? 'Unsubscribed' : 'Unsubscribe Error'} — ScalePods</title>
  <style>
    body {
      margin: 0;
      padding: 16px;
      background-color: #09090B;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #f4f4f5;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      box-sizing: border-box;
    }
    .card {
      background: #101013;
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 16px;
      padding: 36px 28px;
      max-width: 460px;
      width: 100%;
      text-align: center;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 44px;
      height: 44px;
      border-radius: 12px;
      margin-bottom: 16px;
      background: ${isSuccess ? 'rgba(16, 185, 129, 0.12)' : 'rgba(244, 63, 94, 0.12)'};
      border: 1px solid ${isSuccess ? 'rgba(16, 185, 129, 0.3)' : 'rgba(244, 63, 94, 0.3)'};
      color: ${isSuccess ? '#34d399' : '#fb7185'};
      font-size: 20px;
      font-weight: 700;
    }
    h1 {
      font-size: 19px;
      font-weight: 600;
      margin: 0 0 10px 0;
      color: #ffffff;
    }
    p {
      font-size: 13px;
      line-height: 1.6;
      color: #a1a1aa;
      margin: 0;
    }
  </style>
</head>
<body>
  <main class="card" role="main">
    <div class="badge" aria-hidden="true">${isSuccess ? '&#10003;' : '!'}</div>
    <h1>${isSuccess ? 'Unsubscribe Confirmed' : 'Unable to Unsubscribe'}</h1>
    <p>${safeMessage}</p>
  </main>
</body>
</html>`;
}
