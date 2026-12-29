import { NextRequest, NextResponse } from 'next/server';
import { verifyUnsubscribeToken } from '@/lib/email/unsubscribe';
import {
  recordWorkspaceResubscribe,
  recordWorkspaceUnsubscribe,
} from '@/lib/email/suppression';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';

export const dynamic = 'force-dynamic';

function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderHtmlResponse(html: string, status = 200): NextResponse {
  return new NextResponse(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}

export function renderUnsubscribePageHtml(opts: {
  mode: 'confirm' | 'unsubscribed' | 'resubscribed' | 'test_preview' | 'error';
  token?: string;
  message?: string;
  /** From a test email: the same screens a lead gets, and nothing is saved. */
  test?: boolean;
}): string {
  const safeToken = escapeHtml(opts.token || '');
  const title =
    opts.mode === 'confirm'
      ? 'Confirm Unsubscribe'
      : opts.mode === 'unsubscribed'
      ? "You've been unsubscribed"
      : opts.mode === 'resubscribed'
      ? "You've been re-subscribed"
      : opts.mode === 'test_preview'
      ? 'Test Unsubscribe Link (Preview Only)'
      : 'Unable to process request';

  const bodyCopy =
    opts.message ||
    (opts.mode === 'confirm'
      ? 'Click below to unsubscribe from future emails from this sender.'
      : opts.mode === 'unsubscribed'
      ? 'You will not receive any further emails from this workspace.'
      : opts.mode === 'resubscribed'
      ? 'Future campaigns can include you again, though previous sequences remain paused.'
      : opts.mode === 'test_preview'
      ? 'This is a test unsubscribe link from a campaign preview email. In a live send, clicking this link marks the lead unsubscribed and adds them to your Global Blocklist. No address was suppressed.'
      : 'This unsubscribe link is invalid or could not be verified.');

  const testNote = opts.test
    ? `<p class="note">${
        opts.mode === 'confirm'
          ? 'This came from a test email. Press the button to see what a lead sees. Nobody is unsubscribed.'
          : 'This was a test, so nobody was unsubscribed. In a campaign email the same button adds the person to your blocklist.'
      }</p>`
    : '';

  const badgeHtml =
    opts.mode === 'confirm' || opts.mode === 'test_preview'
      ? `<div class="badge badge-brand">&#9993;</div>`
      : opts.mode === 'error'
      ? `<div class="badge badge-error">!</div>`
      : `<div class="badge badge-ok">&#10003;</div>`;

  const actionHtml =
    opts.mode === 'confirm' && safeToken
      ? `<form method="POST" action="/api/email/unsubscribe?token=${safeToken}" class="actions">
          <input type="hidden" name="action" value="confirm" />
          <button type="submit" class="btn btn-primary">Unsubscribe</button>
        </form>`
      : opts.mode === 'unsubscribed' && safeToken && !opts.test
      ? `<form method="POST" action="/api/email/unsubscribe?token=${safeToken}" class="actions">
          <input type="hidden" name="action" value="resubscribe" />
          <button type="submit" class="btn btn-secondary">Re-subscribe</button>
        </form>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)} — ScalePods</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px;
      background-color: #09090B;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #f4f4f5;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
    }
    .card {
      background: #101013;
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 16px;
      padding: 36px 28px;
      max-width: 440px;
      width: 100%;
      text-align: center;
      box-shadow: 0 20px 45px rgba(0, 0, 0, 0.45);
    }
    .brand {
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.04em;
      color: #a1a1aa;
      margin-bottom: 18px;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 44px;
      height: 44px;
      border-radius: 12px;
      font-size: 18px;
      font-weight: 700;
      margin-bottom: 16px;
    }
    .badge-brand {
      background: rgba(37, 99, 235, 0.14);
      border: 1px solid rgba(37, 99, 235, 0.35);
      color: #60a5fa;
    }
    .badge-ok {
      background: rgba(16, 185, 129, 0.14);
      border: 1px solid rgba(16, 185, 129, 0.35);
      color: #34d399;
    }
    .badge-error {
      background: rgba(244, 63, 94, 0.14);
      border: 1px solid rgba(244, 63, 94, 0.35);
      color: #fb7185;
    }
    h1 {
      margin: 0 0 10px;
      font-size: 20px;
      font-weight: 600;
      line-height: 1.3;
    }
    p {
      margin: 0;
      font-size: 14px;
      line-height: 1.6;
      color: #a1a1aa;
    }
    .actions {
      margin-top: 24px;
    }
    .note {
      margin-top: 18px;
      padding-top: 14px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 12px;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      height: 42px;
      border-radius: 10px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      border: none;
      transition: opacity 0.15s ease;
    }
    .btn:hover { opacity: 0.92; }
    .btn-primary {
      background: #2563EB;
      color: #ffffff;
    }
    .btn-secondary {
      background: #16161A;
      color: #e4e4e7;
      border: 1px solid rgba(255, 255, 255, 0.12);
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">ScalePods</div>
    ${badgeHtml}
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(bodyCopy)}</p>
    ${actionHtml}
    ${testNote}
  </main>
</body>
</html>`;
}

/**
 * GET /api/email/unsubscribe?token=...
 * NEVER unsubscribes on GET (protects against link scanners & prefetchers).
 */
export async function GET(request: NextRequest) {
  const rateLimited = await enforcePersistentRateLimit({
    namespace: 'public_unsubscribe',
    limit: 60,
    windowMs: 60_000,
    request,
  });
  if (rateLimited) return rateLimited;

  const token = request.nextUrl.searchParams.get('token') || '';
  if (token === 'preview') {
    return renderHtmlResponse(
      renderUnsubscribePageHtml({
        mode: 'test_preview',
      }),
      200
    );
  }

  const verified = token ? verifyUnsubscribeToken(token) : null;
  if (!verified) {
    return renderHtmlResponse(
      renderUnsubscribePageHtml({
        mode: 'error',
        message: 'Invalid or missing unsubscribe link.',
      }),
      400
    );
  }

  return renderHtmlResponse(
    renderUnsubscribePageHtml({
      mode: 'confirm',
      token,
      test: verified.isTest,
    }),
    200
  );
}

/**
 * POST /api/email/unsubscribe?token=...
 * Supports:
 * 1) RFC 8058 One-Click header POST (`List-Unsubscribe=One-Click`) -> source `one_click_header`
 * 2) Confirmation page form/fetch POST (`action=confirm` | `action=resubscribe`)
 */
export async function POST(request: NextRequest) {
  const rateLimited = await enforcePersistentRateLimit({
    namespace: 'public_unsubscribe',
    limit: 60,
    windowMs: 60_000,
    request,
  });
  if (rateLimited) return rateLimited;

  const token = request.nextUrl.searchParams.get('token') || '';
  const verified = token ? verifyUnsubscribeToken(token) : null;

  const contentType = (request.headers.get('content-type') || '').toLowerCase();
  const acceptHeader = (request.headers.get('accept') || '').toLowerCase();
  const wantsHtml =
    acceptHeader.includes('text/html') && !acceptHeader.includes('application/json');

  if (!verified) {
    if (wantsHtml) {
      return renderHtmlResponse(
        renderUnsubscribePageHtml({
          mode: 'error',
          message: 'Invalid or tampered unsubscribe link.',
        }),
        400
      );
    }
    return NextResponse.json(
      { success: false, error: 'Invalid or missing unsubscribe token' },
      { status: 400 }
    );
  }

  const rawBody = await request.text().catch(() => '');
  let isOneClickHeader = false;
  let formAction: 'confirm' | 'resubscribe' | null = null;

  if (contentType.includes('application/json')) {
    try {
      const parsed = JSON.parse(rawBody || '{}');
      if (parsed.action === 'confirm' || parsed.action === 'resubscribe') {
        formAction = parsed.action;
      } else if (parsed['List-Unsubscribe'] === 'One-Click') {
        isOneClickHeader = true;
      }
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400 });
    }
  } else {
    const params = new URLSearchParams(rawBody);
    const listUnsubParam = params.get('List-Unsubscribe');
    const actionParam = params.get('action');
    if (listUnsubParam === 'One-Click') {
      isOneClickHeader = true;
    } else if (actionParam === 'confirm' || actionParam === 'resubscribe') {
      formAction = actionParam;
    }
  }

  if (!isOneClickHeader && !formAction) {
    if (wantsHtml) {
      return renderHtmlResponse(
        renderUnsubscribePageHtml({
          mode: 'error',
          message: 'Unsupported unsubscribe submission.',
        }),
        400
      );
    }
    return NextResponse.json(
      {
        success: false,
        error: 'Expected form-encoded List-Unsubscribe=One-Click or valid action',
      },
      { status: 400 }
    );
  }

  if (verified.isTest) {
    if (wantsHtml) {
      return renderHtmlResponse(
        renderUnsubscribePageHtml({
          mode: 'unsubscribed',
          token,
          test: true,
        }),
        200
      );
    }
    return NextResponse.json({
      success: true,
      testPreview: true,
      source: isOneClickHeader ? 'one_click_header' : 'body_link',
      suppressedCount: 0,
      message: 'Test unsubscribe link verified (preview only — no lead was suppressed).',
    });
  }

  const admin = createAdminClient();

  if (formAction === 'resubscribe') {
    if (verified.workspaceId && verified.email) {
      await recordWorkspaceResubscribe(admin, {
        workspaceId: verified.workspaceId,
        email: verified.email,
      });
    } else if (verified.leadId) {
      // Resolve email/workspace for legacy v1 tokens cleanly without leaking existence
      const { data: cl } = await admin
        .from('campaign_leads')
        .select('workspace_id, lead_id, leads(email)')
        .or(`id.eq.${verified.leadId},lead_id.eq.${verified.leadId}`)
        .limit(1)
        .maybeSingle();
      const email = (cl as any)?.leads?.email;
      if (cl?.workspace_id && email) {
        await recordWorkspaceResubscribe(admin, {
          workspaceId: cl.workspace_id,
          email,
        });
      }
    }

    if (wantsHtml) {
      return renderHtmlResponse(
        renderUnsubscribePageHtml({
          mode: 'resubscribed',
          token,
        }),
        200
      );
    }
    return NextResponse.json({
      success: true,
      action: 'resubscribed',
      message: 'Re-subscribed for future campaigns.',
    });
  }

  const source = isOneClickHeader ? 'one_click_header' : 'body_link';
  const result = await recordWorkspaceUnsubscribe(admin, {
    workspaceId: verified.workspaceId,
    email: verified.email,
    campaignId: verified.campaignId,
    leadId: verified.leadId,
    source,
  });

  if (wantsHtml) {
    return renderHtmlResponse(
      renderUnsubscribePageHtml({
        mode: 'unsubscribed',
        token,
      }),
      200
    );
  }

  return NextResponse.json({
    success: true,
    source,
    suppressedCount: result.suppressedCount,
    message: 'Successfully unsubscribed.',
  });
}
