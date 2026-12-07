import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { detectTrackingBotHit } from '@/lib/email/tracking-guard';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';

export const dynamic = 'force-dynamic';

// 1x1 transparent GIF byte stream
const TRANSPARENT_1X1_GIF = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64'
);

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const params = await context.params;
  const token = params.token;

  try {
    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'public_open_track',
      limit: 180,
      windowMs: 60_000,
      request,
    });
    if (rateLimited) return rateLimited;

    if (token) {
      const admin = createAdminClient();

      const { data: link } = await admin
        .from('tracking_links')
        .select('token, workspace_id, campaign_id, campaign_lead_id, type')
        .eq('token', token)
        .eq('type', 'open')
        .maybeSingle();

      if (link) {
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
          event_type: 'open',
          user_agent: userAgent,
          ip_hash: ipHash,
          is_bot: botCheck.isBot,
          bot_reason: botCheck.botReason,
        });
      }
    }
  } catch (err) {
    // Silently swallow errors to avoid leaking internal errors on public tracking pixel
    console.warn('[pixel] open tracking record error:', err);
  }

  return new NextResponse(TRANSPARENT_1X1_GIF, {
    status: 200,
    headers: {
      'Content-Type': 'image/gif',
      'Content-Length': TRANSPARENT_1X1_GIF.length.toString(),
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
      Pragma: 'no-cache',
      Expires: '0',
    },
  });
}
