import { NextRequest } from 'next/server';
import { google } from 'googleapis';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { ensureFreshGoogleAccessToken } from '@/lib/email/google-auth';
import { getOAuth2Client } from '@/lib/email/google';
import { verifyImapCredentials, verifySmtpCredentials } from '@/lib/email/smtp-imap';
import { buildInternalAccountRecord } from '@/lib/email/supabase-dispatch';
import { recordConnectionEvent } from '@/lib/email/ops-telemetry';
import { sanitizeTransportError } from '@/lib/email/transport-resilience';
import { requireTicketAndReason } from '@/lib/email/support-attachments';
import { verifyMicrosoftInbox } from '@/lib/email/microsoft';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string; inboxId: string }> }
) {
  const { id, inboxId } = await context.params;
  const validWs = isValidUuid(id);
  const validInbox = isValidUuid(inboxId);

  return withAdminAction(
    {
      perm: 'inbox.test',
      action: 'admin.inbox.test_handshake',
      workspaceId: validWs ? id : null,
      stepUp: true,
      req: request,
    },
    async (_opsDb, publicDb) => {
      if (!validWs || !validInbox) {
        throw new AdminAuthError(400, 'INVALID_ID', 'Invalid workspace or inbox ID format');
      }

      let rawBody: Record<string, any> = {};
      try {
        rawBody = await request.json();
      } catch {
        throw new AdminAuthError(400, 'INVALID_JSON', 'Invalid JSON payload');
      }
      const { ticketId, reason } = requireTicketAndReason(rawBody);

      const { data: accountRow, error: accErr } = await publicDb
        .from('email_accounts')
        .select('*')
        .eq('id', inboxId)
        .eq('workspace_id', id)
        .maybeSingle();

      if (accErr) {
        throw new Error(`Inbox lookup failed: ${accErr.message}`);
      }
      if (!accountRow) {
        throw new AdminAuthError(404, 'INBOX_NOT_FOUND', 'Email account not found in workspace');
      }

      const beforeSafe = {
        id: accountRow.id,
        email: accountRow.email,
        provider: accountRow.provider,
        connection_status: accountRow.connection_status,
        status: accountRow.status,
      };

      const diagnostics: Record<string, any> = {
        inbox_id: accountRow.id,
        email: accountRow.email,
        provider: accountRow.provider,
        checked_at: new Date().toISOString(),
        healthy: false,
      };

      if (accountRow.provider === 'google_oauth') {
        try {
          const fresh = await ensureFreshGoogleAccessToken(accountRow);
          const oauth2Client = getOAuth2Client();
          oauth2Client.setCredentials({
            access_token: fresh.accessToken,
            refresh_token: fresh.refreshToken,
            expiry_date: fresh.expiryDate || undefined,
          });
          const gmail = google.gmail({ version: 'v1', auth: oauth2Client });
          const prof = await gmail.users.getProfile({ userId: 'me' });
          diagnostics.healthy = true;
          diagnostics.oauth = {
            token_refreshed: fresh.refreshed,
            token_expires_at: fresh.expiryDate ? new Date(fresh.expiryDate).toISOString() : null,
            profile_email: prof.data.emailAddress || accountRow.email,
            messages_total: prof.data.messagesTotal ?? null,
          };
        } catch (oauthErr: any) {
          const safeMsg = sanitizeTransportError(oauthErr);
          diagnostics.healthy = false;
          diagnostics.oauth = { error: safeMsg };
          await recordConnectionEvent({
            workspaceId: id,
            channel: 'email',
            provider: accountRow.provider,
            accountId: accountRow.id,
            eventType: 'admin_handshake_failed',
            errorCode: String(oauthErr?.code || 'OAUTH_TEST_FAILED'),
            errorMessage: safeMsg,
          });
        }
      } else if (accountRow.provider === 'microsoft_oauth') {
        try {
          const ms = await verifyMicrosoftInbox(accountRow);
          diagnostics.healthy = ms.healthy;
          diagnostics.oauth = {
            token_refreshed: ms.tokenRefreshed,
            token_expires_at: ms.tokenExpiresAt,
            account_kind: ms.accountKind,
            send_transport: ms.sendTransport,
          };
          diagnostics.imap = ms.imap;
        } catch (msErr: any) {
          const safeMsg = sanitizeTransportError(msErr);
          diagnostics.healthy = false;
          diagnostics.oauth = { error: safeMsg };
          await recordConnectionEvent({
            workspaceId: id,
            channel: 'email',
            provider: accountRow.provider,
            accountId: accountRow.id,
            eventType: 'admin_handshake_failed',
            errorCode: String(msErr?.code || 'OAUTH_TEST_FAILED'),
            errorMessage: safeMsg,
          });
        }
      } else {
        const internal = buildInternalAccountRecord(accountRow);
        const smtpPass = (internal.smtp_password || internal.app_password || '').trim();
        const smtpHost = internal.smtp_host || 'smtp.gmail.com';
        const smtpPort = internal.smtp_port || 465;

        const smtpRes = smtpPass
          ? await verifySmtpCredentials({
              host: smtpHost,
              port: smtpPort,
              email: internal.smtp_user || accountRow.email,
              appPassword: smtpPass,
            })
          : { valid: false, error: 'Missing decrypted SMTP password' };

        let imapRes: { valid: boolean; skipped?: boolean; error?: string } = {
          valid: true,
          skipped: true,
        };
        if (accountRow.imap_enabled !== false) {
          const imapPass = (internal.imap_password || internal.app_password || '').trim();
          const imapHost = internal.imap_host || 'imap.gmail.com';
          const imapPort = internal.imap_port || 993;
          imapRes = imapPass
            ? await verifyImapCredentials({
                host: imapHost,
                port: imapPort,
                user: internal.imap_user || accountRow.email,
                pass: imapPass,
                secure: imapPort === 993,
              })
            : { valid: false, error: 'Missing decrypted IMAP password' };
        }

        diagnostics.healthy = Boolean(smtpRes.valid && (imapRes.skipped || imapRes.valid));
        diagnostics.smtp = {
          host: smtpHost,
          port: smtpPort,
          valid: smtpRes.valid,
          error: smtpRes.error ? sanitizeTransportError(smtpRes.error) : null,
        };
        diagnostics.imap = {
          host: internal.imap_host || null,
          port: internal.imap_port || null,
          skipped: Boolean(imapRes.skipped),
          valid: imapRes.valid,
          error: imapRes.error ? sanitizeTransportError(imapRes.error) : null,
        };

        if (!diagnostics.healthy) {
          await recordConnectionEvent({
            workspaceId: id,
            channel: 'email',
            provider: accountRow.provider,
            accountId: accountRow.id,
            eventType: 'admin_handshake_failed',
            errorCode: !smtpRes.valid ? 'SMTP_HANDSHAKE_FAILED' : 'IMAP_HANDSHAKE_FAILED',
            errorMessage: String(diagnostics.smtp.error || diagnostics.imap.error || 'Handshake failed'),
          });
        }
      }

      return {
        workspaceId: id,
        ticketId,
        reason,
        before: beforeSafe,
        after: diagnostics,
        result: {
          diagnostics,
        },
      };
    }
  );
}
