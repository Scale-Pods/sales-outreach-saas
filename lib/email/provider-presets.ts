export interface EmailProviderPreset {
  id: 'gmail' | 'outlook' | 'zoho' | 'hostinger' | 'ethereal';
  label: string;
  smtpHost: string;
  smtpPort: number;
  imapHost: string;
  imapPort: number;
}

export const EMAIL_PROVIDER_PRESETS: EmailProviderPreset[] = [
  {
    id: 'gmail',
    label: 'Gmail',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
  },
  {
    id: 'outlook',
    label: 'Outlook / 365',
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    imapHost: 'outlook.office365.com',
    imapPort: 993,
  },
  {
    id: 'zoho',
    label: 'Zoho',
    smtpHost: 'smtp.zoho.com',
    smtpPort: 465,
    imapHost: 'imap.zoho.com',
    imapPort: 993,
  },
  {
    id: 'hostinger',
    label: 'Hostinger / Titan',
    smtpHost: 'smtp.titan.email',
    smtpPort: 465,
    imapHost: 'imap.titan.email',
    imapPort: 993,
  },
  {
    id: 'ethereal',
    label: 'Ethereal Test',
    smtpHost: 'smtp.ethereal.email',
    smtpPort: 587,
    imapHost: 'imap.ethereal.email',
    imapPort: 993,
  },
];

export interface SmtpTransportSecurity {
  secure: boolean;
  requireTLS: boolean;
  modeLabel: string;
}

export function resolveSmtpTransportSecurity(port: number): SmtpTransportSecurity {
  if (port === 465) {
    return {
      secure: true,
      requireTLS: false,
      modeLabel: 'SSL/TLS (Port 465)',
    };
  }
  return {
    secure: false,
    requireTLS: port === 587 || port === 2525,
    modeLabel: `STARTTLS (Port ${port})`,
  };
}

export interface ImapTransportSecurity {
  secure: boolean;
  modeLabel: string;
}

export function resolveImapTransportSecurity(port: number): ImapTransportSecurity {
  if (port === 993) {
    return {
      secure: true,
      modeLabel: 'SSL/TLS (Port 993)',
    };
  }
  return {
    secure: false,
    modeLabel: `STARTTLS (Port ${port})`,
  };
}

export function formatTransportError(
  protocol: 'SMTP' | 'IMAP',
  host: string,
  port: number,
  err: unknown
): string {
  const errObj = err as { code?: string; response?: string; message?: string } | null;
  const rawMessage = String(errObj?.response || errObj?.message || '').trim();
  const code = String(errObj?.code || '').toUpperCase();
  const combined = `${code} ${rawMessage}`.toLowerCase();

  const isTimeout =
    code === 'ETIMEDOUT' ||
    code === 'ESOCKET' ||
    combined.includes('timeout') ||
    combined.includes('timed out') ||
    combined.includes('greeting never received');

  if (isTimeout) {
    if (protocol === 'SMTP' && port === 465) {
      return `SMTP connection timed out on ${host}:465 — try port 587 (STARTTLS)`;
    }
    if (protocol === 'SMTP' && (port === 587 || port === 25 || port === 2525)) {
      return `SMTP connection timed out on ${host}:${port} — verify host/firewall or try port 465 (SSL/TLS)`;
    }
    if (protocol === 'IMAP' && port === 993) {
      return `IMAP connection timed out on ${host}:993 — verify IMAP host or try port 143 (STARTTLS)`;
    }
    return `${protocol} connection timed out on ${host}:${port}`;
  }

  if (code === 'ECONNREFUSED' || combined.includes('econnrefused')) {
    if (protocol === 'SMTP' && port === 465) {
      return `SMTP connection refused on ${host}:465 — try port 587 (STARTTLS)`;
    }
    return `${protocol} connection refused on ${host}:${port} — check host and port`;
  }

  if (code === 'ENOTFOUND' || combined.includes('enotfound')) {
    return `${protocol} host not found: ${host} — check for typos in the server hostname`;
  }

  if (rawMessage) {
    return `${protocol} connection failed on ${host}:${port}: ${rawMessage}`;
  }

  return `Could not authenticate with ${protocol} server at ${host}:${port}. Verify your username, password, and port.`;
}
