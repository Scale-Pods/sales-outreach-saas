import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import {
  hashNotificationToken,
  verifyNotificationToken,
} from '@/lib/email/notification-tokens';
import { escapeHtmlStrict } from '@/lib/email/notification-template';

export const dynamic = 'force-dynamic';

function renderVerifyHtml(opts: {
  mode: 'confirm' | 'verified' | 'error';
  email?: string;
  token?: string;
  message?: string;
}): string {
  const title =
    opts.mode === 'confirm'
      ? 'Confirm this notification address'
      : opts.mode === 'verified'
      ? 'Notification address confirmed'
      : 'Invalid or expired link';

  const badgeHtml =
    opts.mode === 'confirm'
      ? `<div class="badge badge-brand">&#9993;</div>`
      : opts.mode === 'verified'
      ? `<div class="badge badge-ok">&#10003;</div>`
      : `<div class="badge badge-error">!</div>`;

  const bodyHtml =
    opts.mode === 'confirm'
      ? `
      <h1>Confirm this notification address</h1>
      <p>Confirm below to verify <strong>${escapeHtmlStrict(opts.email || '')}</strong> and receive reply and account alerts from this ScalePods workspace.</p>
      <form method="POST" action="/api/email/notifications/verify?token=${encodeURIComponent(opts.token || '')}" class="actions">
        <button type="submit" class="btn btn-primary">Confirm this address</button>
      </form>`
      : opts.mode === 'verified'
      ? `
      <h1>Notification address confirmed</h1>
      <p><strong>${escapeHtmlStrict(opts.email || '')}</strong> is now verified and active for ScalePods notification alerts.</p>`
      : `
      <h1>Unable to verify address</h1>
      <p>${escapeHtmlStrict(opts.message || 'This verification link is invalid or has expired. Ask a workspace admin to resend it.')}</p>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtmlStrict(title)} — ScalePods</title>
  <style>
    *{box-sizing:border-box;}
    body{margin:0;padding:20px;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#09090B;color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;}
    .card{width:100%;max-width:440px;background:#101013;border:1px solid rgba(255,255,255,0.08);border-radius:16px;padding:36px 28px;text-align:center;box-shadow:0 20px 45px rgba(0,0,0,0.45);}
    .brand{font-size:12px;font-weight:600;letter-spacing:0.04em;color:#a1a1aa;margin-bottom:18px;}
    .badge{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:12px;font-size:18px;font-weight:700;margin-bottom:16px;}
    .badge-brand{background:rgba(37,99,235,0.14);border:1px solid rgba(37,99,235,0.35);color:#60a5fa;}
    .badge-ok{background:rgba(16,185,129,0.14);border:1px solid rgba(16,185,129,0.35);color:#34d399;}
    .badge-error{background:rgba(244,63,94,0.14);border:1px solid rgba(244,63,94,0.35);color:#fb7185;}
    h1{margin:0 0 10px;font-size:20px;font-weight:600;line-height:1.3;color:#ffffff;}
    p{margin:0;font-size:14px;line-height:1.6;color:#a1a1aa;}
    .actions{margin-top:24px;}
    .btn{display:inline-flex;align-items:center;justify-content:center;width:100%;height:42px;border-radius:10px;font-size:14px;font-weight:600;cursor:pointer;border:0;}
    .btn-primary{background:#2563EB;color:#ffffff;}
    .btn-primary:hover{background:#1D4ED8;}
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">ScalePods</div>
    ${badgeHtml}
    ${bodyHtml}
  </main>
</body>
</html>`;
}

function htmlRes(html: string, status = 200) {
  return new NextResponse(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-cache, no-store, max-age=0, must-revalidate',
    },
  });
}

export async function GET(request: NextRequest) {
  const limited = await enforcePersistentRateLimit({
    namespace: 'public_notif_verify',
    limit: 60,
    windowMs: 60_000,
    request,
  });
  if (limited) return limited;

  const token = request.nextUrl.searchParams.get('token') || '';
  const verified = verifyNotificationToken(token, 'verify_notification_recipient');
  if (!verified) {
    return htmlRes(renderVerifyHtml({ mode: 'error' }), 400);
  }

  const admin = createAdminClient();
  const { data: row } = await admin
    .from('notification_recipients')
    .select('id, email, status, verification_token_hash')
    .eq('id', verified.r)
    .eq('workspace_id', verified.w)
    .maybeSingle();

  if (!row) {
    return htmlRes(
      renderVerifyHtml({ mode: 'error', message: 'Recipient record was removed.' }),
      404
    );
  }

  if (row.status === 'verified') {
    return htmlRes(renderVerifyHtml({ mode: 'verified', email: row.email }), 200);
  }

  if (
    !row.verification_token_hash ||
    row.verification_token_hash !== hashNotificationToken(token)
  ) {
    return htmlRes(
      renderVerifyHtml({ mode: 'error', message: 'A newer verification link was sent or this token expired.' }),
      400
    );
  }

  // Strictly read-only on GET: render button for explicit POST confirmation
  return htmlRes(renderVerifyHtml({ mode: 'confirm', email: row.email, token }), 200);
}

export async function POST(request: NextRequest) {
  const limited = await enforcePersistentRateLimit({
    namespace: 'public_notif_verify',
    limit: 60,
    windowMs: 60_000,
    request,
  });
  if (limited) return limited;

  const token = request.nextUrl.searchParams.get('token') || '';
  const verified = verifyNotificationToken(token, 'verify_notification_recipient');
  if (!verified) {
    return htmlRes(renderVerifyHtml({ mode: 'error' }), 400);
  }

  const admin = createAdminClient();
  const { data: row } = await admin
    .from('notification_recipients')
    .select('id, email, status, verification_token_hash')
    .eq('id', verified.r)
    .eq('workspace_id', verified.w)
    .maybeSingle();

  if (!row) {
    return htmlRes(
      renderVerifyHtml({ mode: 'error', message: 'Recipient record not found.' }),
      404
    );
  }

  if (row.status !== 'verified') {
    if (
      !row.verification_token_hash ||
      row.verification_token_hash !== hashNotificationToken(token)
    ) {
      return htmlRes(
        renderVerifyHtml({ mode: 'error', message: 'Verification link expired or superseded.' }),
        400
      );
    }

    await admin
      .from('notification_recipients')
      .update({
        status: 'verified',
        verified_at: new Date().toISOString(),
        unsubscribed_at: null,
        verification_token_hash: null,
        consecutive_failures: 0,
        last_error: null,
      })
      .eq('id', row.id)
      .eq('workspace_id', verified.w);
  }

  return htmlRes(renderVerifyHtml({ mode: 'verified', email: row.email }), 200);
}
