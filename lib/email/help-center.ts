export interface HelpCollection {
  id: string;
  title: string;
  description: string;
}

export interface HelpArticle {
  slug: string;
  collectionId: string;
  collection: string;
  title: string;
  summary: string;
  keywords: string[];
  sections: Array<{
    heading: string;
    body: string;
    bullets?: string[];
  }>;
}

export const HELP_COLLECTIONS: HelpCollection[] = [
  {
    id: 'getting-started',
    title: 'Getting Started',
    description: 'Workspace onboarding, daily quotas, always-on background workers, and security architecture.',
  },
  {
    id: 'account-connection',
    title: 'Account Connection (Google Admin Whitelist & App Passwords)',
    description: 'Connect Google Workspace via OAuth 2.0 Admin Whitelisting, 16-digit App Passwords, or Custom IMAP/SMTP.',
  },
  {
    id: 'campaigns-sequences',
    title: 'Campaigns & Sequences',
    description: '11-point launch checklist, sequence delays, Spintax, custom variables, signatures, and subsequences.',
  },
  {
    id: 'deliverability-dns',
    title: 'Deliverability, DNS & Bounce Guard',
    description: 'SPF/DKIM/DMARC verification, Slow Ramp warmup schedule, ESP matching, and Auto-Pause Bounce Guard.',
  },
  {
    id: 'unibox-ai',
    title: 'Unibox & AI Copilot',
    description: 'Manage prospect replies, assign team owners, write internal notes, and configure AI reply modes.',
  },
  {
    id: 'tracking-domains',
    title: 'Custom Tracking Domains',
    description: 'Set up custom CNAME domains for in-house open pixel and click tracking.',
  },
];

export const HELP_ARTICLES: HelpArticle[] = [
  {
    slug: 'google-workspace-admin-whitelist-guide',
    collectionId: 'account-connection',
    collection: 'Account Connection (Google Admin Whitelist & App Passwords)',
    title: 'Google Workspace Admin Console Whitelist Guide',
    summary:
      'Step-by-step guide to whitelisting the ScalePods GCP OAuth Client ID in Google Workspace Admin Console without granting blanket mailbox access.',
    keywords: ['google', 'oauth', 'admin', 'whitelist', 'client id', 'trusted', 'access blocked', 'admin_policy_enforced'],
    sections: [
      {
        heading: 'Important Privacy Note',
        body: 'Whitelisting ScalePods as a Trusted app in Google Workspace Admin Console ONLY removes Google’s unverified/restricted-scope policy block. It grants ZERO access to any employee’s inbox until that individual user explicitly signs in through Google OAuth consent.',
      },
      {
        heading: 'Step-by-Step Admin Console Instructions',
        body: 'Ask a Google Workspace Super Admin to complete these steps:',
        bullets: [
          'Open admin.google.com and sign in with a Super Admin account.',
          'Navigate to Security -> Access and data control -> API controls.',
          'Under App access control, click MANAGE THIRD-PARTY APP ACCESS.',
          'Click Configure new app -> OAuth App Name Or Client ID.',
          'Paste the ScalePods GCP OAuth Client ID from the Connect Email Account modal, search, and select ScalePods.',
          'Choose All users (or the sending Organizational Unit) and set access to Trusted.',
          'Click Configure / Save and wait 1–2 minutes before connecting inboxes in ScalePods.',
        ],
      },
    ],
  },
  {
    slug: 'app-password-and-custom-imap-smtp',
    collectionId: 'account-connection',
    collection: 'Account Connection (Google Admin Whitelist & App Passwords)',
    title: 'Connecting Personal Gmail via App Password & Custom IMAP/SMTP',
    summary:
      'Use a 16-character Google App Password or custom SMTP/IMAP credentials encrypted with AES-256-GCM at rest.',
    keywords: ['app password', 'imap', 'smtp', 'custom', 'credentials', 'aes-256', 'connect'],
    sections: [
      {
        heading: 'Google App Password Setup',
        body: 'Personal @gmail.com or Workspace accounts with 2-Step Verification enabled can connect in one step using a 16-character App Password. ScalePods automatically configures smtp.gmail.com:465 and imap.gmail.com:993 and validates both handshakes.',
      },
      {
        heading: 'Custom IMAP / SMTP & Encryption',
        body: 'All passwords and OAuth tokens are encrypted via AES-256-GCM before storage in Supabase Postgres using per-record 12-byte random IVs and authentication tags.',
      },
    ],
  },
  {
    slug: 'campaign-not-sending-11-point-troubleshooting',
    collectionId: 'campaigns-sequences',
    collection: 'Campaigns & Sequences',
    title: 'Campaign Not Sending: 11-Point Troubleshooting Checklist',
    summary:
      'Systematic checklist covering Campaign Status, Schedule Window, Slow Ramp caps, Mailbox Health, Lead Availability, Bounce Guard, and ESP Matching.',
    keywords: ['not sending', 'campaign', 'stuck', 'pending', 'diagnose', 'troubleshoot', 'slow ramp', 'quota', 'window'],
    sections: [
      {
        heading: 'The 11 Pre-Send Checks Evaluated by the Dispatch Worker',
        body: 'Before ScalePods dispatches an email, every active campaign must satisfy all 11 checks:',
        bullets: [
          '1. Campaign Status: Must be Active (not Draft or Paused).',
          '2. Schedule Window & Timezone: Current local time in the campaign timezone must fall within Allowed Days and Start/End hours.',
          '3. Exact Scheduled Dates: Step 1 with Exact Date & Time holds leads until exact_send_at passes.',
          '4. Assigned Sending Accounts: At least one connected inbox must be assigned in Campaign Settings.',
          '5. Mailbox Health & Errors: Assigned inboxes must have is_active=true and connection_status=connected (not needs_reconnect).',
          '6. Daily & Workspace Monthly Limits: Inbox emails_sent_today < daily_send_limit and workspace_quotas.monthly_sends_used < max_monthly_sends.',
          '7. Slow Ramp Caps: When slow_ramp_enabled is true, daily cap starts at 2/day and scales over 14 days.',
          '8. Lead Availability: Campaign must have pending leads (not all sent, replied, bounced, or blocked by DNC).',
          '9. Sequence Content: Current step must have non-empty subject and body variants.',
          '10. Bounce Protection: Bounce Guard must not have auto-paused the campaign or inbox (pause_reason cleared upon review).',
          '11. ESP Matching Rules: When enable_esp_matching is enabled, at least one assigned inbox should match lead ESPs.',
        ],
      },
    ],
  },
  {
    slug: 'using-spintax-variables-and-signatures',
    collectionId: 'campaigns-sequences',
    collection: 'Campaigns & Sequences',
    title: 'Using Spintax, Custom Variables, Fallbacks & Per-Inbox Signatures',
    summary:
      'Personalize emails at scale with {{custom_var}}, {{first_name | "there"}} fallbacks, {Hi|Hey|Hello} Spintax, and {{signature}}.',
    keywords: ['spintax', 'variables', 'fallback', 'signature', 'sender_name', 'custom_variables', 'csv', 'preview'],
    sections: [
      {
        heading: 'Variables, Custom CSV Columns & Fallbacks',
        body: 'Map any CSV column to Custom Variable during import to store it on leads.custom_variables. Reference it as {{icebreaker}} or with a fallback like {{first_name | "there"}}. ScalePods resolves all variables before Spintax so pipes inside fallbacks never conflict with {a|b} Spintax.',
      },
      {
        heading: 'Per-Inbox Signatures & Sender Identity',
        body: 'Open any inbox Account Details drawer to configure its First Name, Last Name, and HTML Signature. Include {{signature}}, {{sender_name}}, or {{sender_first_name}} in step templates so multi-inbox rotation signs each message from the actual sending mailbox.',
      },
    ],
  },
  {
    slug: 'campaign-subsequences-and-ooo-auto-resume',
    collectionId: 'campaigns-sequences',
    collection: 'Campaigns & Sequences',
    title: 'Campaign Subsequences & Out-of-Office (OOO) Auto-Resume',
    summary:
      'Trigger targeted follow-ups automatically on CRM status changes, reply keywords, or Out-of-Office detections.',
    keywords: ['subsequence', 'ooo', 'out of office', 'resume', 'crm_status', 'keyword', 'trigger'],
    sections: [
      {
        heading: 'Trigger Types',
        body: 'Create subsequences inside any campaign under the Subsequences tab:',
        bullets: [
          'CRM Status Change: Automatically enqueue a follow-up when a lead becomes Interested or Meeting Booked.',
          'Reply Keyword Match: Match semicolon-separated trigger phrases (e.g. send pricing; next quarter) in inbound replies.',
          'Out-of-Office Auto-Resume: Reschedules OOO prospects to resume outreach after your configured delay (default 3 days).',
        ],
      },
    ],
  },
  {
    slug: 'custom-cname-tracking-domains',
    collectionId: 'tracking-domains',
    collection: 'Custom Tracking Domains',
    title: 'Custom CNAME Tracking Domains & Open/Click Analytics',
    summary:
      'Isolate sender reputation by pointing a branded CNAME subdomain (e.g. track.yourdomain.com) to track.scalepods.tech.',
    keywords: ['tracking', 'cname', 'open', 'click', 'dns', 'verify', 'custom tracking domain'],
    sections: [
      {
        heading: 'DNS Configuration',
        body: 'Add a CNAME record at your DNS registrar pointing your chosen subdomain (such as track.yourdomain.com) to track.scalepods.tech, then click Verify in Email Accounts. Once verified, assign it inside each inbox Account Details drawer.',
      },
      {
        heading: 'Privacy-Preserving Event Hashing',
        body: 'Open pixels and click redirects store SHA-256 hashed visitor IPs in email_tracking_events and enforce strict http/https redirect protocol checks.',
      },
    ],
  },
  {
    slug: 'spf-dkim-dmarc-and-bounce-guard',
    collectionId: 'deliverability-dns',
    collection: 'Deliverability, DNS & Bounce Guard',
    title: 'SPF, DKIM, DMARC Health & Auto-Pause Bounce Guard',
    summary:
      'Run live DNS health checks across multi-selector DKIM records and configure automatic bounce rate safeguards.',
    keywords: ['spf', 'dkim', 'dmarc', 'dns', 'bounce', 'auto-pause', 'deliverability', 'mx'],
    sections: [
      {
        heading: 'Live DNS & Multi-Selector DKIM Checks',
        body: 'Click Check DNS on any sending account to inspect SPF (v=spf1), DMARC (v=DMARC1), and DKIM (v=DKIM1) across custom or standard selectors (google, selector1, selector2, default).',
      },
      {
        heading: 'Auto-Pause on High Bounce Rate',
        body: 'Configure a bounce threshold percentage and minimum sends floor in Campaign Settings. Whenever hard bounces push the campaign bounce rate at or above your threshold after minimum sends are reached, ScalePods automatically pauses the campaign, records a pause_reason, and dispatches a campaign.auto_paused webhook.',
      },
    ],
  },
  {
    slug: 'unibox-collaboration-and-ai-copilot',
    collectionId: 'unibox-ai',
    collection: 'Unibox & AI Copilot',
    title: 'Unibox Thread Assignment, Internal Notes & AI Copilot',
    summary:
      'Collaborate across workspace team members with thread ownership, private amber internal notes, and AI-assisted reply drafting.',
    keywords: ['unibox', 'copilot', 'autopilot', 'draft', 'assign', 'notes', 'team', 'ai'],
    sections: [
      {
        heading: 'Team Assignment & Internal Notes',
        body: 'Assign any Unibox conversation to a workspace team member or filter by Assigned to Me. Open the Notes drawer to record private Internal Team Notes—amber cards stored strictly in Postgres that are never transmitted to prospects.',
      },
      {
        heading: 'Safe AI Reply Copilot & Unsubscribe Gate',
        body: 'Choose Off, Draft Only, or Autopilot in AI Copilot Settings. Inbound emails are enclosed in untrusted XML delimiters for prompt-injection protection, and unsubscribe intents are always added to global_blocklist with zero automated replies.',
      },
    ],
  },
  {
    slug: 'workspace-security-quotas-and-workers',
    collectionId: 'getting-started',
    collection: 'Getting Started',
    title: 'Always-On Workers, Quotas & Security Architecture',
    summary:
      'Overview of autonomous background sending/reply workers, workspace monthly quotas, 2FA, and audit logging.',
    keywords: ['worker', 'heartbeat', 'quota', 'security', '2fa', 'audit', 'export', 'rls'],
    sections: [
      {
        heading: 'Always-On Background Execution',
        body: 'ScalePods runs scheduled dispatch and reply-sync workers continuously using encrypted Postgres credentials so active campaigns keep sending and syncing replies even when you close the browser.',
      },
      {
        heading: 'Security Controls',
        body: 'Review full technical controls on /security or submit GDPR/CCPA requests at /privacy-center. Workspace owners can also enable TOTP 2FA, sign out all devices globally, export workspace JSON, and inspect CSV-exportable Audit Logs.',
      },
    ],
  },
  {
    slug: 'where-to-find-scalepods-settings',
    collectionId: 'getting-started',
    collection: 'Getting Started',
    title: 'ScalePods UI Navigation Map: Where Every Setting Lives',
    summary:
      'Exact click-by-click navigation paths for inbox daily limits, pausing/deactivating accounts, Bounce Guard auto-pause, reply notifications, profiles, and security.',
    keywords: [
      'where',
      'navigation',
      'daily limit',
      'deactivate',
      'pause account',
      'auto pause',
      'bounce',
      'notifications',
      'positive reply',
      'negative reply',
      'profile',
      'signature',
      'settings',
      'tracking domain',
    ],
    sections: [
      {
        heading: 'Email Account Limits, Slow Ramp, Signatures & Deactivation',
        body: 'Manage per-inbox behavior inside Email Accounts:',
        bullets: [
          'Daily Send Limit, Min Wait Time, Slow Ramp & Signature: Email Accounts -> Click any inbox row -> Account Details drawer -> Settings.',
          'Pause / Deactivate or Activate an Inbox: Email Accounts -> Click the Pause/Activate button on the inbox row or in the top-right of the Account Details drawer.',
          'Custom Tracking Domain (CNAME): Email Accounts -> Custom Tracking Domains (CNAME) card -> Verify DNS -> assign inside Account Details drawer.',
        ],
      },
      {
        heading: 'Campaign Safeguards, Subsequences & Replies',
        body: 'Configure campaign delivery and alerts:',
        bullets: [
          'Auto-Pause on High Bounce Rate: Campaigns -> Open campaign -> Settings -> Deliverability & Safeguards -> Enable Auto-Pause on High Bounce Rate + threshold %.',
          'Reply Notifications (Positive / Negative / OOO / Custom Email): Profile & Preferences (click bottom-left User Avatar or Top Bar email pill) -> Reply Notification Preferences.',
          'AI Copilot Auto-Triage & Workspace Business Memory: AI Copilot Settings sidebar view.',
          '2FA, Global Sign-Out, Workspace JSON Export/Delete: Top Bar Security button or Profile -> Account Security.',
        ],
      },
    ],
  },
];

export function searchHelpCenter(query: string, limit = 4): HelpArticle[] {
  const q = (query || '').toLowerCase().trim();
  if (!q) return HELP_ARTICLES.slice(0, limit);
  const terms = q.split(/\s+/).filter((t) => t.length >= 2);

  const scored = HELP_ARTICLES.map((art) => {
    const haystack = `${art.title} ${art.summary} ${art.collection} ${art.keywords.join(' ')}`.toLowerCase();
    let score = 0;
    if (haystack.includes(q)) score += 10;
    for (const term of terms) {
      if (art.title.toLowerCase().includes(term)) score += 5;
      if (art.keywords.some((k) => k.includes(term))) score += 4;
      if (haystack.includes(term)) score += 2;
    }
    return { art, score };
  })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, limit).map((x) => x.art);
}
