/**
 * Customer Alert & Verification Email Templates (XSS-safe, Light/Dark & Outlook compatible)
 */

const ZERO_WIDTH_AND_BIDI_RE =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

export function stripInvisibleControls(input: string): string {
  return String(input || '').replace(ZERO_WIDTH_AND_BIDI_RE, '');
}

export function sanitizeNotificationHeaderText(input: string | null | undefined, maxLen = 160): string {
  const cleaned = stripInvisibleControls(String(input || ''))
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

export function escapeHtmlStrict(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Prevents email clients from auto-linkifying URLs inside untrusted prospect reply text
 * while keeping the rendered text visually identical and plain.
 */
function defangUrlsInEscapedHtml(escapedHtml: string): string {
  return escapedHtml
    .replace(/\b(https?):\/\//gi, (_m, proto: string) => `${proto}<span>://</span>`)
    .replace(/\bwww\./gi, 'www<span>.</span>');
}

/** True where the copy of an earlier email starts below someone's reply. */
function startsQuotedCopy(lines: string[], i: number): boolean {
  const trimmed = lines[i].trim();
  if (/^On\s+.+wrote:\s*$/i.test(trimmed)) return true;
  if (/^On\s+.+\d{4}.*$/i.test(trimmed) && (lines[i + 1]?.trim().startsWith('>') || /wrote:\s*$/i.test(lines[i + 1]?.trim() || ''))) return true;
  if (/^-{2,}\s*Original Message\s*-{2,}$/i.test(trimmed)) return true;
  if (/^-{2,}\s*Forwarded message\s*-{2,}$/i.test(trimmed)) return true;
  const header = lines.slice(i + 1, i + 4).map((l) => l.trim());
  if (/^From:\s+.+@.+$/i.test(trimmed) && header.some((l) => /^(Sent|Date|Subject|To):/i.test(l))) return true;
  // Outlook sometimes writes the name without the address
  if (/^From:\s+\S/i.test(trimmed) && header.some((l) => /^Sent:/i.test(l))) return true;
  if (/^_{10,}$/.test(trimmed)) return true;
  return trimmed.startsWith('>');
}

/**
 * What they typed, without the copies of earlier emails under it. Signatures and footers stay: the
 * out-of-office and automatic-mail checks need them, and must not read our own quoted words.
 */
export function withoutQuotedHistory(rawText: string | null | undefined): string {
  const lines = String(rawText || '').replace(/\r\n?/g, '\n').split('\n');
  const end = lines.findIndex((_, i) => startsQuotedCopy(lines, i));
  return (end < 0 ? lines : lines.slice(0, end)).join('\n');
}

/**
 * Strips quoted reply history, forwarded headers, and common email signatures
 * from raw inbound reply text, strips zero-width/bidi controls, and caps at 4,000 chars.
 */
export function stripQuotedHistoryAndSignature(rawText: string | null | undefined): {
  excerpt: string;
  truncated: boolean;
} {
  const normalized = stripInvisibleControls(String(rawText || ''))
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');

  const lines = normalized.split('\n');
  const kept: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Stop where the copy of an earlier email starts
    if (startsQuotedCopy(lines, i)) break;

    // Stop at explicit signature delimiter "-- " or "--"
    if (/^--\s*$/.test(line)) break;
    // Stop at appended unsubscribe footers (plain text or markdown). A footer
    // follows other text: a reply that opens with "Unsubscribe" is the person
    // asking to opt out, so it is kept.
    if (
      kept.some((l) => l.trim()) &&
      /^\s*(?:to\s+unsubscribe(?:\s*,?\s*click\s+here)?|unsubscribe(?:\s+from\s+this\s+list)?|click\s+here\s+to\s+unsubscribe|\[(?:click\s+here\s+to\s+)?unsubscribe[^\]]*\]\([^)]*\)|opt[\s-]?out(?:\s+here)?|manage\s+(?:email\s+)?preferences)\s*(?::|-|—)?\s*(?:https?:\/\/\S+|<https?:\/\/[^>]+>)?\s*$/i.test(
        trimmed
      )
    ) {
      // Also drop a preceding horizontal rule "---" if present
      if (kept.length > 0 && /^-{3,}$/.test(kept[kept.length - 1].trim())) {
        kept.pop();
      }
      break;
    }
    // Mobile signature footers
    if (/^Sent from my (iPhone|iPad|Android|Galaxy|BlackBerry|Pixel)/i.test(trimmed)) break;
    if (/^Get Outlook for (iOS|Android)/i.test(trimmed)) break;

    kept.push(line.replace(/[ \t]+$/g, ''));
  }

  let cleaned = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();

  // Strip trailing common sign-off block if substantial content precedes it
  const signoffMatch = cleaned.match(
    /\n\n(?:Best regards|Kind regards|Warm regards|Regards|Best|Thanks|Thank you|Cheers|Sincerely),?\s*(?:\n.{0,80}){1,4}$/i
  );
  if (signoffMatch && signoffMatch.index && signoffMatch.index > 20) {
    cleaned = cleaned.slice(0, signoffMatch.index).trim();
  }

  const MAX_LEN = 4000;
  if (cleaned.length > MAX_LEN) {
    return {
      excerpt: `${cleaned.slice(0, MAX_LEN).trimEnd()}\n\n...read the full reply in Unibox`,
      truncated: true,
    };
  }

  return { excerpt: cleaned, truncated: false };
}

/**
 * Resolves the public app URL for customer alert links.
 * Uses NEXT_PUBLIC_APP_URL cleanly and fails loudly in production if misconfigured to localhost.
 */
export function resolveAlertAppBaseUrl(): string {
  const raw = (process.env.NEXT_PUBLIC_APP_URL || '').trim();
  const isProd = process.env.NODE_ENV === 'production';

  if (!raw) {
    if (isProd) {
      throw new Error('NEXT_PUBLIC_APP_URL is required in production for notification alert links');
    }
    return 'http://localhost:3000';
  }

  const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let parsed: URL;
  try {
    parsed = new URL(withProto);
  } catch {
    throw new Error(`Invalid NEXT_PUBLIC_APP_URL: ${raw}`);
  }

  const host = parsed.hostname.toLowerCase();
  if (isProd && (host === 'localhost' || host === '127.0.0.1' || host === '::1')) {
    throw new Error(`NEXT_PUBLIC_APP_URL must not resolve to ${host} in production`);
  }

  return parsed.origin;
}

export function formatWorkspaceTimestamp(isoOrDate: string | Date | null | undefined, timeZone?: string | null): string {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  const validDate = Number.isNaN(d.getTime()) ? new Date() : d;
  const tz = (timeZone || '').trim() || 'UTC';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(validDate);
  } catch {
    return validDate.toISOString();
  }
}

export interface ReplyAlertEmailParams {
  workspaceId: string;
  category: 'positive' | 'negative' | 'ooo' | 'all' | 'disconnect' | 'test';
  isTest?: boolean;
  leadName?: string | null;
  leadEmail: string;
  company?: string | null;
  jobTitle?: string | null;
  campaignName?: string | null;
  stepOrder?: number | null;
  detectedIntent?: string | null;
  aiSummary?: string | null;
  receivedAt?: string | null;
  timezone?: string | null;
  replySubject?: string | null;
  replyBodyText?: string | null;
  threadKey?: string | null;
  messageId?: string | null;
  stopAlertsUrl: string;
  baseUrl?: string;
}

const CATEGORY_META: Record<
  ReplyAlertEmailParams['category'],
  { label: string; headlinePrefix: string; badgeBg: string; badgeText: string }
> = {
  positive: {
    label: 'Positive Reply',
    headlinePrefix: 'Positive reply',
    badgeBg: '#dcfce7',
    badgeText: '#166534',
  },
  negative: {
    label: 'Negative / Opt-Out',
    headlinePrefix: 'Negative reply',
    badgeBg: '#fee2e2',
    badgeText: '#991b1b',
  },
  ooo: {
    label: 'Out of Office',
    headlinePrefix: 'Out-of-office reply',
    badgeBg: '#fef3c7',
    badgeText: '#92400e',
  },
  all: {
    label: 'New Reply',
    headlinePrefix: 'New reply',
    badgeBg: '#dbeafe',
    badgeText: '#1e40af',
  },
  disconnect: {
    label: 'Inbox Disconnected',
    headlinePrefix: 'Inbox alert',
    badgeBg: '#fee2e2',
    badgeText: '#991b1b',
  },
  test: {
    label: 'TEST Notification',
    headlinePrefix: 'Positive reply',
    badgeBg: '#dbeafe',
    badgeText: '#1e40af',
  },
};

export function renderReplyAlertEmail(params: ReplyAlertEmailParams): {
  subject: string;
  html: string;
  text: string;
} {
  const baseUrl = params.baseUrl ? params.baseUrl.replace(/\/+$/, '') : resolveAlertAppBaseUrl();
  const isTest = Boolean(params.isTest || params.category === 'test');
  const meta = CATEGORY_META[params.category] || CATEGORY_META.all;

  const safeLeadName = sanitizeNotificationHeaderText(params.leadName, 80);
  const safeLeadEmail = sanitizeNotificationHeaderText(params.leadEmail, 120);
  const leadDisplay = safeLeadName || safeLeadEmail || 'Prospect';
  const safeCompany = sanitizeNotificationHeaderText(params.company, 80);
  const safeJobTitle = sanitizeNotificationHeaderText(params.jobTitle, 80);
  const safeCampaign = sanitizeNotificationHeaderText(params.campaignName, 100) || 'Outreach Campaign';
  const safeIntent = sanitizeNotificationHeaderText(params.detectedIntent, 40);
  const safeSummary = sanitizeNotificationHeaderText(params.aiSummary, 220);
  const safeReplySubject = sanitizeNotificationHeaderText(params.replySubject, 160) || '(No subject)';
  const receivedFormatted = formatWorkspaceTimestamp(params.receivedAt, params.timezone);

  const { excerpt } = stripQuotedHistoryAndSignature(params.replyBodyText || '');
  const displayReply = excerpt || '(No message body)';

  const subject = `${isTest ? '[TEST] ' : ''}[ScalePods] ${meta.headlinePrefix} from ${leadDisplay} · ${safeCampaign}`;

  const uniboxParams = new URLSearchParams({
    tab: 'unibox',
    workspace: params.workspaceId,
  });
  if (params.threadKey) uniboxParams.set('thread', params.threadKey);
  if (params.messageId) uniboxParams.set('message', params.messageId);
  const uniboxUrl = `${baseUrl}/dashboard/email?${uniboxParams.toString()}`;

  const leadsParams = new URLSearchParams({
    tab: 'leads',
    workspace: params.workspaceId,
    search: safeLeadEmail,
  });
  const viewLeadUrl = `${baseUrl}/dashboard/email?${leadsParams.toString()}`;

  const preheaderText = `${isTest ? 'TEST: ' : ''}${leadDisplay} (${safeLeadEmail}) replied in ${safeCampaign}: ${displayReply.slice(0, 120).replace(/\s+/g, ' ')}`;

  const escapedBodyHtml = defangUrlsInEscapedHtml(escapeHtmlStrict(displayReply)).replace(
    /\n/g,
    '<br />'
  );

  const roleCompanyLine = [safeJobTitle, safeCompany].filter(Boolean).join(' at ');
  const stepText =
    typeof params.stepOrder === 'number' && params.stepOrder > 0
      ? `Step ${params.stepOrder}`
      : null;

  const html = `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light dark" />
  <meta name="supported-color-schemes" content="light dark" />
  <title>${escapeHtmlStrict(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtmlStrict(preheaderText)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f1f5f9;width:100%;">
    <tr>
      <td align="center" style="padding:24px 12px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border:1px solid #cbd5e1;border-radius:12px;">
          ${
            isTest
              ? `<tr><td style="background-color:#eff6ff;border-bottom:1px solid #bfdbfe;padding:10px 24px;color:#1d4ed8;font-size:12px;font-weight:700;letter-spacing:0.04em;">TEST NOTIFICATION — SAMPLE DATA PREVIEW</td></tr>`
              : ''
          }
          <tr>
            <td style="padding:24px 24px 16px 24px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    <span style="display:inline-block;padding:4px 10px;border-radius:999px;background-color:${meta.badgeBg};color:${meta.badgeText};font-size:12px;font-weight:700;">${escapeHtmlStrict(meta.label)}</span>
                    ${
                      safeIntent && safeIntent !== meta.label.toLowerCase()
                        ? `<span style="display:inline-block;margin-left:6px;padding:4px 8px;border-radius:999px;background-color:#e2e8f0;color:#334155;font-size:11px;font-weight:600;">Intent: ${escapeHtmlStrict(safeIntent)}</span>`
                        : ''
                    }
                  </td>
                  <td align="right" valign="middle" style="font-size:12px;color:#64748b;">ScalePods</td>
                </tr>
              </table>
              <h1 style="margin:14px 0 6px 0;font-size:20px;line-height:28px;font-weight:700;color:#0f172a;">
                ${escapeHtmlStrict(leadDisplay)} replied
              </h1>
              <p style="margin:0;font-size:13px;line-height:20px;color:#475569;">
                ${escapeHtmlStrict(safeLeadEmail)}${roleCompanyLine ? ` &middot; ${escapeHtmlStrict(roleCompanyLine)}` : ''}
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:0 24px 16px 24px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
                <tr>
                  <td style="padding:12px 14px;font-size:12px;line-height:19px;color:#334155;">
                    <div><strong style="color:#0f172a;">Campaign:</strong> ${escapeHtmlStrict(safeCampaign)}${stepText ? ` &middot; <strong style="color:#0f172a;">${escapeHtmlStrict(stepText)}</strong>` : ''}</div>
                    <div><strong style="color:#0f172a;">Received:</strong> ${escapeHtmlStrict(receivedFormatted)}</div>
                    <div><strong style="color:#0f172a;">Subject:</strong> ${escapeHtmlStrict(safeReplySubject)}</div>
                    ${safeSummary ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid #e2e8f0;"><strong style="color:#0f172a;">AI Summary:</strong> ${escapeHtmlStrict(safeSummary)}</div>` : ''}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:0 24px 20px 24px;">
              <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;margin-bottom:8px;">
                Prospect Reply
              </div>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#ffffff;border:1px solid #e2e8f0;border-left:4px solid #2563eb;border-radius:6px;">
                <tr>
                  <td style="padding:14px 16px;font-size:14px;line-height:22px;color:#0f172a;word-break:break-word;">
                    ${escapedBodyHtml}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:0 24px 24px 24px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="center" bgcolor="#2563eb" style="border-radius:8px;">
                    <!--[if mso]>
                    <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${escapeHtmlStrict(uniboxUrl)}" style="height:40px;v-text-anchor:middle;width:200px;" arcsize="18%" stroke="f" fillcolor="#2563eb">
                      <w:anchorlock/>
                      <center style="color:#ffffff;font-family:sans-serif;font-size:13px;font-weight:bold;">Open thread in Unibox</center>
                    </v:roundrect>
                    <![endif]-->
                    <!--[if !mso]><!-- -->
                    <a href="${escapeHtmlStrict(uniboxUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 20px;font-size:13px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;background-color:#2563eb;">
                      Open thread in Unibox
                    </a>
                    <!--<![endif]-->
                  </td>
                  <td style="width:12px;">&nbsp;</td>
                  <td align="center" style="border:1px solid #cbd5e1;border-radius:8px;background-color:#ffffff;">
                    <a href="${escapeHtmlStrict(viewLeadUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 16px;font-size:13px;font-weight:600;color:#0f172a;text-decoration:none;border-radius:8px;">
                      View lead
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 24px;border-top:1px solid #e2e8f0;background-color:#f8fafc;border-radius:0 0 12px 12px;font-size:11px;line-height:18px;color:#64748b;">
              Sent automatically by ScalePods alerts.
              <a href="${escapeHtmlStrict(params.stopAlertsUrl)}" target="_blank" rel="noopener noreferrer" style="color:#475569;text-decoration:underline;">Stop these alerts</a>.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines = [
    isTest ? 'TEST NOTIFICATION — SAMPLE DATA' : null,
    `[${meta.label}] ${leadDisplay} (${safeLeadEmail})`,
    roleCompanyLine ? `Role/Company: ${roleCompanyLine}` : null,
    `Campaign: ${safeCampaign}${stepText ? ` (${stepText})` : ''}`,
    `Received: ${receivedFormatted}`,
    `Subject: ${safeReplySubject}`,
    safeSummary ? `AI Summary: ${safeSummary}` : null,
    '',
    '--- Reply ---',
    displayReply,
    '',
    `Open thread in Unibox: ${uniboxUrl}`,
    `View lead: ${viewLeadUrl}`,
    `Stop these alerts: ${params.stopAlertsUrl}`,
  ].filter((line): line is string => line !== null);

  return {
    subject,
    html,
    text: textLines.join('\n'),
  };
}

export function renderRecipientVerificationEmail(params: {
  recipientEmail: string;
  workspaceName: string;
  verifyUrl: string;
}): { subject: string; html: string; text: string } {
  const safeWorkspace = sanitizeNotificationHeaderText(params.workspaceName, 80) || 'ScalePods Workspace';
  const subject = `[ScalePods] Confirm notification alerts for ${safeWorkspace}`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8" /></head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f1f5f9;">
    <tr>
      <td align="center" style="padding:28px 12px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;background-color:#ffffff;border:1px solid #cbd5e1;border-radius:12px;">
          <tr>
            <td style="padding:28px 24px;">
              <h1 style="margin:0 0 12px 0;font-size:20px;line-height:28px;color:#0f172a;">Confirm reply alert delivery</h1>
              <p style="margin:0 0 16px 0;font-size:14px;line-height:22px;color:#334155;">
                You were added as a notification recipient for <strong>${escapeHtmlStrict(safeWorkspace)}</strong> (${escapeHtmlStrict(params.recipientEmail)}). Click below to confirm receiving outreach reply alerts.
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="center" bgcolor="#2563eb" style="border-radius:8px;">
                    <a href="${escapeHtmlStrict(params.verifyUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;background-color:#2563eb;">
                      Confirm Notification Email
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:18px 0 0 0;font-size:12px;line-height:18px;color:#64748b;">
                This verification link expires in 7 days. If you did not expect this, you can safely ignore this email.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    `Confirm notification alerts for ${safeWorkspace}`,
    '',
    `You were added as a notification recipient (${params.recipientEmail}).`,
    `Confirm here (valid 7 days): ${params.verifyUrl}`,
    '',
    'If you did not expect this email, ignore it.',
  ].join('\n');

  return { subject, html, text };
}
