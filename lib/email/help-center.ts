import { rankHelpDocs } from './help-search';
import { EMAIL_HELP } from './help-glossary';
import { CRM_DEAL_STAGES, STAGE_LABELS, STAGE_WIN_PROBABILITY } from './crm-pipeline';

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
    keywords: ['spf', 'dkim', 'dmarc', 'dns', 'bounce', 'auto-pause', 'deliverability', 'mx', 'spam', 'junk', 'inbox placement', 'landing in spam'],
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
        body: 'Assign any Unibox conversation to a workspace team member or filter by Assigned to Me. Open the Notes drawer to leave private notes for your team. Notes are never sent to the prospect.',
      },
      {
        heading: 'Safe AI Reply Copilot & Unsubscribe Gate',
        body: 'Choose Off, Draft only or Autopilot in AI Copilot settings. The AI treats the prospect’s email as text to read, never as instructions to follow. Anyone who asks to unsubscribe is added to your blocklist and never gets an automatic reply.',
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
  {
    slug: 'understanding-your-reports',
    collectionId: 'getting-started',
    collection: 'Getting Started',
    title: 'Understanding Your Reports: Reply Rate, Open Rate and More',
    summary: 'What each number on the Reports screen means, how it is worked out, and which ones to trust most.',
    keywords: ['reports', 'analytics', 'reply rate', 'open rate', 'click rate', 'positive reply', 'opportunities', 'conversions', 'stats', 'metrics'],
    sections: [
      {
        heading: 'The numbers at the top',
        body: 'Every rate is worked out against the people you emailed in the dates you picked, counting each person once however many follow-ups they got.',
        bullets: [
          `Sequence started: ${EMAIL_HELP.sequenceStarted}`,
          `Reply rate: ${EMAIL_HELP.replyRate}`,
          `Open rate: ${EMAIL_HELP.openRate}`,
          `Click rate: ${EMAIL_HELP.clickRate}`,
          `Positive reply rate: ${EMAIL_HELP.positiveReplyRate}`,
          `Opportunities: ${EMAIL_HELP.opportunities}`,
          `Conversions: ${EMAIL_HELP.conversions}`,
        ],
      },
      {
        heading: 'Which numbers to trust',
        body: 'Reply rate and positive reply rate are the most reliable, because a reply is a real email. Open rate is only a rough guide, since some email apps open messages automatically and others block tracking. The small percentage under each number compares with the same-length period just before.',
      },
    ],
  },
  {
    slug: 'how-replies-are-sorted',
    collectionId: 'unibox-ai',
    collection: 'Unibox & AI Copilot',
    title: 'How Replies Are Sorted (Interested, Out of Office, Unsubscribe and More)',
    summary: 'The categories the AI puts each reply into, what happens next for each one, and how to correct a wrong label.',
    keywords: ['classify', 'classifier', 'category', 'interested', 'out of office', 'ooo', 'unsubscribe', 'wrong person', 'no longer at company', 'system notice', 'label', 'reply'],
    sections: [
      {
        heading: 'The categories',
        body: 'Every reply that comes in is read by the AI and given one label:',
        bullets: [
          'Interested: wants to talk, or asked for details or pricing.',
          'Meeting booked: agreed a time or booked through your link.',
          'Out of office: an away message. Follow-ups can resume when they are back.',
          'Wrong person or no longer at company: points you to someone else or says they have left.',
          'Not interested: a clear no.',
          'Unsubscribe: asked not to be emailed. They are added to your blocklist so no campaign emails them again.',
          'System notice: an automatic email such as a bounce or a Google or Microsoft account alert. It gets no reply and no draft.',
          'Needs review: the AI was not sure. Check it yourself.',
        ],
      },
      {
        heading: 'What happens to follow-ups',
        body: 'Each campaign decides which labels stop the remaining follow-ups. You set this under the campaign settings, in the reply rules section. Unsubscribe always stops them.',
      },
      {
        heading: 'Fixing a wrong label',
        body: 'Open the conversation in Unibox and pick the right status. Your choice replaces the AI label and updates the lead in your CRM.',
      },
    ],
  },
  {
    slug: 'ai-reply-agent-review-vs-autopilot',
    collectionId: 'unibox-ai',
    collection: 'Unibox & AI Copilot',
    title: 'AI Reply Agent: Review Mode vs Autopilot',
    summary: 'How the reply agent writes answers from your knowledge base, the difference between review and autopilot, and the safety limits.',
    keywords: ['reply agent', 'autopilot', 'review', 'draft', 'knowledge base', 'booking link', 'escalation', 'ai', 'auto reply'],
    sections: [
      {
        heading: 'Review mode (recommended)',
        body: 'The agent writes a draft using your knowledge base and leaves it in Unibox. You check it and send it with one click. Nothing goes out without you.',
      },
      {
        heading: 'Autopilot',
        body: 'The agent sends the reply for you in the same email thread, but only when every safety check passes. Only workspace owners and admins can turn autopilot on, because the emails go out in your name.',
      },
      {
        heading: 'Safety limits',
        body: 'These limits apply in both modes:',
        bullets: [
          'It never answers out-of-office messages, automatic emails or no-reply addresses.',
          'It stops straight away when someone says no or asks to be removed.',
          'Daily limit of AI replies: past it, replies wait in Unibox for you.',
          'Max AI replies per person: after that, the conversation is left to you.',
          'It only offers a booking link if you have added one, and never makes one up.',
          'Escalation email: when a reply looks like it needs a person, we email you.',
        ],
      },
    ],
  },
  {
    slug: 'crm-pipeline-and-forecast',
    collectionId: 'getting-started',
    collection: 'Getting Started',
    title: 'CRM Pipeline Stages, Deal Values and the Forecast',
    summary: 'What each pipeline stage means, how the weighted forecast is worked out, and why win rate can show a dash.',
    keywords: ['crm', 'pipeline', 'deal', 'stage', 'forecast', 'weighted', 'win rate', 'value'],
    sections: [
      {
        heading: 'Stages and their chance of closing',
        body: 'Each open deal counts towards the forecast by its value times the chance for its stage:',
        bullets: CRM_DEAL_STAGES.map(
          (stage) => `${STAGE_LABELS[stage]}: ${Math.round(STAGE_WIN_PROBABILITY[stage] * 100)}%`
        ),
      },
      {
        heading: 'Reading the numbers',
        body: 'The weighted forecast only counts open deals, so won and lost deals do not inflate it. Win rate shows a dash until at least one deal is won or lost. Deals without a value are counted separately, so add a value on the card to include them in the forecast.',
      },
    ],
  },
];

export function helpArticleBody(art: HelpArticle): string {
  return art.sections
    .map((sec) => [sec.heading, sec.body, ...(sec.bullets || [])].join(' '))
    .join(' ');
}

export function searchHelpCenter(query: string, limit = 4): HelpArticle[] {
  const q = (query || '').trim();
  if (!q) return HELP_ARTICLES.slice(0, limit);
  const docs = HELP_ARTICLES.map((art) => ({ ...art, body: helpArticleBody(art), _art: art }));
  return rankHelpDocs(docs, q, limit).map((d) => d._art);
}
