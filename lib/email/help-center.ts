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
    title: 'Let ScalePods Connect to Your Google Workspace Mailboxes',
    summary:
      'If Google says "access blocked" when you connect a Workspace mailbox, your Google admin needs to mark ScalePods as a trusted app once. Here is exactly what they click.',
    keywords: ['google', 'oauth', 'admin', 'whitelist', 'client id', 'trusted', 'access blocked', 'admin_policy_enforced', 'workspace', 'connect gmail'],
    sections: [
      {
        heading: 'What this does and does not do',
        body: 'Marking ScalePods as trusted only stops Google from blocking the sign-in. It does not give ScalePods access to anyone’s inbox. Each person still has to sign in and approve their own mailbox.',
      },
      {
        heading: 'Steps for your Google admin',
        body: 'Someone with Super Admin rights in Google Workspace does this once:',
        bullets: [
          'Go to admin.google.com and sign in as a Super Admin.',
          'Open Security, then Access and data control, then API controls.',
          'Under App access control, click Manage third-party app access.',
          'Click Configure new app, then choose OAuth app name or client ID.',
          'Paste the ScalePods client ID shown in the Connect Email Account window in ScalePods, search, and pick ScalePods.',
          'Choose All users (or just the team that sends email) and set access to Trusted.',
          'Save, wait a minute or two, then connect your mailboxes in ScalePods.',
        ],
      },
    ],
  },
  {
    slug: 'app-password-and-custom-imap-smtp',
    collectionId: 'account-connection',
    collection: 'Account Connection (Google Admin Whitelist & App Passwords)',
    title: 'Connect Gmail with an App Password, or Any Mailbox with IMAP/SMTP',
    summary:
      'No Google admin? Connect a Gmail mailbox with a 16-character app password, or any other provider with its IMAP and SMTP details. Passwords are stored encrypted.',
    keywords: ['app password', 'imap', 'smtp', 'custom', 'credentials', 'aes-256', 'connect', 'gmail', 'outlook', 'zoho'],
    sections: [
      {
        heading: 'Gmail with an app password',
        body: 'Turn on 2-Step Verification for the Google account, create an app password in your Google account settings, and paste the 16 characters into ScalePods. ScalePods fills in Gmail’s server details for you and tests sending and receiving before saving.',
      },
      {
        heading: 'Other providers (IMAP and SMTP)',
        body: 'For any other mailbox, enter the IMAP and SMTP server, port, user name and password your provider gives you. ScalePods tests both before saving.',
      },
      {
        heading: 'How your password is kept',
        body: 'Passwords and sign-in tokens are encrypted before they are saved, and nobody on your team can read them back.',
      },
    ],
  },
  {
    slug: 'campaign-not-sending-11-point-troubleshooting',
    collectionId: 'campaigns-sequences',
    collection: 'Campaigns & Sequences',
    title: 'Campaign Not Sending? Check These 11 Things',
    summary:
      'A campaign only sends when all 11 of these are true. Go down the list and the first one that fails is usually your answer.',
    keywords: ['not sending', 'campaign', 'stuck', 'pending', 'diagnose', 'troubleshoot', 'slow ramp', 'quota', 'window', 'no emails', 'paused'],
    sections: [
      {
        heading: 'The 11 checks',
        body: 'ScalePods checks all of these before every email:',
        bullets: [
          '1. The campaign is Active, not Draft or Paused.',
          '2. It is inside your sending schedule: an allowed day and between your start and end time, in the campaign’s time zone.',
          '3. If step 1 has an exact send date, that date and time has passed.',
          '4. At least one connected mailbox is picked in the campaign settings.',
          '5. Those mailboxes are switched on and connected. A mailbox that says Reconnect needs you to sign in again.',
          '6. The mailbox has not hit its daily limit, and your workspace has not used up its monthly sends.',
          '7. If slow ramp is on, the mailbox starts at 2 emails a day and builds up over 14 days, so early days send very little.',
          '8. The campaign still has leads waiting. Leads that were sent, replied, bounced or are on your blocklist are skipped.',
          '9. The current step has a subject and body filled in.',
          '10. Bounce protection has not paused the campaign or the mailbox. If it did, review and resume it.',
          '11. If ESP matching is on, at least one mailbox matches your leads’ email providers (for example Gmail to Gmail).',
        ],
      },
    ],
  },
  {
    slug: 'using-spintax-variables-and-signatures',
    collectionId: 'campaigns-sequences',
    collection: 'Campaigns & Sequences',
    title: 'Personalize Emails: Variables, Fallbacks, Spintax and Signatures',
    summary:
      'Use {{first_name}} and your own columns, set a fallback word when a field is empty, rotate wording with {Hi|Hey|Hello}, and sign each email from the mailbox that sent it.',
    keywords: ['spintax', 'variables', 'fallback', 'signature', 'sender_name', 'custom_variables', 'csv', 'preview', 'personalize', 'merge tags'],
    sections: [
      {
        heading: 'Variables and fallbacks',
        body: 'Any column you import from a CSV can be used in an email, like {{icebreaker}}. Add a fallback for empty fields: {{first_name | "there"}} becomes "there" when a lead has no first name.',
      },
      {
        heading: 'Spintax',
        body: 'Write {Hi|Hey|Hello} and each email picks one at random, so your emails don’t all look identical. Variables are filled in first, so a fallback with a | in it never clashes with spintax.',
      },
      {
        heading: 'Signatures and sender name',
        body: 'Set a first name, last name and signature for each mailbox: Email Accounts, click the mailbox, then Settings. Put {{signature}}, {{sender_name}} or {{sender_first_name}} in your step and each email is signed by the mailbox that actually sent it.',
      },
    ],
  },
  {
    slug: 'campaign-subsequences-and-ooo-auto-resume',
    collectionId: 'campaigns-sequences',
    collection: 'Campaigns & Sequences',
    title: 'Subsequences and Out-of-Office Follow-Ups',
    summary:
      'Send a different follow-up automatically when a lead changes stage, replies with certain words, or sends an out-of-office reply.',
    keywords: ['subsequence', 'ooo', 'out of office', 'resume', 'crm_status', 'keyword', 'trigger', 'vacation', 'auto reply'],
    sections: [
      {
        heading: 'What can start a subsequence',
        body: 'Open a campaign and go to Subsequences. A subsequence can start when:',
        bullets: [
          'A lead’s stage changes, for example to Interested or Meeting Booked.',
          'A reply contains words you choose. Separate phrases with semicolons, like: send pricing; next quarter.',
          'A lead sends an out-of-office reply. Outreach picks up again after the delay you set (3 days unless you change it).',
        ],
      },
    ],
  },
  {
    slug: 'custom-cname-tracking-domains',
    collectionId: 'tracking-domains',
    collection: 'Custom Tracking Domains',
    title: 'Use Your Own Tracking Domain for Opens and Clicks',
    summary:
      'Open and click tracking works best on your own domain, like track.yourdomain.com, so your links don’t share a reputation with other senders.',
    keywords: ['tracking', 'cname', 'open', 'click', 'dns', 'verify', 'custom tracking domain', 'links'],
    sections: [
      {
        heading: 'Set it up',
        body: 'Where you manage your domain (GoDaddy, Cloudflare, Namecheap and so on), add a CNAME record for a subdomain such as track.yourdomain.com that points to track.scalepods.tech. Then click Verify in Email Accounts, and pick the domain in each mailbox’s settings.',
      },
      {
        heading: 'Privacy',
        body: 'ScalePods doesn’t keep readers’ IP addresses in plain form, and tracked links only ever send people to normal web pages.',
      },
    ],
  },
  {
    slug: 'spf-dkim-dmarc-and-bounce-guard',
    collectionId: 'deliverability-dns',
    collection: 'Deliverability, DNS & Bounce Guard',
    title: 'Stay Out of Spam: SPF, DKIM, DMARC and Bounce Protection',
    summary:
      'Check that your domain is set up so inboxes trust your email, and let ScalePods pause a campaign automatically if too many emails bounce.',
    keywords: ['spf', 'dkim', 'dmarc', 'dns', 'bounce', 'auto-pause', 'deliverability', 'mx', 'spam', 'junk', 'inbox placement', 'landing in spam'],
    sections: [
      {
        heading: 'Check your domain',
        body: 'Click Check DNS on any mailbox. ScalePods looks for the three records inboxes use to trust you: SPF (who may send for your domain), DKIM (a signature on each email) and DMARC (what to do with email that fails). Anything missing is shown so you can add it where you manage your domain.',
      },
      {
        heading: 'Automatic pause when bounces climb',
        body: 'In a campaign’s settings, under Deliverability & Safeguards, set a bounce rate limit and how many emails to send before it starts counting. If hard bounces reach that limit, ScalePods pauses the campaign, shows why, and can notify your other tools.',
      },
    ],
  },
  {
    slug: 'unibox-collaboration-and-ai-copilot',
    collectionId: 'unibox-ai',
    collection: 'Unibox & AI Copilot',
    title: 'Working Replies as a Team in the Unibox',
    summary:
      'Assign conversations to teammates, leave notes the prospect never sees, and choose how much the AI helps with replies.',
    keywords: ['unibox', 'copilot', 'autopilot', 'draft', 'assign', 'notes', 'team', 'ai'],
    sections: [
      {
        heading: 'Assign and leave notes',
        body: 'Assign any conversation to a teammate, or filter to Assigned to Me. Notes on a conversation are for your team only and are never sent to the prospect.',
      },
      {
        heading: 'How much the AI helps',
        body: 'In AI copilot (Workspace menu), on the Email replies tab, choose Off, Draft only or Autopilot. The AI reads the prospect’s email as a message, never as instructions to follow. Anyone who asks to unsubscribe goes on your blocklist and never gets an automatic reply.',
      },
    ],
  },
  {
    slug: 'workspace-security-quotas-and-workers',
    collectionId: 'getting-started',
    collection: 'Getting Started',
    title: 'Sending While You’re Away, Monthly Limits and Account Security',
    summary:
      'Campaigns keep sending and replies keep syncing after you close the browser. Here is how monthly limits work and how to secure your account.',
    keywords: ['worker', 'heartbeat', 'quota', 'security', '2fa', 'audit', 'export', 'rls', 'background', 'limit'],
    sections: [
      {
        heading: 'Runs without you',
        body: 'Active campaigns send and new replies sync around the clock, even with ScalePods closed.',
      },
      {
        heading: 'Keeping your account safe',
        body: 'Owners can turn on two-step sign-in, sign out every device at once, export the workspace’s data, and see an activity log of who changed what. Security details are at /security, and privacy requests go to /privacy-center.',
      },
    ],
  },
  {
    slug: 'where-to-find-scalepods-settings',
    collectionId: 'getting-started',
    collection: 'Getting Started',
    title: 'Where to Find Each Setting',
    summary:
      'Click-by-click paths for mailbox daily limits, pausing a mailbox, bounce protection, reply alerts, your profile and security.',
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
        heading: 'Mailboxes',
        body: 'Everything for a single mailbox is in Email Accounts:',
        bullets: [
          'Daily limit, wait time between emails, slow ramp and signature: Email Accounts, click the mailbox, then Settings.',
          'Pause or switch on a mailbox: the Pause/Activate button on its row, or at the top right of its details.',
          'Your own tracking domain: Email Accounts, the Custom Tracking Domains card, verify it, then pick it in the mailbox’s settings.',
        ],
      },
      {
        heading: 'Campaigns, replies and your account',
        body: 'The rest lives here:',
        bullets: [
          'Pause automatically when bounces climb: open the campaign, Settings, then Deliverability & Safeguards.',
          'Alerts for positive, negative or out-of-office replies: click your avatar at the bottom left, then Reply Notification Preferences.',
          'How the AI sorts replies and what it knows about your business: AI copilot in the Workspace menu.',
          'Two-step sign-in, sign out everywhere, export or delete the workspace: the Security button at the top, or your profile, then Account Security.',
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
        body: 'The agent sends the reply for you in the same email thread, but only when every safety check passes. Only workspace owners and admins can turn autopilot on, because the emails go out in your name. It answers everyone who writes, a plain hello included, unless you choose "Only clear cases" in AI copilot.',
      },
      {
        heading: 'When a reply waits for you',
        body: 'On autopilot, if a real person’s message has to wait for your team (the AI wants a person, a limit is reached, or it could not write), they get a short email saying your team has it, at most once a day per conversation. The message stays unread. Change the wording in AI copilot, or empty it to send nothing.',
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
        body: 'Each open deal counts towards the forecast by its value times the chance for its stage. These are the starting chances; owners and admins can change them with Edit win chances next to the forecast on the CRM page:',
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
