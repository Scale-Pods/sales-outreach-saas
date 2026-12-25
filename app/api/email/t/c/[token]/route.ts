import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { validateWebhookUrl } from '@/lib/email/ssrf';
import { detectTrackingBotHit } from '@/lib/email/tracking-guard';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { evaluateAndEnrollSubsequences } from '@/lib/email/subsequences';
import { decodeHtmlUrl } from '@/lib/email/html-url';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const params = await context.params;
  try {
    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'public_click_track',
      limit: 120,
      windowMs: 60_000,
      request,
    });
    if (rateLimited) return rateLimited;

    const token = params.token;
    if (!token) {
      return NextResponse.json({ error: 'Token is required' }, { status: 400 });
    }

    const admin = createAdminClient();

    const { data: link, error } = await admin
      .from('tracking_links')
      .select('token, workspace_id, campaign_id, campaign_lead_id, destination_url, type')
      .eq('token', token)
      .eq('type', 'click')
      .maybeSingle();

    if (error || !link || !link.destination_url) {
      return NextResponse.json({ error: 'Invalid or expired tracking link' }, { status: 404 });
    }

    // SSRF & Open-Redirect Defense: Validate destination URL is strictly public http:// or https://
    // Links saved before the "&amp;" fix still hold the address as it was written in HTML.
    const dest = decodeHtmlUrl(link.destination_url.trim());
    if (!dest.startsWith('http://') && !dest.startsWith('https://')) {
      return NextResponse.json({ error: 'Disallowed destination URL protocol' }, { status: 400 });
    }
    const ssrfCheck = await validateWebhookUrl(dest, { allowLocal: false });
    if (!ssrfCheck.safe) {
      return NextResponse.json({ error: 'Disallowed destination URL host' }, { status: 400 });
    }

    // Record click event (tagged for bot / security scanner / <5s prefetch filtering)
    try {
      const { data: clRow } = await admin
        .from('campaign_leads')
        .select('sent_at')
        .eq('id', link.campaign_lead_id)
        .maybeSingle();

      const rawIp =
        request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        request.headers.get('cf-connecting-ip') ||
        request.headers.get('x-real-ip') ||
        '127.0.0.1';

      const ipHash = crypto.createHash('sha256').update(rawIp).digest('hex');
      const userAgent = (request.headers.get('user-agent') || '').slice(0, 500);
      const botCheck = detectTrackingBotHit({
        userAgent,
        sentAt: clRow?.sent_at || null,
        hitAt: new Date(),
      });

      await admin.from('email_tracking_events').insert({
        workspace_id: link.workspace_id,
        campaign_id: link.campaign_id,
        campaign_lead_id: link.campaign_lead_id,
        token: link.token,
        event_type: 'click',
        user_agent: userAgent,
        ip_hash: ipHash,
        is_bot: botCheck.isBot,
        bot_reason: botCheck.botReason,
      });

      if (!botCheck.isBot && link.campaign_lead_id) {
        await evaluateAndEnrollSubsequences({
          workspaceId: link.workspace_id,
          campaignId: link.campaign_id,
          campaignLeadId: link.campaign_lead_id,
          isClick: true,
        }).catch(() => {});
      }
    } catch (trackErr) {
      console.warn('[click] click tracking event error:', trackErr);
    }

    // Redirect to destination URL
    return NextResponse.redirect(dest, { status: 302 });
  } catch (err: any) {
    console.error('[click] tracking redirect error:', err);
    return NextResponse.json({ error: 'Internal redirect error' }, { status: 500 });
  }
}
