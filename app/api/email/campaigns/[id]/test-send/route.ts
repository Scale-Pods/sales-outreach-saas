import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import {
  getActiveWorkspace,
  handleWorkspaceError,
  requireWorkspaceRole,
} from '@/lib/email/workspace';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import {
  applyUnsubscribeBodyAndFooter,
  buildUnsubscribeUrl,
  flattenHtmlForPlainText,
  formatListUnsubscribeHeader,
} from '@/lib/email/unsubscribe';
import { renderSafeEmailTemplate } from '@/lib/email/body-composer';
import { getAppUrl } from '@/lib/email/config';
import { buildInternalAccountRecord } from '@/lib/email/supabase-dispatch';
import { sendEmailViaGmail } from '@/lib/email/google';
import { ensureFreshGoogleAccessToken } from '@/lib/email/google-auth';
import { sendEmailViaSmtp } from '@/lib/email/smtp-imap';
import { sendEmailViaMicrosoft } from '@/lib/email/microsoft';
import { resolveTouchTrackingFlags } from '@/lib/email/esp-matcher';
import {
  hasCampaignEditRole,
  isAllowedTestSendRecipient,
  resolveAllowedTestSendRecipients,
  TEST_SEND_DAILY_LIMIT,
  TEST_SEND_PER_MINUTE_LIMIT,
} from '@/lib/email/test-send-policy';

export const dynamic = 'force-dynamic';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user, developerView } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);

    // 1. Require campaign edit permission (owner / admin / member — never viewer/readonly)
    const roleGuard = await requireWorkspaceRole(
      supabase,
      workspace,
      user.id,
      ['owner', 'admin', 'member'],
      'Sending test campaign emails'
    );
    if (!roleGuard.authorized) return roleGuard.response;

    const admin = createAdminClient();
    if (workspace.owner_id !== user.id && !developerView) {
      const { data: rawMember } = await admin
        .from('workspace_members')
        .select('role')
        .eq('workspace_id', workspace.id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (!hasCampaignEditRole(rawMember?.role, false)) {
        return NextResponse.json(
          {
            success: false,
            error: 'Sending test campaign emails requires campaign edit permission.',
            code: 'FORBIDDEN',
          },
          { status: 403 }
        );
      }
    }

    const parsedBody = await readBoundedJson<{
      toEmail?: string;
      accountId?: string;
      stepOrder?: number;
      subject?: string;
      body?: string;
      textOnly?: boolean;
    }>(request, { input: {} });
    if (!parsedBody.ok) return parsedBody.response;

    const toEmail = String(parsedBody.data.toEmail || '').toLowerCase().trim();
    if (!toEmail || !EMAIL_REGEX.test(toEmail)) {
      return NextResponse.json(
        { success: false, error: 'Please enter a valid recipient test email address.' },
        { status: 400 }
      );
    }

    // 2. Prevent spam-relay abuse: allow ONLY caller's email or verified workspace members
    const allowedRecipients = await resolveAllowedTestSendRecipients(admin, workspace, user);
    if (!isAllowedTestSendRecipient(toEmail, allowedRecipients)) {
      return NextResponse.json(
        {
          success: false,
          code: 'RECIPIENT_NOT_ALLOWED',
          error:
            'Test emails can only be sent to your own account email or verified workspace members.',
        },
        { status: 403 }
      );
    }

    // 3. Enforce per-minute AND daily workspace test-send caps
    const perMinuteLimited = await enforcePersistentRateLimit({
      namespace: 'campaign_test_send',
      limit: TEST_SEND_PER_MINUTE_LIMIT,
      windowMs: 60_000,
      userId: workspace.id,
      request,
    });
    if (perMinuteLimited) return perMinuteLimited;

    const dailyLimited = await enforcePersistentRateLimit({
      namespace: 'campaign_test_send_daily',
      limit: TEST_SEND_DAILY_LIMIT,
      windowMs: 86_400_000,
      userId: `${workspace.id}:${user.id}`,
      request,
    });
    if (dailyLimited) {
      return NextResponse.json(
        {
          success: false,
          code: 'DAILY_TEST_SEND_LIMIT_EXCEEDED',
          error: `Daily test-send limit (${TEST_SEND_DAILY_LIMIT}/day per workspace) reached. Please try again tomorrow.`,
        },
        { status: 429 }
      );
    }

    const [{ data: campaign, error: campErr }, { data: wsRow }] = await Promise.all([
      admin
        .from('campaigns')
        .select('*')
        .eq('id', params.id)
        .eq('workspace_id', workspace.id)
        .maybeSingle(),
      admin
        .from('workspaces')
        .select('physical_address')
        .eq('id', workspace.id)
        .maybeSingle(),
    ]);

    if (campErr || !campaign) {
      return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
    }

    let accountRow: any = null;
    if (parsedBody.data.accountId) {
      const { data: acc } = await admin
        .from('email_accounts')
        .select('*')
        .eq('id', parsedBody.data.accountId)
        .eq('workspace_id', workspace.id)
        .maybeSingle();
      accountRow = acc;
    }

    if (!accountRow) {
      const { data: fallbackAccs } = await admin
        .from('email_accounts')
        .select('*')
        .eq('workspace_id', workspace.id)
        .eq('is_active', true)
        .limit(1);
      accountRow = fallbackAccs?.[0] || null;
    }

    if (!accountRow) {
      return NextResponse.json(
        { success: false, error: 'Connect an active sending inbox before sending a test email.' },
        { status: 400 }
      );
    }

    const physicalAddress = String(wsRow?.physical_address || '').trim();
    const senderWithAddress = { ...accountRow, physical_address: physicalAddress };
    const sampleLead = {
      email: toEmail,
      first_name: user.user_metadata?.first_name || 'Alex',
      last_name: user.user_metadata?.last_name || 'Rider',
      company: 'Acme Global',
      job_title: 'Founder',
    };

    const baseUrl = getAppUrl(request);
    const unsubUrl = buildUnsubscribeUrl(baseUrl, {
      workspaceId: workspace.id,
      email: toEmail,
      campaignId: campaign.id,
      isTest: true,
    });

    const rawSubject = parsedBody.data.subject || `[Test] ${campaign.name}`;
    const rawBody = parsedBody.data.body || '<p>Test email body.</p>';
    let { subject, body } = renderSafeEmailTemplate({
      subjectTemplate: rawSubject,
      bodyTemplate: rawBody,
      lead: sampleLead,
      sender: senderWithAddress,
      unsubscribeUrl: unsubUrl,
    });

    const stepOrder = Number(parsedBody.data.stepOrder || 1);
    const trackingFlags = resolveTouchTrackingFlags({
      stepOrder,
      stepTextOnly: parsedBody.data.textOnly,
      campaignTextOnlyFirstTouch: campaign.text_only_first_touch,
      campaignTrackOpens: false,
      campaignTrackClicks: false,
    });

    if (!trackingFlags.isPlaintext) {
      if (!/<(p|div|table|ul|ol|blockquote|h[1-6])\b/i.test(body)) {
        body = body.replace(/(<br\s*\/?>)?\r?\n/gi, (_m, existingBr) =>
          existingBr ? `${existingBr}\n` : '<br />\n'
        );
      }
    } else {
      body = flattenHtmlForPlainText(body)
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/?(p|div)[^>]*>/gi, '\n')
        .replace(/<[^>]+>/g, '');
    }

    let listUnsubscribe: string | null = null;
    let listUnsubscribePost: string | null = null;
    if (campaign.insert_unsubscribe_header !== false) {
      const monitoredReply = accountRow.reply_to_email || accountRow.email;
      const hdrs = formatListUnsubscribeHeader(unsubUrl, monitoredReply);
      listUnsubscribe = hdrs.listUnsubscribe;
      listUnsubscribePost = hdrs.listUnsubscribePost;
    }

    body = applyUnsubscribeBodyAndFooter({
      body,
      isHtml: !trackingFlags.isPlaintext,
      unsubscribeUrl: unsubUrl,
      shouldAppendFallbackFooter:
        campaign.insert_unsubscribe_header !== false &&
        campaign.append_unsubscribe_footer !== false,
      physicalAddress,
      includePhysicalAddress: Boolean(campaign.include_physical_address),
    });

    const internalAccount = buildInternalAccountRecord(accountRow);
    let messageId: string | null = null;

    if (internalAccount.auth_type === 'oauth') {
      const freshTokens = await ensureFreshGoogleAccessToken(accountRow);
      internalAccount.access_token = freshTokens.accessToken;
      internalAccount.refresh_token = freshTokens.refreshToken;
      internalAccount.token_expiry = freshTokens.expiryDate;
      const gmailRes = await sendEmailViaGmail({
        account: internalAccount,
        to: toEmail,
        subject,
        body,
        isHtml: !trackingFlags.isPlaintext,
        listUnsubscribe,
        listUnsubscribePost,
        replyTo: accountRow.reply_to_email || null,
      });
      messageId = gmailRes.messageId || null;
    } else if (internalAccount.auth_type === 'microsoft_oauth') {
      const msRes = await sendEmailViaMicrosoft(accountRow, internalAccount, {
        to: toEmail,
        subject,
        body,
        isHtml: !trackingFlags.isPlaintext,
        listUnsubscribe,
        listUnsubscribePost,
        replyTo: accountRow.reply_to_email || null,
      });
      messageId = msRes.messageId || null;
    } else {
      const smtpRes = await sendEmailViaSmtp({
        account: internalAccount,
        to: toEmail,
        subject,
        body,
        isHtml: !trackingFlags.isPlaintext,
        listUnsubscribe,
        listUnsubscribePost,
        replyTo: accountRow.reply_to_email || null,
      });
      messageId = smtpRes.messageId || null;
    }

    return NextResponse.json({
      success: true,
      messageId,
      from: accountRow.email,
      to: toEmail,
      listUnsubscribeAttached: Boolean(listUnsubscribe),
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'campaigns:test-send',
      action: 'send_test_email',
      fallbackMessage: 'Failed sending test email.',
      request,
    });
  }
}
