import { createAdminClient } from '@/lib/email/supabase/admin';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, requireWorkspaceRole } from '@/lib/email/workspace';
import { verifyImapCredentials, verifySmtpCredentials } from '@/lib/email/smtp-imap';
import { encryptCredentialVault, getCurrentKeyVersion } from '@/lib/email/crypto';
import { classifyDomainMx } from '@/lib/email/deliverability';
import { checkCanAddEmailAccount } from '@/lib/email/quotas';
import { resolveProviderConnectionConfig } from '@/lib/email/email-connect-helpers';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { recordConnectionEvent } from '@/lib/email/ops-telemetry';
import { getNewAccountSyncScopeDefault } from '@/lib/email/agent-audience';
import { newInboxRampDefaults } from '@/lib/email/send-ramp';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);

    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);

    const roleGuard = await requireWorkspaceRole(supabase, workspace, user.id, ['owner', 'admin'], 'Connecting a sending inbox');

    if (!roleGuard.authorized) return roleGuard.response;
    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: { names: { display_name: 'Display name', sender_first_name: 'First name', sender_last_name: 'Last name' } } });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    let config;
    try {
      config = resolveProviderConnectionConfig(body);
    } catch (valErr: any) {
      return NextResponse.json(
        { success: false, error: valErr?.message || 'Invalid connection configuration' },
        { status: 400 }
      );
    }

    // Check if account already exists in workspace (allow reconnecting without hitting new-inbox cap)
    const { data: existingAcc } = await supabase
      .from('email_accounts')
      .select('id')
      .eq('workspace_id', workspace.id)
      .eq('email', config.email)
      .maybeSingle();

    if (!existingAcc) {
      await checkCanAddEmailAccount(workspace.id);
    }

    // 1. Verify SMTP Auth Handshake (required for both App Password & Custom SMTP)
    const smtpCheck = await verifySmtpCredentials({
      host: config.smtpHost,
      port: config.smtpPort,
      email: config.smtpUser,
      appPassword: config.smtpPass,
    });

    if (!smtpCheck.valid) {
      await recordConnectionEvent({
        workspaceId: workspace.id,
        channel: 'email',
        provider: config.provider,
        accountId: existingAcc?.id || null,
        eventType: 'smtp_handshake_failed',
        errorCode: 'SMTP_AUTH_FAILED',
        errorMessage: smtpCheck.error || 'SMTP handshake failed',
      });
      return NextResponse.json(
        {
          success: false,
          error:
            config.provider === 'google_app_password'
              ? smtpCheck.error ||
                'Gmail SMTP authentication failed. Please verify 2-Step Verification and your 16-character App Password.'
              : `SMTP Verification Failed: ${smtpCheck.error}`,
        },
        { status: 401 }
      );
    }

    // 2. Verify IMAP Auth Handshake when IMAP is enabled (both App Password & Custom IMAP/SMTP when toggled on)
    if (config.imapEnabled && config.imapHost && config.imapPort && config.imapUser && config.imapPass) {
      const imapCheck = await verifyImapCredentials({
        host: config.imapHost,
        port: config.imapPort,
        user: config.imapUser,
        pass: config.imapPass,
      });

      if (!imapCheck.valid) {
        await recordConnectionEvent({
          workspaceId: workspace.id,
          channel: 'email',
          provider: config.provider,
          accountId: existingAcc?.id || null,
          eventType: 'imap_handshake_failed',
          errorCode: 'IMAP_AUTH_FAILED',
          errorMessage: imapCheck.error || 'IMAP handshake failed',
        });
        return NextResponse.json(
          {
            success: false,
            error:
              config.provider === 'google_app_password'
                ? `Gmail IMAP authentication failed (make sure IMAP access is enabled in Gmail settings): ${imapCheck.error}`
                : `IMAP Verification Failed: ${imapCheck.error}`,
          },
          { status: 401 }
        );
      }
    }

    // 3. Encrypt credentials JSON via AES-256-GCM vault
    const keyVersion = getCurrentKeyVersion();
    const vaultPayload: Record<string, any> = {
      email: config.email,
      smtp_host: config.smtpHost,
      smtp_port: config.smtpPort,
      smtp_user: config.smtpUser,
      smtp_pass: config.smtpPass,
    };

    if (config.provider === 'google_app_password') {
      vaultPayload.appPassword = config.smtpPass;
    }

    if (config.imapEnabled && config.imapHost && config.imapPass) {
      vaultPayload.imap_host = config.imapHost;
      vaultPayload.imap_port = config.imapPort;
      vaultPayload.imap_user = config.imapUser;
      vaultPayload.imap_pass = config.imapPass;
    }

    const credentialsEncrypted = encryptCredentialVault(vaultPayload, keyVersion);

    // 4. Resolve ESP type
    let espType: 'google' | 'microsoft' | 'other' = 'google';
    if (config.provider === 'custom_imap_smtp') {
      const senderDomain = config.email.split('@')[1] || '';
      const domainInfo = await classifyDomainMx(senderDomain);
      espType = domainInfo.esp_type || 'other';
    }

    const { data: existingAccount } = await supabase
      .from('email_accounts')
      .select('id')
      .eq('workspace_id', workspace.id)
      .eq('email', config.email)
      .maybeSingle();

    const baseAccountPayload = {
      workspace_id: workspace.id,
      user_id: user.id,
      email: config.email,
      display_name: config.displayName,
      provider: config.provider,
      esp_type: espType,
      smtp_host: config.smtpHost,
      smtp_port: config.smtpPort,
      imap_host: config.imapEnabled ? config.imapHost : null,
      imap_port: config.imapEnabled ? config.imapPort : null,
      imap_enabled: config.imapEnabled,
      credentials_encrypted: credentialsEncrypted,
      key_version: keyVersion,
      daily_send_limit: config.dailySendLimit,
      emails_sent_today: 0,
      is_active: true,
      status: 'connected',
      connection_status: 'connected',
      last_error: null,
      updated_at: new Date().toISOString(),
    };

    const accountSelectCols = `
        id,
        workspace_id,
        user_id,
        email,
        display_name,
        provider,
        esp_type,
        smtp_host,
        smtp_port,
        imap_host,
        imap_port,
        imap_enabled,
        daily_send_limit,
        emails_sent_today,
        is_active,
        status,
        connection_status,
        key_version,
        last_error,
        created_at,
        updated_at
      `;

    // 5. Upsert into Supabase email_accounts (return ONLY safe non-secret columns).
    // Written with the server key: members cannot write credentials_encrypted directly (migration 057).
    // The owner/admin check above is what authorises this write, and workspace_id is pinned in the payload.
    const writer = createAdminClient();
    let { data: savedAccount, error: dbErr } = await writer
      .from('email_accounts')
      .upsert(
        existingAccount
          ? baseAccountPayload
          : ({
              ...baseAccountPayload,
              sync_scope: getNewAccountSyncScopeDefault(),
              ...newInboxRampDefaults(),
            } as any),
        { onConflict: 'workspace_id,email' }
      )
      .select(accountSelectCols)
      .single();

    if (
      dbErr &&
      (dbErr.code === '42703' || dbErr.code === 'PGRST204' || /sync_scope/i.test(dbErr.message || ''))
    ) {
      const retry = await writer
        .from('email_accounts')
        .upsert(baseAccountPayload, { onConflict: 'workspace_id,email' })
        .select(accountSelectCols)
        .single();
      savedAccount = retry.data;
      dbErr = retry.error;
    }

    if (dbErr) {
      console.error('Failed to save email account to Supabase:', dbErr);
      return safeApiError(dbErr, { service: 'email-accounts:connect', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({
      success: true,
      message:
        config.provider === 'google_app_password'
          ? `Successfully connected ${config.email} via Google App Password!`
          : `Successfully connected ${config.email} (${config.imapEnabled ? 'SMTP + IMAP' : 'SMTP-only'})!`,
      account: savedAccount,
    });
  } catch (err: any) {
    return safeApiError(err, {
      service: 'email-accounts:connect',
      action: 'connect_account',
      fallbackMessage: 'Failed to connect email account.',
      status: err?.statusCode || 500,
      request,
    });
  }
}
