import assert from 'node:assert/strict';
import {
  directPlatformMailConfigured,
  encodePlatformMimeMessage,
  generateDeterministicMessageId,
  getProviderSequence,
  getSystemMailFrom,
  getSystemMailStatus,
  mailConfigured,
  sendMailDetailed,
} from '../lib/platform/mailer';
import { canDeliverLinks } from '../lib/platform/auth-mail';
import { sendViaWorkspaceInbox } from '../lib/email/reply-notifications';

const envKeys = [
  'SYSTEM_MAIL_FROM',
  'SYSTEM_MAIL_NAME',
  'SYSTEM_MAIL_REFRESH_TOKEN',
  'GCP_CLIENT_ID',
  'GCP_CLIENT_SECRET',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASS',
  'SES_HOST_URL',
  'SES_HOST_PORT',
  'SMTP_USER_NAME',
  'SMTP_PASSWORD',
  'MAIL_FROM',
  'EMAIL_WEBHOOK_URL',
  'FORCE_EMAIL_WEBHOOK',
  'FORCE_SYSTEM_MAIL_PROVIDER',
  'SYSTEM_AUTH_MAIL_FROM',
  'SYSTEM_AUTH_REPLY_TO',
  'SYSTEM_ALERT_REPLY_TO',
  'SES_CONFIGURATION_SET_AUTH',
  'SES_CONFIGURATION_SET_ALERTS',
] as const;

const saved: Record<string, string | undefined> = {};
for (const k of envKeys) saved[k] = process.env[k];

function resetEnv(overrides: Record<string, string | undefined>) {
  for (const k of envKeys) delete process.env[k];
  for (const [k, v] of Object.entries(overrides)) {
    if (v !== undefined) process.env[k] = v;
  }
}

async function main() {
  try {
    // 1. Default none state
    resetEnv({});
    assert.equal(mailConfigured(), false);
    assert.equal(directPlatformMailConfigured(), false);
    assert.equal(getSystemMailStatus().provider, 'none');
    assert.equal(getSystemMailFrom(), 'automation@scalepods.co');

    // 2. Shared SES env aliases (SES_HOST_URL / SMTP_USER_NAME / SMTP_PASSWORD) beat Gmail OAuth & webhook
    resetEnv({
      SES_HOST_URL: 'email-smtp.ap-south-1.amazonaws.com',
      SES_HOST_PORT: '587',
      SMTP_USER_NAME: 'AKIAEXAMPLE',
      SMTP_PASSWORD: 'secret-password',
      SYSTEM_MAIL_FROM: 'automation@scalepods.co',
      GCP_CLIENT_ID: 'cid',
      GCP_CLIENT_SECRET: 'csec',
      SYSTEM_MAIL_REFRESH_TOKEN: '1//fake-refresh',
      EMAIL_WEBHOOK_URL: 'https://n8n.example.com/hook',
    });
    assert.equal(mailConfigured(), true);
    assert.equal(directPlatformMailConfigured(), true);
    assert.equal(getSystemMailStatus().provider, 'smtp');
    assert.equal(getSystemMailStatus().smtpHost, 'email-smtp.ap-south-1.amazonaws.com:587');
    assert.equal(getSystemMailStatus().gmailOAuthConfigured, true);
    assert.equal(getSystemMailFrom(), 'automation@scalepods.co');

    // 3. Gmail OAuth activates automatically when SES/SMTP absent
    resetEnv({
      GCP_CLIENT_ID: 'cid',
      GCP_CLIENT_SECRET: 'csec',
      SYSTEM_MAIL_REFRESH_TOKEN: '1//fake-refresh',
      SYSTEM_MAIL_FROM: 'automation@scalepods.co',
      EMAIL_WEBHOOK_URL: 'https://n8n.example.com/hook',
    });
    assert.equal(directPlatformMailConfigured(), true);
    assert.equal(getSystemMailStatus().provider, 'gmail_oauth');

    // 4. Webhook-only is NOT considered directPlatformMailConfigured, and NEVER delivers 'auth' or 'verification'
    resetEnv({ EMAIL_WEBHOOK_URL: 'https://n8n.example.com/hook', FORCE_EMAIL_WEBHOOK: 'true' });
    assert.equal(mailConfigured(), true);
    assert.equal(directPlatformMailConfigured(), false);
    assert.equal(getSystemMailStatus('alert').provider, 'webhook');
    assert.deepEqual(getProviderSequence('auth'), []);
    assert.deepEqual(getProviderSequence('verification'), []);
    assert.equal(getSystemMailStatus('auth').provider, 'none');
    const prevNodeEnv = process.env.NODE_ENV;
    (process.env as any).NODE_ENV = 'production';
    assert.equal(canDeliverLinks(), false, 'Webhook-only must NOT allow auth links in production');
    (process.env as any).NODE_ENV = prevNodeEnv;

    let webhookCalledForAuth = false;
    const blockedAuthWebhook = await sendMailDetailed(
      {
        to: 'user@example.com',
        subject: 'Reset password',
        html: '<a href="https://sales.scalepods.tech/reset-password?token=SECRET">Reset</a>',
        purpose: 'auth',
      },
      {
        sendWebhook: async () => {
          webhookCalledForAuth = true;
        },
      }
    );
    assert.equal(blockedAuthWebhook.ok, false);
    assert.equal(webhookCalledForAuth, false, 'Auth email must never hit external webhook');

    // 5. FORCE_SYSTEM_MAIL_PROVIDER and FORCE_EMAIL_WEBHOOK overrides
    resetEnv({
      SES_HOST_URL: 'email-smtp.ap-south-1.amazonaws.com',
      SES_HOST_PORT: '587',
      SMTP_USER_NAME: 'AKIAEXAMPLE',
      SMTP_PASSWORD: 'secret-password',
      GCP_CLIENT_ID: 'cid',
      GCP_CLIENT_SECRET: 'csec',
      SYSTEM_MAIL_REFRESH_TOKEN: '1//fake-refresh',
      EMAIL_WEBHOOK_URL: 'https://n8n.example.com/hook',
      FORCE_SYSTEM_MAIL_PROVIDER: 'gmail_oauth',
    });
    assert.equal(getSystemMailStatus().provider, 'gmail_oauth');
    process.env.FORCE_EMAIL_WEBHOOK = 'true';
    assert.equal(getSystemMailStatus().provider, 'webhook');

    // 6. MIME encoding handles UTF-8 emojis, multi-recipients, Reply-To, and strips CRLF injection
    const rawB64Url = encodePlatformMimeMessage({
      fromName: 'ScalePods\r\nBcc: evil@attacker.com',
      fromEmail: 'automation@scalepods.co',
      to: ['founder@acme.com', 'ops@acme.com'],
      subject: '🔥 Positive reply: Alex\r\nX-Injected: bad',
      html: '<p>Hello Alex — test alert</p>',
      replyTo: 'support@scalepods.co',
    });
    const decodedMime = Buffer.from(rawB64Url, 'base64url').toString('utf8');
    assert.ok(decodedMime.includes('From: "ScalePods Bcc: evil@attacker.com" <automation@scalepods.co>'));
    assert.ok(decodedMime.includes('To: founder@acme.com, ops@acme.com'));
    assert.ok(decodedMime.includes('Reply-To: support@scalepods.co'));
    assert.ok(!decodedMime.includes('\r\nX-Injected:'));
    assert.ok(decodedMime.includes('Content-Type: text/html; charset="UTF-8"'));

    // 7. Synthetic .internal recipient never attempts external dispatch
    resetEnv({
      SES_HOST_URL: 'email-smtp.ap-south-1.amazonaws.com',
      SES_HOST_PORT: '587',
      SMTP_USER_NAME: 'AKIAEXAMPLE',
      SMTP_PASSWORD: 'secret-password',
      SYSTEM_MAIL_FROM: 'automation@scalepods.co',
    });
    const syntheticRes = await sendViaWorkspaceInbox({
      workspaceId: '00000000-0000-0000-0000-000000000000',
      toEmail: 'e2e_test@scalepods.internal',
      subject: 'Test',
      htmlBody: '<p>Test</p>',
    });
    assert.equal(syntheticRes.delivered, true);
    assert.equal(syntheticRes.fromEmail, 'automation@scalepods.co');
    assert.ok(syntheticRes.error?.includes('.internal'));

    // 8. Pre-acceptance failover reuses identical deterministic Message-ID across providers
    resetEnv({
      SES_HOST_URL: 'email-smtp.ap-south-1.amazonaws.com',
      SES_HOST_PORT: '587',
      SMTP_USER_NAME: 'AKIAEXAMPLE',
      SMTP_PASSWORD: 'secret-password',
      SYSTEM_MAIL_FROM: 'automation@scalepods.co',
      SYSTEM_ALERT_REPLY_TO: 'alerts-reply@scalepods.co',
      SES_CONFIGURATION_SET_ALERTS: 'alerts-set',
      GCP_CLIENT_ID: 'cid',
      GCP_CLIENT_SECRET: 'csec',
      SYSTEM_MAIL_REFRESH_TOKEN: '1//fake-refresh',
    });
    let capturedSmtpMessageId = '';
    let capturedGmailRaw = '';
    let smtpHeaders: Record<string, string> = {};
    const failoverRes = await sendMailDetailed(
      {
        to: 'founder@acme.com',
        subject: 'Positive Reply Alert',
        html: '<p>Let us talk Tuesday</p>',
        text: 'Let us talk Tuesday',
        purpose: 'alert',
      },
      {
        providerSequence: ['smtp', 'gmail_oauth'],
        sendSmtp: async (params) => {
          capturedSmtpMessageId = params.messageId;
          smtpHeaders = params.headers;
          const err = new Error('connect ECONNREFUSED 1.2.3.4:587') as Error & { code?: string };
          err.code = 'ECONNREFUSED';
          throw err;
        },
        sendGmail: async ({ raw }) => {
          capturedGmailRaw = raw;
        },
      }
    );
    assert.equal(failoverRes.ok, true);
    assert.equal(failoverRes.provider, 'gmail_oauth');
    assert.equal(failoverRes.failoverUsed, true);
    assert.equal(failoverRes.ambiguous, false);
    assert.ok(capturedSmtpMessageId.startsWith('<') && capturedSmtpMessageId.endsWith('@scalepods.co>'));
    assert.equal(failoverRes.messageId, capturedSmtpMessageId);
    assert.equal(smtpHeaders['Auto-Submitted'], 'auto-generated');
    assert.equal(smtpHeaders['X-SES-CONFIGURATION-SET'], 'alerts-set');
    const gmailMime = Buffer.from(capturedGmailRaw, 'base64url').toString('utf8');
    assert.ok(gmailMime.includes(`Message-ID: ${capturedSmtpMessageId}`));
    assert.ok(gmailMime.includes('multipart/alternative'));
    assert.ok(gmailMime.includes('Auto-Submitted: auto-generated'));
    assert.ok(gmailMime.includes('Reply-To: alerts-reply@scalepods.co'));

    // 9. Post-DATA ambiguous timeout NEVER fails over to Gmail (prevents duplicate sends)
    let gmailCalledAfterAmbiguous = false;
    const ambiguousRes = await sendMailDetailed(
      {
        to: 'founder@acme.com',
        subject: 'Alert',
        html: '<p>Hello</p>',
        text: 'Hello',
        purpose: 'alert',
      },
      {
        providerSequence: ['smtp', 'gmail_oauth'],
        sendSmtp: async () => {
          const err = new Error('Greeting/DATA timeout') as Error & { code?: string; command?: string };
          err.code = 'ETIMEDOUT';
          err.command = 'DATA';
          throw err;
        },
        sendGmail: async () => {
          gmailCalledAfterAmbiguous = true;
        },
      }
    );
    assert.equal(ambiguousRes.ok, false);
    assert.equal(ambiguousRes.ambiguous, true);
    assert.equal(gmailCalledAfterAmbiguous, false);

    // 10. Purpose 'auth' uses SYSTEM_AUTH_MAIL_FROM + SYSTEM_AUTH_REPLY_TO + SES_CONFIGURATION_SET_AUTH
    resetEnv({
      SES_HOST_URL: 'email-smtp.ap-south-1.amazonaws.com',
      SES_HOST_PORT: '587',
      SMTP_USER_NAME: 'AKIAEXAMPLE',
      SMTP_PASSWORD: 'secret-password',
      SYSTEM_MAIL_FROM: 'automation@scalepods.co',
      SYSTEM_AUTH_MAIL_FROM: 'auth@scalepods.co',
      SYSTEM_AUTH_REPLY_TO: 'support@scalepods.co',
      SES_CONFIGURATION_SET_AUTH: 'auth-set',
    });
    let capturedAuthFrom = '';
    let capturedAuthReplyTo: string | undefined;
    let capturedAuthHeaders: Record<string, string> = {};
    const authRes = await sendMailDetailed(
      {
        to: 'user@example.com',
        subject: 'Verify email',
        html: '<p>Verify</p>',
        purpose: 'auth',
      },
      {
        providerSequence: ['smtp'],
        sendSmtp: async (params) => {
          capturedAuthFrom = params.from;
          capturedAuthReplyTo = params.replyTo;
          capturedAuthHeaders = params.headers;
        },
      }
    );
    assert.equal(authRes.ok, true);
    assert.ok(capturedAuthFrom.includes('<auth@scalepods.co>'));
    assert.equal(capturedAuthReplyTo, 'support@scalepods.co');
    assert.equal(capturedAuthHeaders['X-SES-CONFIGURATION-SET'], 'auth-set');
    assert.ok(generateDeterministicMessageId('auth@scalepods.co').endsWith('@scalepods.co>'));

    console.log('verify_system_mailer: ALL 10 ASSERTIONS PASSED');
  } finally {
    resetEnv(saved);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
