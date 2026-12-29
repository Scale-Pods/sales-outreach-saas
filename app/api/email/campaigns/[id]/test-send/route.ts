import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import {
  getActiveWorkspace,
  handleWorkspaceError,
  requireWorkspaceRole,
} from '@/lib/email/workspace';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { enforcePersistentRateLimit, enforceRateLimit } from '@/lib/email/rate-limit';
import { buildUnsubscribeUrl } from '@/lib/email/unsubscribe';
import { buildTestEmail, testSampleLead } from '@/lib/email/test-send-build';
import { getAppUrl } from '@/lib/email/config';
import { buildInternalAccountRecord } from '@/lib/email/supabase-dispatch';
import { sendEmailViaGmail } from '@/lib/email/google';
import { ensureFreshGoogleAccessToken } from '@/lib/email/google-auth';
import { sendEmailViaSmtp } from '@/lib/email/smtp-imap';
import { sendEmailViaMicrosoft } from '@/lib/email/microsoft';
import {
  hasCampaignEditRole,
  isAllowedTestSendRecipient,
  resolveAllowedTestSendRecipients,
  TEST_PREVIEW_PER_MINUTE_LIMIT,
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
      action?: 'preview' | 'send';
      withRecipients?: boolean;
      toEmail?: string;
      accountId?: string;
      stepOrder?: number;
      subject?: string;
      firstSubject?: string;
      body?: string;
      textOnly?: boolean;
      format?: string;
      lead?: unknown;
      seed?: number;
      unsubscribeHeader?: boolean;
      unsubscribeFooter?: boolean;
      includeAddress?: boolean;
      markAsTest?: boolean;
    }>(request, { input: {} });
    if (!parsedBody.ok) return parsedBody.response;
    const data = parsedBody.data;

    // 'preview' renders the email and returns it; only 'send' (the default) puts it on the wire.
    const isPreview = data.action === 'preview';

    const callerEmail = String(user.email || '').toLowerCase().trim();
    const requestedTo = String(data.toEmail || '').toLowerCase().trim();
    const toEmail = requestedTo || (isPreview ? callerEmail : '');
    if (!toEmail || !EMAIL_REGEX.test(toEmail)) {
      return NextResponse.json(
        { success: false, error: 'Please enter a valid recipient test email address.' },
        { status: 400 }
      );
    }

    // 2. Prevent spam-relay abuse: allow ONLY caller's email or verified workspace members
    let allowedRecipients: Set<string> | null = null;
    if (!isPreview || data.withRecipients) {
      allowedRecipients = await resolveAllowedTestSendRecipients(admin, workspace, user);
    }
    if (!isPreview && !isAllowedTestSendRecipient(toEmail, allowedRecipients || [])) {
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

    // 3. Enforce caps: previews only render; sends have per-minute AND daily workspace caps
    if (isPreview) {
      const previewLimited = enforceRateLimit({
        namespace: 'campaign_test_preview',
        limit: TEST_PREVIEW_PER_MINUTE_LIMIT,
        windowMs: 60_000,
        userId: `${workspace.id}:${user.id}`,
        request,
      });
      if (previewLimited) return previewLimited;
    } else {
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
    if (data.accountId) {
      const { data: acc } = await admin
        .from('email_accounts')
        .select('*')
        .eq('id', data.accountId)
        .eq('workspace_id', workspace.id)
        .maybeSingle();
      accountRow = acc;
      // never send from a different inbox than the one that was picked
      if (!accountRow) {
        return NextResponse.json(
          { success: false, error: 'That sending inbox is no longer connected. Choose another one.' },
          { status: 404 }
        );
      }
    } else {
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
    const sampleLead = testSampleLead(
      data.lead || {
        first_name: user.user_metadata?.first_name || 'Alex',
        last_name: user.user_metadata?.last_name || 'Rider',
        company: 'Acme Global',
        job_title: 'Founder',
      },
      toEmail
    );

    const baseUrl = getAppUrl(request);
    const unsubUrl = buildUnsubscribeUrl(baseUrl, {
      workspaceId: workspace.id,
      email: toEmail,
      campaignId: campaign.id,
      isTest: true,
    });

    const flag = (v: unknown) => (typeof v === 'boolean' ? v : undefined);
    const { subject, body, isHtml, plain, listUnsubscribe, listUnsubscribePost } = buildTestEmail({
      campaign,
      account: accountRow,
      physicalAddress,
      lead: sampleLead,
      unsubscribeUrl: unsubUrl,
      options: {
        stepOrder: Number(data.stepOrder || 1),
        stepTextOnly: data.textOnly === true,
        format: data.format === 'html' || data.format === 'text' ? data.format : 'campaign',
        subject: String(data.subject || ''),
        firstSubject: String(data.firstSubject || ''),
        body: String(data.body || '<p>Test email body.</p>'),
        seed: Number(data.seed) || 1,
        unsubscribeHeader: flag(data.unsubscribeHeader),
        unsubscribeFooter: flag(data.unsubscribeFooter),
        includeAddress: flag(data.includeAddress),
        markAsTest: data.markAsTest === true,
      },
    });

    if (isPreview) {
      return NextResponse.json({
        success: true,
        preview: {
          subject,
          body,
          isHtml,
          plain,
          from: accountRow.email,
          fromName: accountRow.display_name || String(accountRow.email).split('@')[0],
          replyTo: accountRow.reply_to_email || null,
          to: toEmail,
          listUnsubscribe: Boolean(listUnsubscribe),
          hasPhysicalAddress: Boolean(physicalAddress),
        },
        ...(allowedRecipients
          ? { me: callerEmail, recipients: Array.from(allowedRecipients).sort() }
          : {}),
      });
    }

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
        isHtml,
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
        isHtml,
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
        isHtml,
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
