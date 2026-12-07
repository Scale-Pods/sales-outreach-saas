/**
 * Streamlined Provider Configuration Resolvers for Email Account Connection Flows.
 * Guarantees minimal required user inputs and automatic host/port defaults.
 */

export interface ResolvedConnectionConfig {
  provider: 'google_app_password' | 'custom_imap_smtp';
  email: string;
  displayName: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  imapEnabled: boolean;
  imapHost: string | null;
  imapPort: number | null;
  imapUser: string | null;
  imapPass: string | null;
  dailySendLimit: number;
}

export function resolveProviderConnectionConfig(body: Record<string, any>): ResolvedConnectionConfig {
  const {
    provider,
    email,
    name = '',
    firstName = '',
    lastName = '',
    appPassword,
    imapEnabled = true,
    sameAsSmtp = false,
    imapHost = '',
    imapPort = 993,
    imapUsername = '',
    imapPassword = '',
    smtpHost = '',
    smtpPort = 465,
    smtpUsername = '',
    smtpPassword = '',
    dailySendLimit = 30,
  } = body;

  if (!email || typeof email !== 'string' || !email.includes('@')) {
    throw new Error('A valid email address is required.');
  }

  const cleanEmail = email.trim().toLowerCase();
  const displayName =
    String(name || '').trim() ||
    `${String(firstName || '').trim()} ${String(lastName || '').trim()}`.trim() ||
    cleanEmail.split('@')[0];
  const parsedLimit = Math.max(1, parseInt(String(dailySendLimit), 10) || 30);

  // Mode A: Single-Step Google App Password (auto-configured hosts & SSL ports)
  if (provider === 'google_app_password' || provider === 'app_password') {
    const rawPass = typeof appPassword === 'string' ? appPassword : '';
    const cleanPassword = rawPass.replace(/\s+/g, '');
    if (!cleanPassword) {
      throw new Error('The 16-character Google App Password is required.');
    }
    if (cleanPassword.length < 16) {
      throw new Error(
        `Google App Passwords are 16 characters. You provided ${cleanPassword.length} characters.`
      );
    }

    return {
      provider: 'google_app_password',
      email: cleanEmail,
      displayName,
      smtpHost: 'smtp.gmail.com',
      smtpPort: 465,
      smtpUser: cleanEmail,
      smtpPass: cleanPassword,
      imapEnabled: true,
      imapHost: 'imap.gmail.com',
      imapPort: 993,
      imapUser: cleanEmail,
      imapPass: cleanPassword,
      dailySendLimit: parsedLimit,
    };
  }

  // Mode B: Custom SMTP / IMAP (IMAP toggleable, optional same-as-SMTP credentials)
  if (provider === 'custom_imap_smtp') {
    const finalSmtpHost = String(smtpHost || '').trim();
    const parsedSmtpPort = parseInt(String(smtpPort), 10) || 465;
    const finalSmtpUser = String(smtpUsername || cleanEmail).trim();
    const finalSmtpPass = String(smtpPassword || '').trim();

    if (!finalSmtpHost || !finalSmtpPass) {
      throw new Error('SMTP host and password are required for sending.');
    }

    const isImapEnabled = imapEnabled !== false;
    if (!isImapEnabled) {
      return {
        provider: 'custom_imap_smtp',
        email: cleanEmail,
        displayName,
        smtpHost: finalSmtpHost,
        smtpPort: parsedSmtpPort,
        smtpUser: finalSmtpUser,
        smtpPass: finalSmtpPass,
        imapEnabled: false,
        imapHost: null,
        imapPort: null,
        imapUser: null,
        imapPass: null,
        dailySendLimit: parsedLimit,
      };
    }

    const finalImapHost = String(imapHost || '').trim();
    const parsedImapPort = parseInt(String(imapPort), 10) || 993;
    const finalImapUser = sameAsSmtp
      ? finalSmtpUser
      : String(imapUsername || finalSmtpUser).trim();
    const finalImapPass = sameAsSmtp
      ? finalSmtpPass
      : String(imapPassword || '').trim();

    if (!finalImapHost || !finalImapPass) {
      throw new Error(
        'IMAP host and password are required when IMAP reply sync is enabled. Turn off IMAP for SMTP-only sending.'
      );
    }

    return {
      provider: 'custom_imap_smtp',
      email: cleanEmail,
      displayName,
      smtpHost: finalSmtpHost,
      smtpPort: parsedSmtpPort,
      smtpUser: finalSmtpUser,
      smtpPass: finalSmtpPass,
      imapEnabled: true,
      imapHost: finalImapHost,
      imapPort: parsedImapPort,
      imapUser: finalImapUser,
      imapPass: finalImapPass,
      dailySendLimit: parsedLimit,
    };
  }

  throw new Error(`Unsupported provider: ${provider}`);
}
